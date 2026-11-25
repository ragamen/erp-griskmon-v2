import { Router } from 'express';
import { getIO } from '../socket.js';

const router = Router();

// 1. Listar todos los puestos (mesas, barras, terraza, etc.)
router.get('/puestos', async (req, res) => {
  try {
    const { rows } = await req.db.query('SELECT * FROM puestos WHERE activo = TRUE ORDER BY tipo, numero');
    res.json(rows);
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
    const { rows } = await req.db.query(
      `INSERT INTO puestos (numero, tipo, zona, capacidad, estado, activo)
       VALUES ($1, $2, $3, $4, 'Libre', TRUE) RETURNING *`,
      [numero, tipo, zona || 'Salon Principal', parseInt(capacidad || 2)]
    );
    res.status(201).json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 3. Obtener comanda activa de un puesto
router.get('/puestos/:id/comanda-activa', async (req, res) => {
  try {
    // Buscar comanda Abierta o Cuenta Pedida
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

    // Obtener ítems de la comanda con detalles del producto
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

    // 4.1. Verificar estado del puesto
    const pRes = await client.query('SELECT estado FROM puestos WHERE id = $1 FOR UPDATE', [id_puesto]);
    if (pRes.rows.length === 0) {
      throw new Error('El puesto no existe.');
    }
    if (pRes.rows[0].estado !== 'Libre') {
      throw new Error('La mesa o puesto ya está ocupada o reservada.');
    }

    // 4.2. Crear comanda
    const comRes = await client.query(
      `INSERT INTO comandas (id_puesto, id_cliente, mesero, id_usuario_apertura, estado, nota_general)
       VALUES ($1, $2, $3, $4, 'Abierta', $5) RETURNING *`,
      [id_puesto, id_cliente || null, mesero || 'Mesonero Central', req.user?.id || null, nota_general || null]
    );
    const comanda = comRes.rows[0];

    // 4.3. Actualizar estado de puesto a Ocupado
    await client.query('UPDATE puestos SET estado = \'Ocupado\' WHERE id = $1', [id_puesto]);

    await client.query('COMMIT');
    res.status(201).json(comanda);

  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message });
  }
});

// 5. Agregar ítems a una comanda (Manda orden a bar/cocina)
router.post('/comandas/:id/items', async (req, res) => {
  const { items } = req.body; // Array de { id_producto, cantidad, nota_item }
  if (!items || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Debe proporcionar la lista de platos/bebidas a comandar.' });
  }

  const client = req.db;

  try {
    await client.query('BEGIN');

    const comId = req.params.id;

    for (const item of items) {
      // Buscar precio venta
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

    // Notificar por WebSocket al panel de Cocina y Bar
    const io = getIO();
    if (io) {
      io.emit('nueva_comanda_item', { comanda_id: comId });
    }

    res.json({ success: true, mensaje: 'Comanda enviada a cocina/bar.' });

  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message });
  }
});

// 6. Obtener lista de pedidos pendientes para Cocina/Bar
router.get('/pedidos-cocina', async (req, res) => {
  try {
    const { rows } = await req.db.query(`
      SELECT ic.*, p.nombre_producto, p.categoria, pts.numero as numero_puesto, pts.tipo as tipo_puesto
      FROM items_comanda ic
      JOIN productos p ON ic.id_producto = p.id
      JOIN comandas c ON ic.id_comanda = c.id
      JOIN puestos pts ON c.id_puesto = pts.id
      WHERE ic.estado_cocina IN ('Pendiente', 'En Preparacion')
      ORDER BY ic.creado_el ASC
    `);
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 7. Cambiar estado de preparación de un ítem (Cocina / Barman panel)
router.patch('/items-comanda/:id/cocina', async (req, res) => {
  const { estado_cocina } = req.body; // 'En Preparacion', 'Listo', 'Entregado'
  if (!estado_cocina) {
    return res.status(400).json({ error: 'estado_cocina es requerido.' });
  }
  try {
    const { rows } = await req.db.query(
      `UPDATE items_comanda SET estado_cocina = $1 WHERE id = $2 RETURNING *`,
      [estado_cocina, req.params.id]
    );

    // Notificar cambio por WebSocket
    const io = getIO();
    if (io) {
      io.emit('cambio_estado_cocina', { item_id: req.params.id, estado: estado_cocina });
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
    await client.query('BEGIN');

    const comId = req.params.id;
    // Cambiar estado comanda
    await client.query('UPDATE comandas SET estado = \'Cuenta Pedida\' WHERE id = $1', [comId]);

    // Cambiar estado del puesto
    const comRes = await client.query('SELECT id_puesto FROM comandas WHERE id = $1', [comId]);
    if (comRes.rows.length > 0) {
      await client.query('UPDATE puestos SET estado = \'Cuenta Pedida\' WHERE id = $1', [comRes.rows[0].id_puesto]);
    }

    await client.query('COMMIT');
    res.json({ success: true, mensaje: 'Mesa solicitó cuenta. Estatus actualizado.' });

  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message });
  }
});

// 9. Cerrar / Cerrar Comanda por Factura
router.post('/comandas/:id/cerrar', async (req, res) => {
  const client = req.db;
  try {
    await client.query('BEGIN');

    const comId = req.params.id;
    const comRes = await client.query('SELECT id_puesto FROM comandas WHERE id = $1', [comId]);
    if (comRes.rows.length > 0) {
      const pId = comRes.rows[0].id_puesto;
      // Liberar mesa
      await client.query('UPDATE puestos SET estado = \'Libre\' WHERE id = $1', [pId]);
    }

    // Cerrar comanda
    await client.query('UPDATE comandas SET estado = \'Cerrada\', cerrada_el = CURRENT_TIMESTAMP WHERE id = $1', [comId]);

    await client.query('COMMIT');
    res.json({ success: true, mensaje: 'Comanda cerrada y mesa liberada.' });

  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message });
  }
});

export default router;
