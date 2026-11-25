import { Router } from 'express';

const router = Router();

// 1. Obtener todas las cuentas bancarias
router.get('/cuentas', async (req, res) => {
  try {
    const { rows } = await req.db.query('SELECT * FROM bancos_cuentas ORDER BY banco_nombre, numero_cuenta');
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 2. Crear una nueva cuenta bancaria
router.post('/cuentas', async (req, res) => {
  const { banco_nombre, numero_cuenta, tipo_cuenta, moneda_codigo, saldo_actual } = req.body;
  if (!banco_nombre || !numero_cuenta) {
    return res.status(400).json({ error: 'banco_nombre y numero_cuenta son obligatorios.' });
  }

  const client = req.db;

  try {
    const isoCode = moneda_codigo || 'USD';
    // Asegurar que la divisa existe en la BD del tenant
    await client.query(`INSERT INTO divisas (codigo_iso, nombre, simbolo) VALUES ($1, $1, $1) ON CONFLICT DO NOTHING`, [isoCode]);

    const { rows } = await client.query(
      `INSERT INTO bancos_cuentas (banco_nombre, numero_cuenta, tipo_cuenta, moneda_codigo, saldo_actual) 
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [banco_nombre, numero_cuenta, tipo_cuenta || 'Corriente', isoCode, parseFloat(saldo_actual || 0)]
    );
    res.status(201).json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 3. Obtener movimientos bancarios
router.get('/movimientos', async (req, res) => {
  try {
    const { rows } = await req.db.query(
      `SELECT m.*, c.banco_nombre, c.numero_cuenta, c.moneda_codigo 
       FROM bancos_movimientos m
       JOIN bancos_cuentas c ON m.id_cuenta = c.id
       ORDER BY m.creado_el DESC`
    );
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 4. Registrar movimiento manual (Ingreso / Egreso)
router.post('/movimientos', async (req, res) => {
  const { id_cuenta, descripcion, tipo_movimiento, monto, referencia } = req.body;
  
  if (!id_cuenta || !descripcion || !tipo_movimiento || isNaN(monto) || monto <= 0) {
    return res.status(400).json({ error: 'Faltan datos requeridos o monto inválido.' });
  }

  const client = req.db;

  try {
    await client.query('BEGIN');

    // Registrar el movimiento bancario
    const movRes = await client.query(
      `INSERT INTO bancos_movimientos (id_cuenta, descripcion, tipo_movimiento, monto, referencia, conciliado)
       VALUES ($1, $2, $3, $4, $5, FALSE) RETURNING *`,
      [id_cuenta, descripcion, tipo_movimiento, parseFloat(monto), referencia || null]
    );

    const nuevoMov = movRes.rows[0];

    // Actualizar el saldo actual de la cuenta bancaria
    const factor = tipo_movimiento === 'Ingreso' ? 1.0 : -1.0;
    await client.query(
      `UPDATE bancos_cuentas SET saldo_actual = saldo_actual + $1 WHERE id = $2`,
      [parseFloat(monto) * factor, id_cuenta]
    );

    // Registrar rastro en auditoría fiscal
    await client.query(
      `INSERT INTO auditoria_fiscal (tabla_afectada, id_registro_afectado, accion, valor_nuevo, usuario_id)
       VALUES ('bancos_movimientos', $1, 'INSERT', $2::jsonb, $3)`,
      [nuevoMov.id, JSON.stringify(nuevoMov), req.user?.nombre || 'SISTEMA']
    );

    await client.query('COMMIT');
    res.json({ success: true, mensaje: 'Movimiento bancario registrado y saldo actualizado.', movimiento: nuevoMov });

  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message });
  }
});

// 5. Conciliar un movimiento bancario
router.patch('/movimientos/:id/conciliar', async (req, res) => {
  const { id } = req.params;
  
  try {
    const { rowCount } = await req.db.query(
      `UPDATE bancos_movimientos SET conciliado = TRUE WHERE id = $1`,
      [id]
    );

    if (rowCount === 0) {
      return res.status(404).json({ error: 'Movimiento no encontrado.' });
    }

    res.json({ success: true, mensaje: 'Movimiento bancario marcado como conciliado.' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
