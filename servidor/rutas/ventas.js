import { Router } from 'express';
import { descontarInventarioFIFO } from '../utils/inventarioHelper.js';
import crypto from 'crypto';

const router = Router();

function generarHashAuditoriaLocal(payload, hashPrevio = '') {
  return crypto.createHash('sha256').update(`${JSON.stringify(payload)}|${hashPrevio}`).digest('hex');
}

// 1. Emitir una venta / factura
router.post('/', async (req, res) => {
  const db = req.db;
  const { 
    id_cliente, items, metodo_pago, canal_fiscal, idempotency_hash,
    rif_cliente_manual, razon_social_manual, direccion_manual, email_manual,
    vendedor_asignado
  } = req.body;

  if (!items || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Debe especificar la lista de productos (items)' });
  }

  // Idempotencia de contingencia fiscal
  if (idempotency_hash) {
    try {
      const contingenciaRes = await db.query(
        `SELECT respuesta_api FROM cola_contingencia_fiscal WHERE idempotency_hash = $1 AND estado = 'TRANSMITIDO'`,
        [idempotency_hash]
      );
      if (contingenciaRes.rows.length > 0) {
        return res.json(contingenciaRes.rows[0].respuesta_api);
      }
    } catch (e) {
      console.log('Error de chequeo idempotencia:', e.message);
    }
  }

  try {
    await db.query('BEGIN');

    // MIGRACIONES RÁPIDAS
    await db.query(`
      ALTER TABLE detalles_ventas ADD COLUMN IF NOT EXISTS serial_garantia VARCHAR(150);
      ALTER TABLE ventas ADD COLUMN IF NOT EXISTS vendedor_asignado VARCHAR(150);
    `).catch(err => {});

    // 1.0. Resolución/Onboarding en caliente de Contribuyente (Cliente)
    let finalClientId = id_cliente || null;
    if (!finalClientId && rif_cliente_manual) {
      const cleanRif = rif_cliente_manual.trim().toUpperCase();
      const checkCli = await db.query(
        `SELECT id FROM contribuyentes WHERE rif = $1`,
        [cleanRif]
      );
      if (checkCli.rows.length > 0) {
        finalClientId = checkCli.rows[0].id;
      } else {
        const newCli = await db.query(
          `INSERT INTO contribuyentes (rif, razon_social, direccion_fiscal, email, tipo_contribuyente, es_cliente, es_proveedor)
           VALUES ($1, $2, $3, $4, 'Consumidor Final', TRUE, FALSE) RETURNING id`,
          [
            cleanRif,
            razon_social_manual || 'CONSUMIDOR MANUAL',
            direccion_manual || 'Caracas, Venezuela',
            email_manual || null
          ]
        );
        finalClientId = newCli.rows[0].id;
      }
    }

    // 1.1. Obtener la tasa BCV del día actual
    const bcvRes = await db.query(
      `SELECT monto_tasa FROM public.tasas_cambio WHERE codigo_divisa = 'VES' ORDER BY fecha_vigencia DESC LIMIT 1`
    );
    const tasaBcv = parseFloat(bcvRes.rows[0]?.monto_tasa || 36.00);

    let subtotal_usd = 0;
    let monto_exento_usd = 0;
    let base_imponible_usd = 0;
    let monto_iva_usd = 0;
    const itemsProcesados = [];

    // 1.2. Procesar ítems, calcular base imponible e IVA por alícuota de forma ciega
    for (const item of items) {
      const { id_producto, cantidad, serial_garantia } = item;
      const cantNum = parseFloat(cantidad || 1); // Soporta decimales (ej. Comercio General)

      // Buscar producto en la base de datos
      const prodRes = await db.query(`SELECT * FROM productos WHERE id = $1`, [id_producto]);
      if (prodRes.rows.length === 0) {
        throw new Error(`Producto con ID ${id_producto} no existe.`);
      }
      const prod = prodRes.rows[0];

      const precioUnitario = parseFloat(prod.precio_venta_usd);
      const subtotalItem = precioUnitario * cantNum;
      
      // Regla de alícuotas
      let porcIva = 16.00;
      if (prod.alicuota_iva === 'EXENTO') porcIva = 0.00;
      else if (prod.alicuota_iva === 'REDUCIDO') porcIva = 8.00;
      else if (prod.alicuota_iva === 'LUJO') porcIva = 22.00;

      if (prod.porcentaje_iva !== undefined) {
        porcIva = parseFloat(prod.porcentaje_iva);
      }
      
      const ivaItem = porcIva === 0 ? 0.00 : subtotalItem * (porcIva / 100);

      subtotal_usd += subtotalItem;
      if (porcIva === 0) {
        monto_exento_usd += subtotalItem;
      } else {
        base_imponible_usd += subtotalItem;
      }
      monto_iva_usd += ivaItem;

      itemsProcesados.push({
        id_producto,
        cantidad: cantNum,
        precio_unitario_usd: precioUnitario,
        impuesto_iva_linea_usd: ivaItem,
        serial_garantia: serial_garantia || null
      });
    }

    // 1.3. Lógica IGTF (3% si el método de pago es Divisas o Pago Mixto)
    let monto_igtf_usd = 0;
    if (metodo_pago === 'Divisas' || metodo_pago === 'Mixto') {
      const baseIgtf = subtotal_usd + monto_iva_usd;
      monto_igtf_usd = parseFloat((baseIgtf * 0.03).toFixed(2));
    }

    const total_usd = parseFloat((subtotal_usd + monto_iva_usd + monto_igtf_usd).toFixed(2));
    const total_ves = parseFloat((total_usd * tasaBcv).toFixed(2));

    // 1.4. Validar turno activo para el cajero
    const usuarioId = req.user?.id || null;
    let turnoId = null;
    if (usuarioId) {
      const turnoRes = await db.query(
        `SELECT numero_turno FROM turnos WHERE id_usuario = $1 AND estado = 'Abierto' ORDER BY fecha_apertura DESC LIMIT 1`,
        [usuarioId]
      );
      turnoId = turnoRes.rows[0]?.numero_turno || null;
    }

    // 1.5. Registrar la cabecera de la venta
    const ventaRes = await db.query(
      `INSERT INTO ventas (
        id_cliente, subtotal_usd, monto_exento_usd, base_imponible_usd,
        monto_iva_usd, monto_igtf_usd, total_final_usd, tasa_bcv_aplicada,
        total_final_ves, metodo_pago, estado_pago, id_usuario, numero_turno, vendedor_asignado
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'Pagado', $11, $12, $13)
      RETURNING id`,
      [finalClientId, subtotal_usd, monto_exento_usd, base_imponible_usd, monto_iva_usd, monto_igtf_usd, total_usd, tasaBcv, total_ves, metodo_pago, usuarioId, turnoId, vendedor_asignado || null]
    );
    const ventaId = ventaRes.rows[0].id;

    // 1.6. Registrar detalles y aplicar FIFO
    for (const d of itemsProcesados) {
      // Buscar lote adecuado para la venta
      const loteRes = await db.query(
        `SELECT id FROM lotes_inventario 
         WHERE id_producto = $1 AND cantidad_actual > 0 
         ORDER BY fecha_vencimiento ASC NULLS LAST, fecha_recepcion ASC LIMIT 1`,
        [d.id_producto]
      );
      const loteId = loteRes.rows[0]?.id || null;

      await db.query(
        `INSERT INTO detalles_ventas (
          id_venta, id_producto, id_lote, cantidad, precio_unitario_usd, impuesto_iva_linea_usd, serial_garantia
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [ventaId, d.id_producto, loteId, d.cantidad, d.precio_unitario_usd, d.impuesto_iva_linea_usd, d.serial_garantia]
      );

      // Descontar inventario por FIFO
      await descontarInventarioFIFO(db, d.id_producto, d.cantidad);
    }

    // 1.7. Obtener número de control correlativo desde la secuencia global inalterable
    const corrRes = await db.query(`SELECT nextval('seq_numero_control') AS nro`);
    const nroCorr = String(corrRes.rows[0].nro).padStart(8, '0');
    const fecha = new Date();
    const fechaStr = `${fecha.getFullYear()}${String(fecha.getMonth()+1).padStart(2,'0')}${String(fecha.getDate()).padStart(2,'0')}`;
    
    const numeroFactura = `FAC-${fechaStr}-${nroCorr}`;
    const numeroControl = `CTRL-${nroCorr}`;

    // 1.8. Registrar el documento fiscal
    await db.query(
      `INSERT INTO documentos_fiscales (
        id_venta, tipo_documento, numero_factura, numero_control, url_codigo_qr, estatus
      ) VALUES ($1, 'Factura', $2, $3, $4, 'Emitido')`,
      [ventaId, numeroFactura, numeroControl, `https://erp.griskmon.com/ver/FAC-${nroCorr}`]
    );

    // 1.9. Registrar en auditoria_fiscal con encadenamiento criptográfico SHA-256 (Providencia 00121)
    const payloadAudit = { numero_factura: numeroFactura, total_usd, base_imponible_usd, tipo: 'INSERT' };
    const hashRes = await db.query(`SELECT hash_integridad FROM auditoria_fiscal ORDER BY id DESC LIMIT 1`);
    const prevHash = hashRes.rows.length > 0 ? hashRes.rows[0].hash_integridad : '0000000000000000000000000000000000000000000000000000000000000000';
    const newHash = generarHashAuditoriaLocal(payloadAudit, prevHash);

    await db.query(
      `INSERT INTO auditoria_fiscal (
        tabla_afectada, id_registro_afectado, accion, valor_nuevo, usuario_id, hash_integridad
      ) VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
      ['ventas', ventaId, 'INSERT', JSON.stringify(payloadAudit), req.user?.nombre || 'SISTEMA', newHash]
    );

    await db.query('COMMIT');

    const responsePayload = {
      success: true,
      mensaje: 'Factura emitida y procesada fiscalmente con éxito.',
      venta_id: ventaId,
      numero_factura: numeroFactura,
      numero_control: numeroControl,
      subtotal_usd,
      monto_exento_usd,
      base_imponible_usd,
      monto_iva_usd,
      monto_igtf_usd,
      total_final_usd: total_usd,
      total_final_ves: total_ves,
      tasa_bcv_aplicada: tasaBcv
    };

    // Si había un hash de idempotencia, guardar la respuesta
    if (idempotency_hash) {
      await db.query(
        `INSERT INTO cola_contingencia_fiscal (idempotency_hash, payload, estado, respuesta_api, id_venta, numero_control)
         VALUES ($1, $2::jsonb, 'TRANSMITIDO', $3::jsonb, $4, $5)
         ON CONFLICT (idempotency_hash) DO UPDATE SET estado = 'TRANSMITIDO', respuesta_api = EXCLUDED.respuesta_api`,
        [idempotency_hash, JSON.stringify(req.body), JSON.stringify(responsePayload), ventaId, numeroControl]
      );
    }

    res.status(201).json(responsePayload);

  } catch (err) {
    await db.query('ROLLBACK');

    // 1.10. Manejo de Fallas: Si es un error de contingencia / red o timeout
    if (idempotency_hash) {
      try {
        await db.query(
          `INSERT INTO cola_contingencia_fiscal (idempotency_hash, payload, estado, ultimo_error)
           VALUES ($1, $2::jsonb, 'PENDIENTE_POR_TRANSMITIR', $3)
           ON CONFLICT (idempotency_hash) DO NOTHING`,
          [idempotency_hash, JSON.stringify(req.body), err.message]
        );
      } catch (contingencyError) {
        console.error('Error insertando contingencia:', contingencyError.message);
      }
    }

    res.status(500).json({ error: err.message });
  }
});

// 2. Listar todas las ventas registradas
router.get('/', async (req, res) => {
  try {
    const resultado = await req.db.query(
      `SELECT v.*, df.numero_factura, df.numero_control, c.razon_social, c.rif
       FROM ventas v
       LEFT JOIN documentos_fiscales df ON df.id_venta = v.id
       LEFT JOIN contribuyentes c ON c.id = v.id_cliente
       ORDER BY v.creado_el DESC`
    );
    res.json(resultado.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. Obtener el Libro de Ventas legal (Providencia 0071)
router.get('/libro', async (req, res) => {
  const { mes, anio } = req.query;
  const currentMonth = mes || new Date().getMonth() + 1;
  const currentYear = anio || new Date().getFullYear();

  try {
    const resultado = await req.db.query(
      `SELECT 
        df.fecha_emision,
        df.numero_factura,
        df.numero_control,
        df.tipo_documento,
        c.rif as rif_cliente,
        c.razon_social as razon_social_cliente,
        v.subtotal_usd,
        v.monto_exento_usd,
        v.base_imponible_usd,
        v.monto_iva_usd,
        v.monto_igtf_usd,
        v.total_final_usd,
        v.total_final_ves,
        v.tasa_bcv_aplicada
       FROM documentos_fiscales df
       JOIN ventas v ON v.id = df.id_venta
       LEFT JOIN contribuyentes c ON c.id = v.id_cliente
       WHERE EXTRACT(MONTH FROM df.fecha_emision) = $1 
         AND EXTRACT(YEAR FROM df.fecha_emision) = $2
       ORDER BY df.numero_control ASC`,
      [currentMonth, currentYear]
    );
    res.json(resultado.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Cola de contingencia fiscal
router.get('/contingencia', async (req, res) => {
  try {
    const resCola = await req.db.query(
      `SELECT * FROM cola_contingencia_fiscal 
       WHERE estado = 'PENDIENTE_POR_TRANSMITIR' 
       ORDER BY creado_en ASC`
    );
    res.json(resCola.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 5. Detalles de un documento fiscal
router.get('/documentos/:id', async (req, res) => {
  try {
    const docRes = await req.db.query(
      `SELECT df.*, v.total_final_usd, v.total_final_ves, v.tasa_bcv_aplicada, v.metodo_pago,
              c.razon_social, c.rif, c.direccion_fiscal
       FROM documentos_fiscales df
       JOIN ventas v ON v.id = df.id_venta
       LEFT JOIN contribuyentes c ON c.id = v.id_cliente
       WHERE df.id = $1`,
      [req.params.id]
    );

    if (docRes.rows.length === 0) {
      return res.status(404).json({ error: 'Documento no encontrado' });
    }

    const documento = docRes.rows[0];

    const renglonesRes = await req.db.query(
      `SELECT dv.*, p.nombre_producto, p.codigo_barras
       FROM detalles_ventas dv
       JOIN productos p ON p.id = dv.id_producto
       WHERE dv.id_venta = $1`,
      [documento.id_venta]
    );

    res.json({
      ...documento,
      renglones: renglonesRes.rows
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
