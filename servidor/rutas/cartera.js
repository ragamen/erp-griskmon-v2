import { Router } from 'express';
import { pool } from '../db.js';

const router = Router();

// 1. Obtener toda la cartera de deudas (CxC y CxP)
router.get('/', async (req, res) => {
  try {
    const { rows } = await req.db.query(`
      SELECT c.*, cont.razon_social, cont.rif 
      FROM cartera_financiera c
      JOIN contribuyentes cont ON c.id_contribuyente = cont.id
      ORDER BY c.fecha_vencimiento ASC
    `);
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 2. Registrar una nueva deuda manual (por ejemplo, venta o compra a crédito)
router.post('/', async (req, res) => {
  const { id_contribuyente, tipo_operacion, monto_original_usd, tasa_emision, fecha_vencimiento } = req.body;
  
  if (!id_contribuyente || !tipo_operacion || !monto_original_usd || !fecha_vencimiento) {
    return res.status(400).json({ error: 'Faltan datos requeridos para registrar la cartera.' });
  }

  const client = req.db;

  try {
    let tasa = parseFloat(tasa_emision);
    if (!tasa || isNaN(tasa)) {
      const bcvRes = await pool.query(`SELECT monto_tasa FROM public.tasas_cambio WHERE codigo_divisa = 'VES' ORDER BY fecha_vigencia DESC LIMIT 1`);
      tasa = parseFloat(bcvRes.rows[0]?.monto_tasa || 36.00);
    }

    const { rows } = await client.query(
      `INSERT INTO cartera_financiera 
       (id_contribuyente, tipo_operacion, monto_original_usd, monto_pendiente_usd, tasa_emision, fecha_vencimiento, estado) 
       VALUES ($1, $2, $3, $3, $4, $5, 'Pendiente') RETURNING *`,
      [id_contribuyente, tipo_operacion, parseFloat(monto_original_usd), tasa, fecha_vencimiento]
    );

    res.status(201).json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 3. Procesar un pago/abono con cálculo automático de Diferencial de Fluctuación Cambiaria (VES)
router.post('/abono', async (req, res) => {
  const { id_cartera, monto_abonado_usd, id_cuenta_banco, referencia } = req.body;

  if (!id_cartera || isNaN(monto_abonado_usd) || monto_abonado_usd <= 0) {
    return res.status(400).json({ error: 'Faltan campos obligatorios o monto inválido.' });
  }

  const client = req.db;

  try {
    await client.query('BEGIN');

    // 3.1. Obtener la deuda bloqueando la fila
    const debtRes = await client.query(
      `SELECT * FROM cartera_financiera WHERE id = $1 FOR UPDATE`,
      [id_cartera]
    );

    if (debtRes.rows.length === 0) {
      throw new Error('La cuenta o deuda especificada no existe.');
    }

    const deuda = debtRes.rows[0];
    if (deuda.estado === 'Pagado') {
      throw new Error('Esta deuda ya se encuentra totalmente saldada.');
    }

    const montoAbono = parseFloat(monto_abonado_usd);
    const montoPendienteActual = parseFloat(deuda.monto_pendiente_usd);

    if (montoAbono > montoPendienteActual) {
      throw new Error(`El monto abonado ($${montoAbono}) supera la deuda pendiente ($${montoPendienteActual}).`);
    }

    const nuevoPendiente = parseFloat((montoPendienteActual - montoAbono).toFixed(2));
    const nuevoEstado = nuevoPendiente <= 0 ? 'Pagado' : 'Pendiente';

    // 3.2. Actualizar balance de la deuda
    await client.query(
      `UPDATE cartera_financiera 
       SET monto_pendiente_usd = $1, estado = $2 
       WHERE id = $3`,
      [nuevoPendiente, nuevoEstado, id_cartera]
    );

    // 3.3. Obtener la tasa de cambio BCV oficial vigente actual
    const bcvRes = await pool.query(
      `SELECT monto_tasa FROM public.tasas_cambio WHERE codigo_divisa = 'VES' ORDER BY fecha_vigencia DESC LIMIT 1`
    );
    const tasaActual = parseFloat(bcvRes.rows[0]?.monto_tasa || 36.00);
    const tasaEmision = parseFloat(deuda.tasa_emision);

    // 3.4. Calcular diferencial cambiario en Bolívares (VES)
    // Formula: (montoUSD * tasaActual) - (montoUSD * tasaEmision)
    const valorEmisionVes = montoAbono * tasaEmision;
    const valorActualVes = montoAbono * tasaActual;
    const diferencialVes = parseFloat((valorActualVes - valorEmisionVes).toFixed(2));

    // 3.5. Determinar el impacto financiero (Ganancia o Pérdida)
    let esGanancia = false;
    if (deuda.tipo_operacion === 'Cobrar') {
      // Si cobramos y el dólar subió, recibimos más VES por los mismos USD -> GANANCIA
      esGanancia = diferencialVes > 0;
    } else {
      // Si pagamos y el dólar subió, pagamos más VES por los mismos USD -> PÉRDIDA
      esGanancia = diferencialVes < 0;
    }

    const absDiferencialVes = Math.abs(diferencialVes);

    // 3.6. Registrar el pago en la cuenta bancaria si aplica
    if (id_cuenta_banco) {
      const tipoTransaccion = deuda.tipo_operacion === 'Cobrar' ? 'Ingreso' : 'Egreso';
      const factorBanco = tipoTransaccion === 'Ingreso' ? 1.0 : -1.0;

      // Actualizar el saldo actual de la cuenta de banco (en USD, base del sistema)
      await client.query(
        `UPDATE bancos_cuentas SET saldo_actual = saldo_actual + $1 WHERE id = $2`,
        [montoAbono * factorBanco, id_cuenta_banco]
      );

      // Registrar movimiento bancario en la cuenta por el monto principal (en USD)
      await client.query(
        `INSERT INTO bancos_movimientos (id_cuenta, descripcion, tipo_movimiento, monto, referencia, conciliado)
         VALUES ($1, $2, $3, $4, $5, TRUE)`,
        [
          id_cuenta_banco,
          `Abono de Cx${deuda.tipo_operacion === 'Cobrar' ? 'C' : 'P'} - Principal USD`,
          tipoTransaccion,
          montoAbono,
          referencia || 'CxC-ONB-PAGO',
        ]
      );

      // 3.7. Si existe diferencial cambiario, registrar automáticamente en bancos_movimientos
      if (absDiferencialVes > 0) {
        const tipoDiferencial = esGanancia ? 'Ingreso' : 'Egreso';
        const descDiferencial = `Ajuste Fluctuación Cambiaria (Cx${deuda.tipo_operacion === 'Cobrar' ? 'C' : 'P'}) - ${esGanancia ? 'Ganancia' : 'Pérdida'} Operativa`;

        // El diferencial se expresa en Bolívares (VES), lo convertimos a la moneda de la cuenta bancaria (USD) para guardarlo en la contabilidad
        const diferencialUsd = parseFloat((absDiferencialVes / tasaActual).toFixed(4));

        await client.query(
          `INSERT INTO bancos_movimientos (id_cuenta, descripcion, tipo_movimiento, monto, referencia, conciliado)
           VALUES ($1, $2, $3, $4, $5, TRUE)`,
          [
            id_cuenta_banco,
            descDiferencial,
            tipoDiferencial,
            diferencialUsd,
            'VAR-CAMB-VES'
          ]
        );

        // Actualizar saldo de banco por el diferencial cambiario
        const factorDiff = tipoDiferencial === 'Ingreso' ? 1.0 : -1.0;
        await client.query(
          `UPDATE bancos_cuentas SET saldo_actual = saldo_actual + $1 WHERE id = $2`,
          [diferencialUsd * factorDiff, id_cuenta_banco]
        );
      }
    }

    await client.query('COMMIT');

    res.json({
      success: true,
      mensaje: 'Abono a cartera procesado de forma exitosa.',
      diferencial_ves: diferencialVes,
      impacto: absDiferencialVes > 0 ? (esGanancia ? 'Ganancia Operativa' : 'Pérdida Operativa') : 'Sin Diferencial',
      monto_pendiente_restante: nuevoPendiente
    });

  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message });
  }
});

export default router;
