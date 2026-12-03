import os from 'os';
import crypto from 'crypto';
import { Router } from 'express';
import axios from 'axios';
import { pool } from '../db.js';
import { getIO, emitirActualizacion } from '../socket.js';
import { obtenerPerfilRubro } from '../servicios/perfilesRubro.js';

const router = Router();

function esIndustriaRestaurante(industria = '') {
  return ['Restaurante', 'Bar'].includes(String(industria || '').trim());
}

function validarAccesoMesa(puesto, token = '', pin = '') {
  if (!puesto) return false;
  const tokOk = Boolean(token && puesto.token_sesion && String(token).trim() === String(puesto.token_sesion));
  const pinOk = Boolean(pin && puesto.pin_mesa && String(pin).trim() === String(puesto.pin_mesa));
  return tokOk || pinOk;
}

function sanitizarPuestoPublico(puesto) {
  if (!puesto) return null;
  return {
    id: puesto.id,
    numero: puesto.numero,
    tipo: puesto.tipo,
    zona: puesto.zona,
    capacidad: puesto.capacidad,
    estado: puesto.estado,
  };
}

function obtenerIpLanLocal() {
  const interfaces = os.networkInterfaces();
  const candidatas = [];
  for (const lista of Object.values(interfaces)) {
    for (const info of lista || []) {
      if (info.family === 'IPv4' && !info.internal) {
        candidatas.push(info.address);
      }
    }
  }
  const preferida = candidatas.find(ip => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(ip));
  return preferida || candidatas[0] || 'localhost';
}

const schemasPublicosPreparados = new Map();

async function asegurarColumnasSalon(client, schemaKey = 'default') {
  const existente = schemasPublicosPreparados.get(schemaKey);
  if (existente === true) return;
  if (existente) {
    await existente;
    return;
  }

  const tarea = (async () => {
    await client.query(`
      ALTER TABLE puestos ADD COLUMN IF NOT EXISTS token_sesion VARCHAR(32);
      ALTER TABLE puestos ADD COLUMN IF NOT EXISTS pin_mesa VARCHAR(6);
      ALTER TABLE comandas ADD COLUMN IF NOT EXISTS pago_solicitado_metodo VARCHAR(50);
      ALTER TABLE comandas ADD COLUMN IF NOT EXISTS pago_referencia VARCHAR(120);
      ALTER TABLE comandas ADD COLUMN IF NOT EXISTS pago_estado VARCHAR(40);
      ALTER TABLE comandas ADD COLUMN IF NOT EXISTS tipo_servicio VARCHAR(20) DEFAULT 'Mesa';
      ALTER TABLE comandas ADD COLUMN IF NOT EXISTS cliente_nombre VARCHAR(150);
      ALTER TABLE comandas ADD COLUMN IF NOT EXISTS cliente_telefono VARCHAR(50);
      ALTER TABLE comandas ADD COLUMN IF NOT EXISTS direccion_entrega TEXT;
    `).catch(() => {});

    const sinCreds = await client.query(
      `SELECT id FROM puestos WHERE activo = TRUE AND (token_sesion IS NULL OR pin_mesa IS NULL)`
    ).catch(() => ({ rows: [] }));
    for (const row of sinCreds.rows) {
      const token = crypto.randomBytes(8).toString('hex');
      const pin = String(Math.floor(1000 + Math.random() * 9000));
      await client.query(
        `UPDATE puestos SET token_sesion = COALESCE(token_sesion, $1), pin_mesa = COALESCE(pin_mesa, $2) WHERE id = $3`,
        [token, pin, row.id]
      ).catch(() => {});
    }
    schemasPublicosPreparados.set(schemaKey, true);
  })().catch(() => {
    schemasPublicosPreparados.delete(schemaKey);
  });

  schemasPublicosPreparados.set(schemaKey, tarea);
  await tarea;
}

async function verificarComprobanteCapture({
  client,
  imagenBase64 = null,
  demo_aprobado = false,
  metodo_pago = 'Pago Movil',
  montoEsperadoUsd = 0,
  montoEsperadoVes = 0,
}) {
  let datos = {
    es_comprobante: Boolean(demo_aprobado),
    metodo: metodo_pago,
    banco: null,
    referencia: demo_aprobado ? `DEMO-${String(Date.now()).slice(-6)}` : null,
    monto: Number(montoEsperadoVes || montoEsperadoUsd || 0),
    moneda: 'VES',
  };

  if (!demo_aprobado) {
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) {
      const err = new Error('OPENROUTER_API_KEY no configurada para leer captures.');
      err.status = 503;
      throw err;
    }
    const dataUrl = String(imagenBase64).startsWith('data:')
      ? imagenBase64
      : `data:image/jpeg;base64,${imagenBase64}`;

    const ocrRes = await axios.post(
      'https://openrouter.ai/api/v1/chat/completions',
      {
        model: process.env.OPENROUTER_VISION_MODEL || process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `Extrae datos de un comprobante de pago en Venezuela (Pago Móvil, Transferencia o Zelle).
Responde en JSON válido:
{"es_comprobante":true,"metodo":"Pago Movil|Transferencia|Zelle|Otro","banco":"nombre o null","referencia":"numero o null","monto":0.0,"moneda":"VES|USD","fecha":"YYYY-MM-DD o null"}`,
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Extrae banco, referencia, monto y moneda.' },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          },
        ],
      },
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://localhost:5173',
          'X-Title': 'ERP Griskmon V2 Agente Movil Capture',
        },
        timeout: 15000,
      }
    );
    datos = JSON.parse(ocrRes.data?.choices?.[0]?.message?.content || '{}');
  }

  let verificadoBanco = false;
  if (datos.referencia) {
    const refCheck = await client.query(
      `SELECT conciliado FROM bancos_movimientos WHERE referencia = $1 LIMIT 1`,
      [String(datos.referencia).trim()]
    ).catch(() => ({ rows: [] }));
    if (refCheck.rows.length > 0) {
      verificadoBanco = Boolean(refCheck.rows[0].conciliado);
    }
  }

  const pagoEstado = !datos.es_comprobante
    ? 'No legible'
    : verificadoBanco
    ? 'Verificado Banco'
    : 'Capture Recibido';

  return { datos, verificadoBanco, pagoEstado };
}

