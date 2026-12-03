import crypto from 'crypto';
import { Router } from 'express';
import { getIO } from '../socket.js';

const router = Router();

function generarCredencialesMesa() {
  return {
    token: crypto.randomBytes(8).toString('hex'),
    pin: String(Math.floor(1000 + Math.random() * 9000)),
  };
}

const schemasSalonPreparados = new Map();

async function asegurarColumnasSalon(db, schemaKey = 'default') {
  const existente = schemasSalonPreparados.get(schemaKey);
  if (existente === true) return;
  if (existente) {
    await existente;
    return;
  }

  const tarea = (async () => {
    await db.query(`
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

    const sinCreds = await db.query(
      `SELECT id FROM puestos WHERE activo = TRUE AND (token_sesion IS NULL OR pin_mesa IS NULL)`
    ).catch(() => ({ rows: [] }));
    for (const row of sinCreds.rows) {
      const { token, pin } = generarCredencialesMesa();
      await db.query(
        `UPDATE puestos SET token_sesion = COALESCE(token_sesion, $1), pin_mesa = COALESCE(pin_mesa, $2) WHERE id = $3`,
        [token, pin, row.id]
      ).catch(() => {});
    }
    schemasSalonPreparados.set(schemaKey, true);
  })().catch(() => {
    schemasSalonPreparados.delete(schemaKey);
  });

  schemasSalonPreparados.set(schemaKey, tarea);
  await tarea;
}

// 1. Listar todos los puestos (mesas, barras, terraza, etc.) con resumen vivo de comanda
router.get('/puestos', async (req, res) => {
  try {
    await asegurarColumnasSalon(req.db, req.schema);
    const { rows } = await req.db.query(`
      SELECT p.*,
             c.id AS id_comanda,
             c.estado AS comanda_estado,
             c.pago_solicitado_metodo,
             c.pago_referencia,
             c.pago_estado,
             COALESCE(SUM(CASE WHEN ic.estado_cocina = 'Pendiente' THEN 1 ELSE 0 END), 0)::int AS items_pendientes,
             COALESCE(SUM(CASE WHEN ic.estado_cocina = 'En Preparacion' THEN 1 ELSE 0 END), 0)::int AS items_preparando,
             COALESCE(SUM(CASE WHEN ic.estado_cocina = 'Listo' THEN 1 ELSE 0 END), 0)::int AS items_listos,
             COALESCE(SUM(ic.cantidad * ic.precio_unitario_usd), 0)::numeric(12,2) AS total_usd
      FROM puestos p
      LEFT JOIN LATERAL (
        SELECT id, estado, pago_solicitado_metodo, pago_referencia, pago_estado
        FROM comandas
        WHERE id_puesto = p.id
          AND COALESCE(tipo_servicio, 'Mesa') = 'Mesa'
          AND estado IN ('Abierta', 'Cuenta Pedida')
        ORDER BY abierta_el DESC
        LIMIT 1
      ) c ON TRUE
      LEFT JOIN items_comanda ic ON ic.id_comanda = c.id
      WHERE p.activo = TRUE
      GROUP BY p.id, c.id, c.estado, c.pago_solicitado_metodo, c.pago_referencia, c.pago_estado
      ORDER BY p.tipo, p.numero
    `);
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 1b. Crear 4 mesas demo iniciales si el salón está vacío
router.post('/puestos/demo', async (req, res) => {
  try {
    await asegurarColumnasSalon(req.db, req.schema);
    const existing = await req.db.query('SELECT COUNT(*)::int AS total FROM puestos WHERE activo = TRUE');
    if ((existing.rows[0]?.total || 0) > 0) {
      const { rows } = await req.db.query('SELECT * FROM puestos WHERE activo = TRUE ORDER BY tipo, numero');
      return res.json({ yaExistian: true, puestos: rows });
    }

    const demoMesas = [
      ['1', 'Mesa', 'Salón Principal', 4],
      ['2', 'Mesa', 'Salón Principal', 4],
      ['3', 'Mesa', 'Terraza', 6],
      ['4', 'Mesa', 'VIP / Ventana', 2],
    ];

    const creadas = [];
    for (const [numero, tipo, zona, capacidad] of demoMesas) {
      const { token, pin } = generarCredencialesMesa();
      const { rows: [p] } = await req.db.query(
        `INSERT INTO puestos (numero, tipo, zona, capacidad, estado, activo, token_sesion, pin_mesa)
         VALUES ($1, $2, $3, $4, 'Libre', TRUE, $5, $6) RETURNING *`,
        [numero, tipo, zona, capacidad, token, pin]
      );
      creadas.push(p);
    }

    res.status(201).json({ creadas: true, puestos: creadas });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 2. Crear un puesto (Configuración)
router.post('/puestos', async (req, res) => {
  const { numero, tipo, zona, capacidad } = req.body;
  if (!numero || !tipo) {
    return res.status(400).json({ error: 'Número y tipo de mesa/barra son obligatorios.' });
  }
  try {
    await asegurarColumnasSalon(req.db, req.schema);
    const { token, pin } = generarCredencialesMesa();
    const { rows } = await req.db.query(
      `INSERT INTO puestos (numero, tipo, zona, capacidad, estado, activo, token_sesion, pin_mesa)
       VALUES ($1, $2, $3, $4, 'Libre', TRUE, $5, $6) RETURNING *`,
      [numero, tipo, zona || 'Salon Principal', parseInt(capacidad || 2), token, pin]
    );
    res.status(201).json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 2b. Rotar PIN y token de sesión de una mesa manualmente
router.post('/puestos/:id/rotar-pin', async (req, res) => {
  try {
    await asegurarColumnasSalon(req.db, req.schema);
    const { token, pin } = generarCredencialesMesa();
    const { rows } = await req.db.query(
      `UPDATE puestos SET token_sesion = $1, pin_mesa = $2 WHERE id = $3 RETURNING id, numero, tipo, token_sesion, pin_mesa`,
      [token, pin, req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Mesa no encontrada.' });
    const io = getIO();
    if (io) io.emit('mesa_actualizada', { id_puesto: req.params.id, pinRotado: true });
    res.json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 2c. Listar pedidos online (Delivery / Retiro en Local) pagados para despacho en salón
router.get('/deliveries', async (req, res) => {
  try {
    await asegurarColumnasSalon(req.db, req.schema);
    const comRes = await req.db.query(`
      SELECT c.*
      FROM comandas c
      WHERE COALESCE(c.tipo_servicio, 'Mesa') IN ('Delivery', 'Retiro')
        AND c.estado IN ('Abierta', 'Cuenta Pedida')
      ORDER BY c.abierta_el DESC
    `);

    const resultado = [];
    for (const com of comRes.rows) {
      const itemsRes = await req.db.query(
        `SELECT ic.*, p.nombre_producto
         FROM items_comanda ic
         JOIN productos p ON ic.id_producto = p.id
         WHERE ic.id_comanda = $1
         ORDER BY ic.creado_el ASC`,
        [com.id]
      );
      const total_usd = itemsRes.rows.reduce(
        (acc, it) => acc + Number(it.precio_unitario_usd) * Number(it.cantidad),
        0
      );
      resultado.push({
        ...com,
        total_usd: Number(total_usd.toFixed(2)),
        items: itemsRes.rows,
      });
    }
    res.json(resultado);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 3. Obtener comanda activa de un puesto
router.get('/puestos/:id/comanda-activa', async (req, res) => {
  try {
    await asegurarColumnasSalon(req.db, req.schema);
    const comRes = await req.db.query(
      `SELECT c.*, cont.razon_social, cont.rif
       FROM comandas c
       LEFT JOIN contribuyentes cont ON c.id_cliente = cont.id
       WHERE c.id_puesto = $1 AND c.estado IN ('Abierta', 'Cuenta Pedida')
       ORDER BY c.abierta_el DESC LIMIT 1`,
      [req.params.id]
    );

    if (comRes.rows.length === 0) {
      return res.json(null);
    }

    const comanda = comRes.rows[0];

    const itemsRes = await req.db.query(
      `SELECT ic.*, p.nombre_producto, p.codigo_barras, p.precio_venta_usd
       FROM items_comanda ic
       JOIN productos p ON ic.id_producto = p.id
       WHERE ic.id_comanda = $1
       ORDER BY ic.creado_el ASC`,
      [comanda.id]
    );

    res.json({
      ...comanda,
      items: itemsRes.rows
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 4. Abrir una comanda para un puesto
router.post('/comandas', async (req, res) => {
  const { id_puesto, id_cliente, mesero, nota_general } = req.body;
  if (!id_puesto) {
    return res.status(400).json({ error: 'Debe especificar el puesto (mesa/barra).' });
  }

  const client = req.db;

  try {
    await client.query('BEGIN');

    const pRes = await client.query('SELECT estado FROM puestos WHERE id = $1 FOR UPDATE', [id_puesto]);
    if (pRes.rows.length === 0) {
      throw new Error('El puesto no existe.');
    }
    if (pRes.rows[0].estado !== 'Libre') {
      throw new Error('La mesa o puesto ya está ocupada o reservada.');
    }

    const comRes = await client.query(
      `INSERT INTO comandas (id_puesto, id_cliente, mesero, id_usuario_apertura, estado, nota_general)
       VALUES ($1, $2, $3, $4, 'Abierta', $5) RETURNING *`,
      [id_puesto, id_cliente || null, mesero || 'Mesonero Central', req.user?.id || null, nota_general || null]
    );
    const comanda = comRes.rows[0];

    await client.query('UPDATE puestos SET estado = \'Ocupado\' WHERE id = $1', [id_puesto]);

    await client.query('COMMIT');
    const io = getIO();
    if (io) io.emit('mesa_actualizada', { comanda_id: comanda.id, id_puesto });
    res.status(201).json(comanda);

  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message });
  }
});

// 5. Agregar ítems a una comanda (Manda orden a bar/cocina)
router.post('/comandas/:id/items', async (req, res) => {
  const { items } = req.body;
  if (!items || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Debe proporcionar la lista de platos/bebidas a comandar.' });
  }

  const client = req.db;

  try {
    await client.query('BEGIN');

    const comId = req.params.id;

    for (const item of items) {
      const prodRes = await client.query('SELECT precio_venta_usd FROM productos WHERE id = $1', [item.id_producto]);
      if (prodRes.rows.length === 0) {
        throw new Error(`Producto ${item.id_producto} no existe.`);
      }
      const precio = parseFloat(prodRes.rows[0].precio_venta_usd);

      await client.query(
        `INSERT INTO items_comanda (id_comanda, id_producto, cantidad, precio_unitario_usd, nota_item, estado_cocina)
         VALUES ($1, $2, $3, $4, $5, 'Pendiente')`,
        [comId, item.id_producto, parseInt(item.cantidad || 1), precio, item.nota_item || null]
      );
    }

    await client.query('COMMIT');

    const io = getIO();
    if (io) {
      io.emit('nueva_comanda_item', { comanda_id: comId });
      io.emit('mesa_actualizada', { comanda_id: comId });
    }

    res.json({ success: true, mensaje: 'Comanda enviada a cocina/bar.' });

  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message });
  }
});

// 6. Obtener lista de pedidos pendientes para Cocina/Bar (incluye mesas y Delivery/Retiro)
router.get('/pedidos-cocina', async (req, res) => {
  try {
    await asegurarColumnasSalon(req.db, req.schema);
    const { rows } = await req.db.query(`
      SELECT ic.*, p.nombre_producto, p.categoria,
             pts.numero AS numero_puesto, pts.tipo AS tipo_puesto,
             COALESCE(c.tipo_servicio, 'Mesa') AS tipo_servicio,
             c.cliente_nombre, c.cliente_telefono, c.direccion_entrega
      FROM items_comanda ic
      JOIN productos p ON ic.id_producto = p.id
      JOIN comandas c ON ic.id_comanda = c.id
      LEFT JOIN puestos pts ON c.id_puesto = pts.id
      WHERE ic.estado_cocina IN ('Pendiente', 'En Preparacion')
        AND c.estado IN ('Abierta', 'Cuenta Pedida')
      ORDER BY ic.creado_el ASC
    `);
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 7. Cambiar estado de preparación de un ítem (Cocina / Barman panel)
router.patch('/items-comanda/:id/cocina', async (req, res) => {
  const { estado_cocina } = req.body;
  if (!estado_cocina) {
    return res.status(400).json({ error: 'estado_cocina es requerido.' });
  }
  try {
    const { rows } = await req.db.query(
      `UPDATE items_comanda SET estado_cocina = $1 WHERE id = $2 RETURNING *`,
      [estado_cocina, req.params.id]
    );

    const io = getIO();
    if (io) {
      io.emit('cambio_estado_cocina', { item_id: req.params.id, estado: estado_cocina });
      if (rows[0]?.id_comanda) {
        io.emit('mesa_actualizada', { comanda_id: rows[0].id_comanda });
      }
    }

    res.json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 8. Marcar puesto como Cuenta Pedida (Mesa pide cuenta)
router.post('/comandas/:id/pedir-cuenta', async (req, res) => {
  const client = req.db;
  try {
    await asegurarColumnasSalon(client, req.schema);
    await client.query('BEGIN');

    const comId = req.params.id;
    await client.query(
      `UPDATE comandas
       SET estado = 'Cuenta Pedida',
           pago_solicitado_metodo = COALESCE(pago_solicitado_metodo, 'Por definir'),
           pago_estado = COALESCE(pago_estado, 'Esperando Mesonero')
       WHERE id = $1`,
      [comId]
    );

    const comRes = await client.query('SELECT id_puesto FROM comandas WHERE id = $1', [comId]);
    const idPuesto = comRes.rows[0]?.id_puesto || null;
    if (idPuesto) {
      await client.query('UPDATE puestos SET estado = \'Cuenta Pedida\' WHERE id = $1', [idPuesto]);
    }

    await client.query('COMMIT');
    const io = getIO();
    if (io) {
      io.emit('mesa_actualizada', { comanda_id: comId, id_puesto: idPuesto });
    }
    res.json({ success: true, mensaje: 'Mesa solicitó cuenta. Estatus actualizado.' });

  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message });
  }
});

// 9. Cerrar Comanda por Factura (y rotar token/PIN de la mesa física para invalidar QR previos)
router.post('/comandas/:id/cerrar', async (req, res) => {
  const client = req.db;
  try {
    await asegurarColumnasSalon(client, req.schema);
    await client.query('BEGIN');

    const comId = req.params.id;
    const comRes = await client.query('SELECT id_puesto, COALESCE(tipo_servicio, \'Mesa\') AS tipo_servicio FROM comandas WHERE id = $1', [comId]);
    const pId = comRes.rows[0]?.id_puesto || null;
    const tipoServicio = comRes.rows[0]?.tipo_servicio || 'Mesa';

    if (pId && tipoServicio === 'Mesa') {
      const { token, pin } = generarCredencialesMesa();
      await client.query(
        `UPDATE puestos SET estado = 'Libre', token_sesion = $1, pin_mesa = $2 WHERE id = $3`,
        [token, pin, pId]
      );
    }

    await client.query(
      `UPDATE comandas
       SET estado = 'Cerrada',
           pago_estado = 'Pagado',
           cerrada_el = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [comId]
    );

    await client.query('COMMIT');
    const io = getIO();
    if (io) {
      io.emit('mesa_actualizada', { comanda_id: comId, id_puesto: pId, cerrada: true, tipo_servicio: tipoServicio });
    }
    res.json({ success: true, mensaje: 'Comanda cerrada, sesión rotada y mesa liberada.' });

  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message });
  }
});

export default router;
