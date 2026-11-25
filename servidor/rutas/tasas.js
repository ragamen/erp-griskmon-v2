import { Router } from 'express';
import { pool } from '../db.js';

const router = Router();

// Obtener tasa BCV más reciente
router.get('/hoy', async (req, res) => {
  try {
    const resultado = await pool.query(
      `SELECT monto_tasa, fecha_vigencia
       FROM public.tasas_cambio
       WHERE codigo_divisa = 'VES'
       ORDER BY fecha_vigencia DESC
       LIMIT 1`
    );

    if (resultado.rows.length === 0) {
      return res.status(404).json({ error: 'No hay tasa registrada en el sistema.' });
    }

    res.json(resultado.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Registrar/Actualizar tasa manualmente
router.post('/', async (req, res) => {
  const { monto_tasa, fecha_vigencia } = req.body;

  if (!monto_tasa || !fecha_vigencia) {
    return res.status(400).json({ error: 'monto_tasa y fecha_vigencia son requeridos' });
  }

  try {
    // Asegurar que la tabla existe en public
    await pool.query(`
      CREATE TABLE IF NOT EXISTS public.tasas_cambio (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        codigo_divisa    VARCHAR(3) NOT NULL,
        monto_tasa       DECIMAL(18, 6) NOT NULL,
        fecha_vigencia   DATE NOT NULL,
        fecha_registro   TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        usuario_registro VARCHAR(100)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_tasa_divisa_fecha_public ON public.tasas_cambio(codigo_divisa, fecha_vigencia);
    `);

    await pool.query(
      `INSERT INTO public.tasas_cambio (codigo_divisa, monto_tasa, fecha_vigencia, usuario_registro)
       VALUES ('VES', $1, $2, 'ADMIN_MANUAL')
       ON CONFLICT (codigo_divisa, fecha_vigencia) DO UPDATE SET monto_tasa = EXCLUDED.monto_tasa`,
      [parseFloat(monto_tasa), fecha_vigencia]
    );

    res.status(201).json({ success: true, mensaje: 'Tasa oficial registrada correctamente.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
