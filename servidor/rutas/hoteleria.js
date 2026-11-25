import { Router } from 'express';
import { pool } from '../db.js';

const router = Router();

// 1. Listar todas las habitaciones
router.get('/habitaciones', async (req, res) => {
  try {
    const { rows } = await req.db.query('SELECT * FROM habitaciones ORDER BY numero');
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 2. Crear una habitación (Configuración)
router.post('/habitaciones', async (req, res) => {
  const { numero, tipo, piso, capacidad_pax, precio_usd, descripcion } = req.body;
  if (!numero || !tipo || !precio_usd) {
    return res.status(400).json({ error: 'Número, tipo y precio son requeridos.' });
  }
  try {
    const { rows } = await req.db.query(
      `INSERT INTO habitaciones (numero, tipo, piso, capacidad_pax, precio_usd, estado, descripcion)
       VALUES ($1, $2, $3, $4, $5, 'Disponible', $6) RETURNING *`,
      [numero, tipo, parseInt(piso || 1), parseInt(capacidad_pax || 2), parseFloat(precio_usd), descripcion || null]
    );
    res.status(201).json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 3. Cambiar estado de habitación
router.patch('/habitaciones/:id/estado', async (req, res) => {
  const { estado } = req.body;
  try {
    const { rows } = await req.db.query(
      'UPDATE habitaciones SET estado = $1 WHERE id = $2 RETURNING *',
      [estado, req.params.id]
    );
    res.json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 4. Listar reservas
router.get('/reservas', async (req, res) => {
  try {
    const { rows } = await req.db.query(`
      SELECT r.*, h.numero as numero_habitacion, h.tipo as tipo_habitacion, c.razon_social, c.rif
      FROM reservas_hotel r
      JOIN habitaciones h ON r.id_habitacion = h.id
      JOIN contribuyentes c ON r.id_cliente = c.id
      ORDER BY r.creado_el DESC
    `);
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 5. Crear Reserva (Check-In / Libro Huespedes MINTUR)
router.post('/reservas', async (req, res) => {
  const { id_habitacion, id_cliente, fecha_checkin, fecha_checkout, tarifa_usd, adultos, ninos, canal_reserva, observaciones, huesped } = req.body;
  
  if (!id_habitacion || !id_cliente || !fecha_checkin || !fecha_checkout || !tarifa_usd) {
    return res.status(400).json({ error: 'Habitación, Cliente, Fechas e Tarifa son obligatorios.' });
  }

  const client = req.db;

  try {
    await client.query('BEGIN');

    // 5.1. Verificar que la habitación esté disponible
    const habRes = await client.query('SELECT estado FROM habitaciones WHERE id = $1 FOR UPDATE', [id_habitacion]);
    if (habRes.rows.length === 0) {
      throw new Error('La habitación no existe.');
    }
    if (habRes.rows[0].estado !== 'Disponible') {
      throw new Error('La habitación no está disponible para check-in.');
    }

    // 5.2. Crear la reserva
    const resRes = await client.query(
      `INSERT INTO reservas_hotel (id_habitacion, id_cliente, fecha_checkin, fecha_checkout, tarifa_usd, adultos, ninos, canal_reserva, observaciones, estado, id_recepcionista)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'Activa', $10) RETURNING *`,
      [id_habitacion, id_cliente, fecha_checkin, fecha_checkout, parseFloat(tarifa_usd), parseInt(adultos || 1), parseInt(ninos || 0), canal_reserva || 'Directo', observaciones || null, req.user?.id || null]
    );
    const reserva = resRes.rows[0];

    // 5.3. Cambiar estado de habitación a Ocupada
    await client.query('UPDATE habitaciones SET estado = \'Ocupada\' WHERE id = $1', [id_habitacion]);

    // 5.4. Registrar en el libro de huéspedes MINTUR
    if (huesped) {
      await client.query(
        `INSERT INTO libro_huespedes (id_reserva, nombres, apellidos, tipo_documento, numero_documento, nacionalidad, procedencia, destino, profesion, fecha_nacimiento)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [reserva.id, huesped.nombres, huesped.apellidos, huesped.tipo_documento, huesped.numero_documento, huesped.nacionalidad || 'Venezolana', huesped.procedencia || null, huesped.destino || null, huesped.profesion || null, huesped.fecha_nacimiento || null]
      );
    }

    // 5.5. Cargar cargo base automático del hospedaje en folios del huésped
    const bcvRes = await pool.query(`SELECT monto_tasa FROM public.tasas_cambio WHERE codigo_divisa = 'VES' ORDER BY fecha_vigencia DESC LIMIT 1`);
    const tasa = parseFloat(bcvRes.rows[0]?.monto_tasa || 36.00);

    const noches = Math.max(1, Math.floor((new Date(fecha_checkout) - new Date(fecha_checkin)) / (1000 * 60 * 60 * 24)));
    const totalHospedajeUsd = parseFloat(tarifa_usd) * noches;
    const inaturUsd = totalHospedajeUsd * 0.01; // 1% MINTUR INATUR
    const inaturVes = inaturUsd * tasa;

    await client.query(
      `INSERT INTO folio_huespedes (id_reserva, concepto, modulo_origen, monto_usd, monto_inatur_usd, monto_inatur_ves, tasa_bcv_momento, facturado)
       VALUES ($1, $2, 'Hotel', $3, $4, $5, $6, FALSE)`,
      [reserva.id, `Hospedaje - ${noches} Noches`, 'Hotel', totalHospedajeUsd, inaturUsd, inaturVes, tasa]
    );

    await client.query('COMMIT');
    res.status(201).json({ success: true, reserva });

  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message });
  }
});

// 6. Listar folios de una reserva
router.get('/reservas/:id/folios', async (req, res) => {
  try {
    const { rows } = await req.db.query('SELECT * FROM folio_huespedes WHERE id_reserva = $1 ORDER BY creado_el DESC', [req.params.id]);
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 7. Cargar cargo extra a folio (Consumos, SPA, Bar, SPA, etc. con 1% INATUR si es origen Hotel)
router.post('/reservas/:id/folios', async (req, res) => {
  const { concepto, modulo_origen, monto_usd } = req.body;
  if (!concepto || !monto_usd) {
    return res.status(400).json({ error: 'Concepto y monto son requeridos.' });
  }

  const client = req.db;

  try {
    const bcvRes = await pool.query(`SELECT monto_tasa FROM public.tasas_cambio WHERE codigo_divisa = 'VES' ORDER BY fecha_vigencia DESC LIMIT 1`);
    const tasa = parseFloat(bcvRes.rows[0]?.monto_tasa || 36.00);

    const extraUsd = parseFloat(monto_usd);
    const inaturUsd = (modulo_origen === 'Hotel') ? extraUsd * 0.01 : 0.00;
    const inaturVes = inaturUsd * tasa;

    const { rows } = await client.query(
      `INSERT INTO folio_huespedes (id_reserva, concepto, modulo_origen, monto_usd, monto_inatur_usd, monto_inatur_ves, tasa_bcv_momento, facturado)
       VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE) RETURNING *`,
      [req.params.id, concepto, modulo_origen || 'Otros', extraUsd, inaturUsd, inaturVes, tasa]
    );

    res.status(201).json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 8. Checkout de una reserva (Check-Out)
router.post('/reservas/:id/checkout', async (req, res) => {
  const client = req.db;
  try {
    await client.query('BEGIN');

    // 8.1. Obtener la reserva y su habitación
    const resRes = await client.query('SELECT * FROM reservas_hotel WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (resRes.rows.length === 0) {
      throw new Error('La reserva no existe.');
    }
    const reserva = resRes.rows[0];

    // 8.2. Actualizar estado de habitación a Sucia (requiere limpieza post-check-out)
    await client.query('UPDATE habitaciones SET estado = \'Sucia\' WHERE id = $1', [reserva.id_habitacion]);

    // 8.3. Marcar reserva como Checkout
    await client.query('UPDATE reservas_hotel SET estado = \'CheckOut\' WHERE id = $1', [reserva.id]);

    // 8.4. Marcar todos los folios como facturados
    await client.query('UPDATE folio_huespedes SET facturado = TRUE WHERE id_reserva = $1', [reserva.id]);

    await client.query('COMMIT');
    res.json({ success: true, mensaje: 'Habitación desalojada y en estado de limpieza (Sucia). Folio cerrado.' });

  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message });
  }
});

// 9. Listar libro huespedes MINTUR
router.get('/libro-huespedes', async (req, res) => {
  try {
    const { rows } = await req.db.query('SELECT * FROM libro_huespedes ORDER BY fecha_registro DESC LIMIT 200');
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
