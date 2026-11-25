import { Router } from 'express';
import { pool } from '../db.js';

const router = Router();

// 1. Abrir un turno de caja
router.post('/abrir', async (req, res) => {
  const { fondo_inicial_usd, fondo_inicial_ves, observaciones } = req.body;
  const idUsuario = req.user?.id;
  const centroCosto = req.user?.centro || 'Global';

  if (!idUsuario) {
    return res.status(401).json({ error: 'Debe iniciar sesión para abrir un turno de caja.' });
  }

  try {
    // Verificar si el usuario ya tiene un turno abierto
    const turnoAbierto = await req.db.query(
      `SELECT id, numero_turno FROM turnos WHERE id_usuario = $1 AND estado = 'Abierto'`,
      [idUsuario]
    );

    if (turnoAbierto.rows.length > 0) {
      return res.status(400).json({ error: 'Ya tienes un turno activo abierto en este centro.', turno: turnoAbierto.rows[0] });
    }

    // Obtener la tasa BCV para calcular el fondo en VES si es necesario
    const tasaBcv = await pool.query(
      `SELECT monto_tasa FROM public.tasas_cambio WHERE codigo_divisa = 'VES' ORDER BY fecha_vigencia DESC LIMIT 1`
    );
    const tasa = parseFloat(tasaBcv.rows[0]?.monto_tasa || 36.00);

    const fUsd = parseFloat(fondo_inicial_usd || 0);
    const fVes = parseFloat(fondo_inicial_ves || (fUsd * tasa));

    const { rows: [turno] } = await req.db.query(
      `INSERT INTO turnos (id_usuario, centro_costo, fondo_inicial_usd, fondo_inicial_ves, observaciones)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [idUsuario, centroCosto, fUsd, fVes, observaciones || null]
    );

    res.status(201).json(turno);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. Cerrar un turno de caja y realizar arqueo
router.patch('/:id/cerrar', async (req, res) => {
  const { id } = req.params;
  const { cierre_efectivo_usd, cierre_efectivo_ves, observaciones } = req.body;

  const client = req.db;

  try {
    await client.query('BEGIN');

    // Obtener el turno bloqueando la fila
    const { rows: [turno] } = await client.query(
      `SELECT * FROM turnos WHERE id = $1 AND estado = 'Abierto' FOR UPDATE`,
      [id]
    );

    if (!turno) {
      throw new Error('El turno especificado no existe o ya fue cerrado.');
    }

    // Calcular las ventas realizadas en este turno por el usuario
    const ventasRes = await client.query(
      `SELECT 
        COALESCE(SUM(total_final_usd), 0) AS total_usd, 
        COALESCE(SUM(total_final_ves), 0) AS total_ves,
        COALESCE(SUM(monto_igtf_usd), 0) AS igtf_usd
       FROM ventas 
       WHERE id_usuario = $1 AND numero_turno = $2`,
      [turno.id_usuario, turno.numero_turno]
    );

    const totalUsd = parseFloat(ventasRes.rows[0].total_usd) || 0;
    const totalVes = parseFloat(ventasRes.rows[0].total_ves) || 0;
    const igtfUsd = parseFloat(ventasRes.rows[0].igtf_usd) || 0;

    const tasaBcv = await pool.query(
      `SELECT monto_tasa FROM public.tasas_cambio WHERE codigo_divisa = 'VES' ORDER BY fecha_vigencia DESC LIMIT 1`
    );
    const tasa = parseFloat(tasaBcv.rows[0]?.monto_tasa || 36.00);
    const igtfVes = parseFloat((igtfUsd * tasa).toFixed(2));

    const efectivoCierreUsd = parseFloat(cierre_efectivo_usd || 0);
    const efectivoCierreVes = parseFloat(cierre_efectivo_ves || 0);

    const fondoUsd = parseFloat(turno.fondo_inicial_usd);
    const fondoVes = parseFloat(turno.fondo_inicial_ves);

    // Diferencia: Cierre efectivo - (Fondo Inicial + Ventas)
    const difUsd = parseFloat((efectivoCierreUsd - (fondoUsd + totalUsd)).toFixed(2));
    const difVes = parseFloat((efectivoCierreVes - (fondoVes + totalVes)).toFixed(2));

    const { rows: [cerrado] } = await client.query(
      `UPDATE turnos SET
        estado = 'Cerrado',
        fecha_cierre = CURRENT_TIMESTAMP,
        cierre_efectivo_usd = $1,
        cierre_efectivo_ves = $2,
        cierre_diferencia_usd = $3,
        cierre_diferencia_ves = $4,
        total_ventas_usd = $5,
        total_ventas_ves = $6,
        total_igtf_usd = $7,
        total_igtf_ves = $8,
        observaciones = COALESCE($9, observaciones)
       WHERE id = $10 RETURNING *`,
      [efectivoCierreUsd, efectivoCierreVes, difUsd, difVes, totalUsd, totalVes, igtfUsd, igtfVes, observaciones || null, id]
    );

    await client.query('COMMIT');
    res.json(cerrado);

  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  }
});

// 3. Obtener el turno actual del usuario conectado
router.get('/actual', async (req, res) => {
  const idUsuario = req.user?.id;

  if (!idUsuario) {
    return res.json({ turno: null });
  }

  try {
    const { rows } = await req.db.query(
      `SELECT t.*, u.nombre_completo, u.rol, u.centro_costo
       FROM turnos t
       JOIN usuarios_internos u ON u.id = t.id_usuario
       WHERE t.id_usuario = $1 AND t.estado = 'Abierto'
       ORDER BY t.fecha_apertura DESC LIMIT 1`,
      [idUsuario]
    );

    if (rows.length === 0) {
      return res.json({ turno: null });
    }

    const turno = rows[0];

    // Contar transacciones
    const ventas = await req.db.query(
      `SELECT COUNT(*) AS total_transacciones, COALESCE(SUM(total_final_usd), 0) AS total_usd
       FROM ventas WHERE id_usuario = $1 AND numero_turno = $2`,
      [turno.id_usuario, turno.numero_turno]
    );

    res.json({
      turno,
      resumen: {
        transacciones: parseInt(ventas.rows[0].total_transacciones) || 0,
        total_usd: parseFloat(ventas.rows[0].total_usd) || 0,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Historial de turnos cerrados
router.get('/historial', async (req, res) => {
  const { centro, desde, hasta } = req.query;
  const idUsuario = req.user?.id;
  const esDueño = req.user?.rol === 'Dueño';

  try {
    let query = `
      SELECT t.*, u.nombre_completo, u.rol, u.centro_costo
      FROM turnos t
      JOIN usuarios_internos u ON u.id = t.id_usuario
      WHERE 1=1
    `;
    const params = [];
    let paramIdx = 1;

    // Si no es dueño/administrador, solo ve sus propios turnos
    if (!esDueño) {
      query += ` AND t.id_usuario = $${paramIdx++}`;
      params.push(idUsuario);
    }

    if (centro) {
      query += ` AND t.centro_costo = $${paramIdx++}`;
      params.push(centro);
    }

    if (desde) {
      query += ` AND t.fecha_apertura >= $${paramIdx++}`;
      params.push(desde);
    }

    if (hasta) {
      query += ` AND t.fecha_apertura <= $${paramIdx++}`;
      params.push(hasta);
    }

    query += ` ORDER BY t.fecha_apertura DESC LIMIT 100`;

    const { rows } = await req.db.query(query, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