async function prepararItemsComanda(client, items = []) {
  const preparados = [];
  for (const item of items) {
    const prodRes = await client.query(`SELECT precio_venta_usd FROM productos WHERE id = $1 LIMIT 1`, [item.id_producto]);
    if (prodRes.rows.length === 0) throw new Error(`Producto ${item.id_producto} no encontrado.`);

    const extrasLista = Array.isArray(item.extras) ? item.extras : [];
    const extraSum = extrasLista.reduce((acc, ex) => {
      const p = Number(ex?.precio_usd || 0);
      return acc + (Number.isFinite(p) && p > 0 ? p : 0);
    }, 0);
    const extraTotal = Math.min(50, Math.max(0, extraSum));
    const precioFinal = Number(prodRes.rows[0].precio_venta_usd) + extraTotal;

    const extrasTexto = extrasLista
      .map(ex => {
        const nom = String(ex?.nombre || '').trim();
        if (!nom) return '';
        const p = Number(ex?.precio_usd || 0);
        return p > 0 ? `+ ${nom} ($${p.toFixed(2)})` : nom;
      })
      .filter(Boolean)
      .join(', ');
    const notaManual = item.nota_item ? String(item.nota_item).trim() : '';
    const notaFinal = [extrasTexto, notaManual].filter(Boolean).join(' | ').slice(0, 200) || null;

    preparados.push({
      id_producto: item.id_producto,
      cantidad: Math.max(1, parseInt(item.cantidad || 1, 10)),
      precio_unitario_usd: precioFinal,
      nota_item: notaFinal,
    });
  }
  return preparados;
}

async function asegurarTablaDespachos(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS ordenes_despacho (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      numero_factura VARCHAR(100),
      cliente_nombre VARCHAR(200) NOT NULL,
      cliente_rif VARCHAR(30),
      metodo_pago VARCHAR(50),
      total_usd DECIMAL(12,2) DEFAULT 0,
      items JSONB NOT NULL DEFAULT '[]'::jsonb,
      estado VARCHAR(30) DEFAULT 'Pendiente' CHECK (estado IN ('Pendiente','Preparando','Listo','Entregado')),
      creado_el TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      actualizado_el TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

async function conectarTenantPublico(rif) {
  const limpio = String(rif || '').trim();
  if (!limpio) {
    const err = new Error('RIF de empresa requerido.');
    err.status = 400;
    throw err;
  }

  const empRes = await pool.query(
    `SELECT rif, nombre_empresa, industria, direccion_fiscal, telefono_principal, activo
     FROM public.suscriptores
     WHERE UPPER(rif) = UPPER($1) LIMIT 1`,
    [limpio]
  );

  if (empRes.rows.length === 0 || !empRes.rows[0].activo) {
    const err = new Error('Empresa no encontrada o inactiva.');
    err.status = 404;
    throw err;
  }

  const empresa = empRes.rows[0];
  const schema = 'emp_' + String(empresa.rif).replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  const client = await pool.connect();
  try {
    await client.query(`SET search_path TO ${schema}, public`);
    await asegurarColumnasSalon(client, schema);
    return { client, schema, empresa };
  } catch (err) {
    client.release();
    throw err;
  }
}

async function obtenerTasaBcvActual() {
  try {
    const res = await pool.query(
      `SELECT monto_tasa FROM public.tasas_cambio WHERE codigo_divisa = 'VES' ORDER BY fecha_vigencia DESC LIMIT 1`
    );
    return parseFloat(res.rows[0]?.monto_tasa) || 36.84;
  } catch {
    return 36.84;
  }
}

async function cargarComandaActivaMesa(client, puestoId) {
  const comRes = await client.query(
    `SELECT c.*, cont.razon_social, cont.rif AS cliente_rif
     FROM comandas c
     LEFT JOIN contribuyentes cont ON c.id_cliente = cont.id
     WHERE c.id_puesto = $1
       AND COALESCE(c.tipo_servicio, 'Mesa') = 'Mesa'
       AND c.estado IN ('Abierta', 'Cuenta Pedida')
     ORDER BY c.abierta_el DESC LIMIT 1`,
    [puestoId]
  );
  if (comRes.rows.length === 0) return null;

  const comanda = comRes.rows[0];
  const itemsRes = await client.query(
    `SELECT ic.id, ic.id_comanda, ic.id_producto, ic.cantidad, ic.precio_unitario_usd, ic.nota_item, ic.estado_cocina, ic.creado_el,
            p.nombre_producto, p.categoria
     FROM items_comanda ic
     JOIN productos p ON ic.id_producto = p.id
     WHERE ic.id_comanda = $1
     ORDER BY ic.creado_el ASC`,
    [comanda.id]
  );

  return {
    ...comanda,
    items: itemsRes.rows.map(i => ({
      ...i,
      cantidad: Number(i.cantidad),
      precio_unitario_usd: Number(i.precio_unitario_usd),
    })),
  };
}

// 1. Detectar IP LAN local para generar QR escaneable desde celulares
router.get('/host-lan', (_req, res) => {
  res.json({
    lanIp: obtenerIpLanLocal(),
    portFrontend: 5173,
  });
});

// 2. Configuración pública de la sesión móvil por QR (estrictamente aislada por industria del tenant)
router.get('/:rif/config', async (req, res) => {
  const { puesto: puestoId, t: mesaToken = '', pin: mesaPin = '', habitacion } = req.query;
  let conn;
  try {
    conn = await conectarTenantPublico(req.params.rif);
    const { client, empresa } = conn;
    const esRestaurante = esIndustriaRestaurante(empresa.industria);

    const [tasaBCV, catRes, cuentasRes, puestoRes] = await Promise.all([
      obtenerTasaBcvActual(),
      client.query(
        `SELECT id, nombre_producto, categoria, unidad_medida, precio_venta_usd, stock_actual,
                descripcion_tecnica, atributos_rubro
         FROM productos
         WHERE activo = TRUE AND stock_actual > 0
         ORDER BY categoria ASC, nombre_producto ASC
         LIMIT 120`
      ).catch(() => ({ rows: [] })),
      client.query(
        `SELECT banco_nombre, numero_cuenta, tipo_cuenta, moneda_codigo
         FROM bancos_cuentas WHERE activo = TRUE ORDER BY moneda_codigo DESC LIMIT 6`
      ).catch(() => ({ rows: [] })),
      esRestaurante && puestoId
        ? client.query(
            `SELECT id, numero, tipo, zona, capacidad, estado, token_sesion, pin_mesa
             FROM puestos WHERE id = $1 AND activo = TRUE LIMIT 1`,
            [puestoId]
          ).catch(() => ({ rows: [] }))
        : Promise.resolve({ rows: [] }),
    ]);

    const puestoRaw = esRestaurante ? (puestoRes.rows[0] || null) : null;
    const mesaAutorizada = esRestaurante && puestoRaw ? validarAccesoMesa(puestoRaw, mesaToken, mesaPin) : false;
    const puesto = mesaAutorizada
      ? sanitizarPuestoPublico(puestoRaw)
      : (puestoRaw ? { id: puestoRaw.id, numero: puestoRaw.numero, tipo: puestoRaw.tipo } : null);

    const comandaActiva = esRestaurante && mesaAutorizada && puestoRaw
      ? await cargarComandaActivaMesa(client, puestoRaw.id)
      : null;

    const modoAcceso = !esRestaurante
      ? 'mostrador'
      : !puestoId
      ? 'delivery'
      : mesaAutorizada
      ? 'mesa'
      : 'delivery_o_pin';

    const perfil = obtenerPerfilRubro(empresa.industria);

    res.json({
      empresa: {
        rif: empresa.rif,
        nombre_empresa: empresa.nombre_empresa,
        industria: empresa.industria,
        direccion_fiscal: empresa.direccion_fiscal,
        telefono_principal: empresa.telefono_principal,
      },
      esRestaurante,
      modoAcceso,
      mesaAutorizada,
      mesaExpirada: Boolean(esRestaurante && puestoId && !mesaAutorizada),
      rubro: perfil.key,
      perfil,
      tasaBCV,
      habitacion: habitacion || null,
      puesto,
      comandaActiva,
      catalogo: catRes.rows.map(p => ({
        id: p.id,
        nombre_producto: p.nombre_producto,
        categoria: p.categoria || 'General',
        unidad_medida: p.unidad_medida || 'UND',
        precio_venta_usd: Number(p.precio_venta_usd),
        stock_actual: Number(p.stock_actual),
        descripcion_tecnica: p.descripcion_tecnica || '',
        atributos_rubro: p.atributos_rubro && typeof p.atributos_rubro === 'object' ? p.atributos_rubro : {},
      })),
      cuentasPago: cuentasRes.rows,
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  } finally {
    conn?.client?.release();
  }
});

// 2b. Desbloquear mesa con PIN rotativo de 4 dígitos
router.post('/:rif/validar-pin-mesa', async (req, res) => {
  const { id_puesto, pin } = req.body;
  if (!id_puesto || !String(pin || '').trim()) {
    return res.status(400).json({ error: 'Mesa y PIN son requeridos.' });
  }
  let conn;
  try {
    conn = await conectarTenantPublico(req.params.rif);
    const { client, empresa } = conn;
    if (!esIndustriaRestaurante(empresa.industria)) {
      return res.status(403).json({ error: 'Este comercio no tiene habilitado el módulo de mesas de restaurante.' });
    }
    const pRes = await client.query(
      `SELECT id, numero, tipo, zona, capacidad, estado, token_sesion, pin_mesa
       FROM puestos WHERE id = $1 AND activo = TRUE LIMIT 1`,
      [id_puesto]
    );
    const puestoRaw = pRes.rows[0];
    if (!puestoRaw || !validarAccesoMesa(puestoRaw, '', pin)) {
      return res.status(403).json({ error: 'PIN incorrecto. Consulta el PIN vigente con tu mesonero.' });
    }
    const comandaActiva = await cargarComandaActivaMesa(client, puestoRaw.id);
    res.json({
      ok: true,
      mesa_token: puestoRaw.token_sesion,
      puesto: sanitizarPuestoPublico(puestoRaw),
      comandaActiva,
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  } finally {
    conn?.client?.release();
  }
});

// 3. Estado en vivo de la mesa compartida (solo con sesión/PIN válido)
router.get('/:rif/mesa/:puestoId', async (req, res) => {
  const { t: mesaToken = '', pin: mesaPin = '' } = req.query;
  let conn;
  try {
    conn = await conectarTenantPublico(req.params.rif);
    const { client, empresa } = conn;
    if (!esIndustriaRestaurante(empresa.industria)) {
      return res.status(403).json({ error: 'Este comercio no tiene habilitado el módulo de mesas de restaurante.' });
    }
    const pRes = await client.query(
      `SELECT id, numero, tipo, zona, capacidad, estado, token_sesion, pin_mesa
       FROM puestos WHERE id = $1 AND activo = TRUE LIMIT 1`,
      [req.params.puestoId]
    );
    const puestoRaw = pRes.rows[0];
    if (!validarAccesoMesa(puestoRaw, mesaToken, mesaPin)) {
      return res.status(403).json({
        error: 'Sesión de mesa expirada. Puedes ordenar por Delivery o Retiro en Local.',
        codigo: 'MESA_SESION_EXPIRADA',
      });
    }
    const [comandaActiva, tasaBCV] = await Promise.all([
      cargarComandaActivaMesa(client, req.params.puestoId),
      obtenerTasaBcvActual(),
    ]);
    res.json({
      puesto: sanitizarPuestoPublico(puestoRaw),
      comandaActiva,
      tasaBCV,
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  } finally {
    conn?.client?.release();
  }
});

// 4. Enviar pedido desde el móvil (mesa validada->Cocina KDS o comercio general->Almacén)
router.post('/:rif/pedido', async (req, res) => {
  const {
    id_puesto = null,
    mesa_token = '',
    mesa_pin = '',
    items = [],
    cliente_nombre = null,
    habitacion = null,
    metodo_pago = 'Pendiente',
  } = req.body;

  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Agrega al menos un artículo al pedido.' });
  }

  let conn;
  try {
    conn = await conectarTenantPublico(req.params.rif);
    const { client, schema, empresa } = conn;
    const esRestaurante = esIndustriaRestaurante(empresa.industria);

    if (id_puesto && !esRestaurante) {
      return res.status(403).json({ error: 'Este comercio no tiene habilitado el módulo de mesas de restaurante.' });
    }

    if (id_puesto) {
      await client.query('BEGIN');
      try {
        const pRes = await client.query(
          `SELECT id, numero, tipo, estado, token_sesion, pin_mesa FROM puestos WHERE id = $1 FOR UPDATE`,
          [id_puesto]
        );
        if (pRes.rows.length === 0) {
          const err = new Error('La mesa seleccionada no existe.');
          err.status = 404;
          throw err;
        }
        const puesto = pRes.rows[0];
        if (!validarAccesoMesa(puesto, mesa_token, mesa_pin)) {
          const err = new Error('Sesión de mesa expirada. Usa Delivery / Retiro o solicita el PIN actual de la mesa.');
          err.status = 403;
          err.codigo = 'MESA_SESION_EXPIRADA';
          throw err;
        }

        const itemsPrep = await prepararItemsComanda(client, items);

        let comRes = await client.query(
          `SELECT id FROM comandas WHERE id_puesto = $1 AND COALESCE(tipo_servicio, 'Mesa') = 'Mesa' AND estado IN ('Abierta', 'Cuenta Pedida') ORDER BY abierta_el DESC LIMIT 1`,
          [id_puesto]
        );
        let comId = comRes.rows[0]?.id;

        if (!comId) {
          const nuevaCom = await client.query(
            `INSERT INTO comandas (id_puesto, mesero, estado, tipo_servicio, nota_general)
             VALUES ($1, 'Agente QR', 'Abierta', 'Mesa', $2) RETURNING id`,
            [id_puesto, cliente_nombre ? `Cliente móvil: ${cliente_nombre}` : null]
          );
          comId = nuevaCom.rows[0].id;
        }

        if (puesto.estado === 'Libre') {
          await client.query(`UPDATE puestos SET estado = 'Ocupado' WHERE id = $1`, [id_puesto]);
        }

        for (const it of itemsPrep) {
          await client.query(
            `INSERT INTO items_comanda (id_comanda, id_producto, cantidad, precio_unitario_usd, nota_item, estado_cocina)
             VALUES ($1, $2, $3, $4, $5, 'Pendiente')`,
            [comId, it.id_producto, it.cantidad, it.precio_unitario_usd, it.nota_item]
          );
        }

        await client.query('COMMIT');
        const comandaActualizada = await cargarComandaActivaMesa(client, id_puesto);
        const io = getIO();
        if (io) {
          io.emit('nueva_comanda_item', { comanda_id: comId, id_puesto, mesa: `${puesto.tipo} ${puesto.numero}` });
          io.emit('mesa_actualizada', { comanda_id: comId, id_puesto });
        }
        return res.status(201).json({ ok: true, id_comanda: comId, comanda: comandaActualizada });
      } catch (txErr) {
        await client.query('ROLLBACK');
        throw txErr;
      }
    }

    // Flujo sin mesa (Ferretería, Panadería, Hotel Room Service, Tienda) -> Orden en Almacén/Mostrador
    await asegurarTablaDespachos(client);
    const itemsDetallados = [];
    let totalUsd = 0;
    for (const item of items) {
      const prodRes = await client.query(
        `SELECT id, nombre_producto, precio_venta_usd FROM productos WHERE id = $1 LIMIT 1`,
        [item.id_producto]
      );
      if (prodRes.rows.length === 0) continue;
      const p = prodRes.rows[0];
      const cant = Math.max(1, parseInt(item.cantidad || 1, 10));
      totalUsd += Number(p.precio_venta_usd) * cant;
      itemsDetallados.push({
        id_producto: p.id,
        nombre_producto: item.nota_item ? `${p.nombre_producto} (${item.nota_item})` : p.nombre_producto,
        cantidad: cant,
      });
    }

    if (itemsDetallados.length === 0) {
      return res.status(400).json({ error: 'Ningún producto válido encontrado.' });
    }

    const etiquetaCliente = habitacion
      ? `Hab. ${habitacion}${cliente_nombre ? ` · ${cliente_nombre}` : ''}`
      : cliente_nombre || 'Pedido Móvil QR';

    const { rows: [orden] } = await client.query(
      `INSERT INTO ordenes_despacho (numero_factura, cliente_nombre, cliente_rif, metodo_pago, total_usd, items, estado)
       VALUES (NULL, $1, 'MÓVIL-QR', $2, $3, $4::jsonb, 'Pendiente')
       RETURNING *`,
      [etiquetaCliente, metodo_pago || 'Por confirmar', Number(totalUsd.toFixed(2)), JSON.stringify(itemsDetallados)]
    );

    emitirActualizacion(schema, 'despacho_actualizado', orden);
    res.status(201).json({ ok: true, orden });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message, ...(err.codigo ? { codigo: err.codigo } : {}) });
  } finally {
    conn?.client?.release();
  }
});

// 4b. Pedido Delivery o Retiro en Local (exige pago previo validado por capture antes de pasar a Cocina)
router.post('/:rif/pedido-delivery', async (req, res) => {
  const {
    tipo_entrega = 'Delivery',
    cliente_nombre = '',
    cliente_telefono = '',
    direccion_entrega = '',
    items = [],
    metodo_pago = 'Pago Movil',
    imagenBase64 = null,
    demo_aprobado = false,
  } = req.body;

  const tipoLimpio = tipo_entrega === 'Retiro' ? 'Retiro' : 'Delivery';
  if (!String(cliente_nombre || '').trim() || !String(cliente_telefono || '').trim()) {
    return res.status(400).json({ error: 'Nombre y teléfono de contacto son obligatorios.' });
  }
  if (tipoLimpio === 'Delivery' && !String(direccion_entrega || '').trim()) {
    return res.status(400).json({ error: 'Ingresa la dirección de entrega para Delivery.' });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Agrega al menos un plato al pedido.' });
  }
  if (!demo_aprobado && !imagenBase64) {
    return res.status(400).json({ error: 'Para pedidos Delivery/Retiro debes adjuntar el comprobante de pago previo.' });
  }

  let conn;
  try {
    conn = await conectarTenantPublico(req.params.rif);
    const { client, empresa } = conn;
    if (!esIndustriaRestaurante(empresa.industria)) {
      return res.status(403).json({ error: 'Este comercio no tiene habilitado Delivery de restaurante.' });
    }

    const [tasaBCV, itemsPrep] = await Promise.all([
      obtenerTasaBcvActual(),
      prepararItemsComanda(client, items),
    ]);

    const totalUsd = itemsPrep.reduce((acc, it) => acc + it.precio_unitario_usd * it.cantidad, 0);
    const totalVes = totalUsd * tasaBCV;

    const { datos, verificadoBanco, pagoEstado } = await verificarComprobanteCapture({
      client,
      imagenBase64,
      demo_aprobado,
      metodo_pago,
      montoEsperadoUsd: totalUsd,
      montoEsperadoVes: totalVes,
    });

    if (!datos.es_comprobante) {
      return res.status(400).json({
        error: 'El comprobante no es legible. Adjunta un capture válido de Pago Móvil o Transferencia antes de enviar a cocina.',
      });
    }

    await client.query('BEGIN');
    try {
      // Puesto virtual oculto (activo=FALSE) para que Cocina KDS muestre el ticket sin ensuciar el rack físico
      let virtualRes = await client.query(
        `SELECT id FROM puestos WHERE numero = 'ONLINE' AND tipo = 'Delivery' LIMIT 1`
      );
      let virtualPuestoId = virtualRes.rows[0]?.id;
      if (!virtualPuestoId) {
        const cre = await client.query(
          `INSERT INTO puestos (numero, tipo, zona, capacidad, estado, activo)
           VALUES ('ONLINE', 'Delivery', 'Pedidos Web', 1, 'Libre', FALSE) RETURNING id`
        );
        virtualPuestoId = cre.rows[0].id;
      }

      const etiquetaMesero = tipoLimpio === 'Delivery' ? 'Delivery Online' : 'Retiro Online';
      const comRes = await client.query(
        `INSERT INTO comandas (
           id_puesto, mesero, estado, tipo_servicio,
           cliente_nombre, cliente_telefono, direccion_entrega,
           pago_solicitado_metodo, pago_referencia, pago_estado
         )
         VALUES ($1, $2, 'Abierta', $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [
          virtualPuestoId,
          etiquetaMesero,
          tipoLimpio,
          String(cliente_nombre).trim().slice(0, 150),
          String(cliente_telefono).trim().slice(0, 50),
          tipoLimpio === 'Delivery' ? String(direccion_entrega).trim().slice(0, 400) : 'Retiro en local',
          String(datos.metodo || metodo_pago).slice(0, 50),
          datos.referencia ? String(datos.referencia).slice(0, 120) : 'Sin ref.',
          pagoEstado,
        ]
      );
      const comanda = comRes.rows[0];

      for (const it of itemsPrep) {
        await client.query(
          `INSERT INTO items_comanda (id_comanda, id_producto, cantidad, precio_unitario_usd, nota_item, estado_cocina)
           VALUES ($1, $2, $3, $4, $5, 'Pendiente')`,
          [comanda.id, it.id_producto, it.cantidad, it.precio_unitario_usd, it.nota_item]
        );
      }

      await client.query('COMMIT');

      const itemsFull = await client.query(
        `SELECT ic.*, p.nombre_producto
         FROM items_comanda ic JOIN productos p ON ic.id_producto = p.id
         WHERE ic.id_comanda = $1 ORDER BY ic.creado_el ASC`,
        [comanda.id]
      );
      const ordenCompleta = {
        ...comanda,
        total_usd: Number(totalUsd.toFixed(2)),
        items: itemsFull.rows,
      };

      const io = getIO();
      if (io) {
        io.emit('nueva_comanda_item', {
          comanda_id: comanda.id,
          mesa: `${tipoLimpio === 'Delivery' ? '🛵 Delivery' : '🛍️ Retiro'} · ${comanda.cliente_nombre}`,
        });
        io.emit('nuevo_delivery', ordenCompleta);
      }

      res.status(201).json({
        ok: true,
        id_comanda: comanda.id,
        comanda: ordenCompleta,
        pago: { datos, verificado_banco: verificadoBanco, pago_estado: pagoEstado },
      });
    } catch (txErr) {
      await client.query('ROLLBACK');
      throw txErr;
    }
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  } finally {
    conn?.client?.release();
  }
});

// 4c. Tracker público en vivo de un pedido Delivery / Retiro
router.get('/:rif/delivery/:comandaId', async (req, res) => {
  let conn;
  try {
    conn = await conectarTenantPublico(req.params.rif);
    const { client } = conn;
    const comRes = await client.query(
      `SELECT id, tipo_servicio, cliente_nombre, cliente_telefono, direccion_entrega,
              estado, pago_solicitado_metodo, pago_referencia, pago_estado, abierta_el, cerrada_el
       FROM comandas
       WHERE id = $1 AND COALESCE(tipo_servicio, 'Mesa') IN ('Delivery', 'Retiro')
       LIMIT 1`,
      [req.params.comandaId]
    );
    if (comRes.rows.length === 0) return res.status(404).json({ error: 'Pedido no encontrado.' });
    const comanda = comRes.rows[0];
    const itemsRes = await client.query(
      `SELECT ic.id, ic.cantidad, ic.precio_unitario_usd, ic.nota_item, ic.estado_cocina, p.nombre_producto
       FROM items_comanda ic JOIN productos p ON ic.id_producto = p.id
       WHERE ic.id_comanda = $1 ORDER BY ic.creado_el ASC`,
      [comanda.id]
    );
    const total_usd = itemsRes.rows.reduce((acc, it) => acc + Number(it.precio_unitario_usd) * Number(it.cantidad), 0);
    res.json({
      comanda: {
        ...comanda,
        total_usd: Number(total_usd.toFixed(2)),
        items: itemsRes.rows,
      },
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  } finally {
    conn?.client?.release();
  }
});

// 5. Mesa solicita cuenta (POS al mesonero o Pago Móvil / Transferencia)
router.post('/:rif/pedir-cuenta', async (req, res) => {
  const { id_puesto, mesa_token = '', mesa_pin = '', metodo_pago = 'Punto de Venta' } = req.body;
  if (!id_puesto) {
    return res.status(400).json({ error: 'id_puesto es requerido.' });
  }

  let conn;
  try {
    conn = await conectarTenantPublico(req.params.rif);
    const { client, empresa } = conn;
    if (!esIndustriaRestaurante(empresa.industria)) {
      return res.status(403).json({ error: 'Este comercio no tiene habilitado el módulo de mesas de restaurante.' });
    }
    await client.query('BEGIN');

    const pRes = await client.query(`SELECT id, numero, tipo, token_sesion, pin_mesa FROM puestos WHERE id = $1 LIMIT 1`, [id_puesto]);
    const puesto = pRes.rows[0];
    if (!puesto) throw new Error('Mesa no encontrada.');
    if (!validarAccesoMesa(puesto, mesa_token, mesa_pin)) {
      const err = new Error('Sesión de mesa expirada.');
      err.status = 403;
      err.codigo = 'MESA_SESION_EXPIRADA';
      throw err;
    }

    const comRes = await client.query(
      `SELECT id FROM comandas WHERE id_puesto = $1 AND estado IN ('Abierta', 'Cuenta Pedida') ORDER BY abierta_el DESC LIMIT 1`,
      [id_puesto]
    );
    if (comRes.rows.length === 0) {
      throw new Error('No hay comanda abierta en esta mesa.');
    }

    const comId = comRes.rows[0].id;
    await client.query(
      `UPDATE comandas
       SET estado = 'Cuenta Pedida',
           pago_solicitado_metodo = $1,
           pago_estado = 'Esperando Mesonero'
       WHERE id = $2`,
      [String(metodo_pago).slice(0, 50), comId]
    );
    await client.query(`UPDATE puestos SET estado = 'Cuenta Pedida' WHERE id = $1`, [id_puesto]);
    await client.query('COMMIT');

    const io = getIO();
    if (io) {
      io.emit('mesa_actualizada', { comanda_id: comId, id_puesto });
      io.emit('mesa_solicita_pago', {
        comanda_id: comId,
        id_puesto,
        mesa: `${puesto.tipo} ${puesto.numero}`,
        metodo_pago,
        pago_estado: 'Esperando Mesonero',
      });
    }

    res.json({ ok: true, comanda_id: comId, metodo_pago });
  } catch (err) {
    await conn?.client?.query('ROLLBACK').catch(() => {});
    res.status(err.status || 500).json({ error: err.message, ...(err.codigo ? { codigo: err.codigo } : {}) });
  } finally {
    conn?.client?.release();
  }
});

// 5b. Agregados al servicio de mesa en vivo (Hielo, Servilletas, Cubiertos, Salsas, Llamar Mesonero)
router.post('/:rif/servicio-mesa', async (req, res) => {
  const { id_puesto, mesa_token = '', mesa_pin = '', solicitud, detalles = null } = req.body;
  if (!id_puesto || !String(solicitud || '').trim()) {
    return res.status(400).json({ error: 'id_puesto y solicitud son requeridos.' });
  }

  let conn;
  try {
    conn = await conectarTenantPublico(req.params.rif);
    const { client, empresa } = conn;
    if (!esIndustriaRestaurante(empresa.industria)) {
      return res.status(403).json({ error: 'Este comercio no tiene habilitado el módulo de mesas de restaurante.' });
    }
    const pRes = await client.query(`SELECT id, numero, tipo, token_sesion, pin_mesa FROM puestos WHERE id = $1 LIMIT 1`, [id_puesto]);
    const puesto = pRes.rows[0];
    if (!puesto) {
      return res.status(404).json({ error: 'Mesa no encontrada.' });
    }
    if (!validarAccesoMesa(puesto, mesa_token, mesa_pin)) {
      return res.status(403).json({ error: 'Sesión de mesa expirada.', codigo: 'MESA_SESION_EXPIRADA' });
    }

    const solicitudLimpia = String(solicitud).trim().slice(0, 80);
    const detallesLimpios = detalles ? String(detalles).trim().slice(0, 150) : null;
    const payload = {
      id_puesto,
      mesa: `${puesto.tipo} ${puesto.numero}`,
      solicitud: solicitudLimpia,
      detalles: detallesLimpios,
      hora: new Date().toISOString(),
    };
    const io = getIO();
    if (io) io.emit('mesa_solicita_servicio', payload);

    res.json({
      ok: true,
      mensaje: `Solicitud "${solicitudLimpia}" enviada al mesonero para ${payload.mesa}.`,
      evento: payload,
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  } finally {
    conn?.client?.release();
  }
});

// 6. Validar capture desde móvil y notificar al mesonero para liberación de mesa
router.post('/:rif/validar-capture', async (req, res) => {
  const {
    imagenBase64,
    montoEsperadoUsd = 0,
    montoEsperadoVes = 0,
    id_puesto = null,
    mesa_token = '',
    mesa_pin = '',
    metodo_pago = 'Pago Movil',
    demo_aprobado = false,
  } = req.body;

  if (!demo_aprobado && !imagenBase64) {
    return res.status(400).json({ error: 'imagenBase64 es requerida.' });
  }

  let conn;
  try {
    conn = await conectarTenantPublico(req.params.rif);
    const { client, empresa } = conn;

    let puesto = null;
    if (id_puesto) {
      if (!esIndustriaRestaurante(empresa.industria)) {
        return res.status(403).json({ error: 'Este comercio no tiene habilitado el módulo de mesas de restaurante.' });
      }
      const pRes = await client.query(`SELECT id, numero, tipo, token_sesion, pin_mesa FROM puestos WHERE id = $1 LIMIT 1`, [id_puesto]);
      puesto = pRes.rows[0] || null;
      if (!validarAccesoMesa(puesto, mesa_token, mesa_pin)) {
        return res.status(403).json({ error: 'Sesión de mesa expirada.', codigo: 'MESA_SESION_EXPIRADA' });
      }
    }

    const { datos, verificadoBanco, pagoEstado } = await verificarComprobanteCapture({
      client,
      imagenBase64,
      demo_aprobado,
      metodo_pago,
      montoEsperadoUsd,
      montoEsperadoVes,
    });

    if (id_puesto && datos.es_comprobante) {
      const comRes = await client.query(
        `SELECT id FROM comandas WHERE id_puesto = $1 AND COALESCE(tipo_servicio, 'Mesa') = 'Mesa' AND estado IN ('Abierta', 'Cuenta Pedida') ORDER BY abierta_el DESC LIMIT 1`,
        [id_puesto]
      );
      const comId = comRes.rows[0]?.id;
      if (comId) {
        await client.query(
          `UPDATE comandas
           SET estado = 'Cuenta Pedida',
               pago_solicitado_metodo = $1,
               pago_referencia = $2,
               pago_estado = $3
           WHERE id = $4`,
          [
            String(datos.metodo || metodo_pago).slice(0, 50),
            datos.referencia ? String(datos.referencia).slice(0, 120) : 'Sin ref.',
            pagoEstado,
            comId,
          ]
        );
        await client.query(`UPDATE puestos SET estado = 'Cuenta Pedida' WHERE id = $1`, [id_puesto]);

        const io = getIO();
        if (io && puesto) {
          io.emit('mesa_actualizada', { comanda_id: comId, id_puesto });
          io.emit('mesa_solicita_pago', {
            comanda_id: comId,
            id_puesto,
            mesa: `${puesto.tipo} ${puesto.numero}`,
            metodo_pago: datos.metodo || metodo_pago,
            referencia: datos.referencia || null,
            pago_estado: pagoEstado,
          });
        }
      }
    }

    const respuesta = !datos.es_comprobante
      ? 'No se distinguió un comprobante claro en la imagen. Intenta subir una captura más nítida.'
      : verificadoBanco
      ? `¡Pago verificado en banco (Ref. ${datos.referencia})! El mesonero validará tu salida al instante.`
      : `Capture recibido${datos.referencia ? ` (Ref. ${datos.referencia})` : ''}. Avisamos al mesonero para confirmar y emitir tu factura.`;

    res.json({
      datos,
      verificado_banco: verificadoBanco,
      pago_estado: pagoEstado,
      respuesta,
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  } finally {
    conn?.client?.release();
  }
});

// 7. Chat de texto público estrictamente por industria del tenant para móviles
router.post('/:rif/chat', async (req, res) => {
  const { mensaje, historial = [], mesa = null, habitacion = null } = req.body;
  if (!String(mensaje || '').trim()) {
    return res.status(400).json({ error: 'mensaje es requerido.' });
  }

  let conn;
  try {
    conn = await conectarTenantPublico(req.params.rif);
    const { client, empresa } = conn;
    const esRestaurante = esIndustriaRestaurante(empresa.industria);
    const [tasaBCV, prodsRes] = await Promise.all([
      obtenerTasaBcvActual(),
      client.query(
        `SELECT id, nombre_producto, categoria, precio_venta_usd, stock_actual
         FROM productos WHERE activo = TRUE AND stock_actual > 0
         ORDER BY nombre_producto ASC LIMIT 40`
      ),
    ]);

    const perfil = obtenerPerfilRubro(empresa.industria);
    const apiKey = process.env.OPENROUTER_API_KEY;
    const catalogoTxt = prodsRes.rows
      .map(p => `- ${p.nombre_producto} (${p.categoria}): $${Number(p.precio_venta_usd).toFixed(2)} / Bs. ${Math.round(Number(p.precio_venta_usd) * tasaBCV)}`)
      .join('\n');

    if (!apiKey) {
      return res.json({
        respuesta: `Estoy atendiendo en ${empresa.nombre_empresa}. Puedes revisar la carta y agregar productos directamente desde tu teléfono.`,
      });
    }

    const contextUbicacion = esRestaurante && mesa
      ? `Atiendes a la ${mesa}.`
      : habitacion
      ? `Atiendes a la Habitación ${habitacion}.`
      : '';

    const llmRes = await axios.post(
      'https://openrouter.ai/api/v1/chat/completions',
      {
        model: process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
        temperature: 0.3,
        max_tokens: 180,
        messages: [
          {
            role: 'system',
            content: `Eres el agente digital de ${empresa.nombre_empresa} (Rubro: ${perfil.nombre}). ${contextUbicacion}
${perfil.instruccionesRubro}
Responde en español de Venezuela natural en 1 a 3 oraciones sin inventar productos fuera del catálogo.
Tasa BCV: Bs. ${Math.round(tasaBCV)}/USD.
Catálogo:\n${catalogoTxt}`,
          },
          ...historial.slice(-6).map(h => ({
            role: h.role === 'assistant' ? 'assistant' : 'user',
            content: String(h.content || ''),
          })),
          { role: 'user', content: String(mensaje) },
        ],
      },
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://localhost:5173',
          'X-Title': 'ERP Griskmon V2 Agente Movil',
        },
        timeout: 9000,
      }
    );

    const respuesta = llmRes.data?.choices?.[0]?.message?.content?.trim() || '¿En qué más te puedo ayudar?';
    res.json({ respuesta });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  } finally {
    conn?.client?.release();
  }
});

export default router;
