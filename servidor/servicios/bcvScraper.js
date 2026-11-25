import axios from 'axios';
import * as cheerio from 'cheerio';
import { pool } from '../db.js';
import https from 'https';

export async function actualizarTasaBCV() {
  console.log('[BCV] Iniciando actualización de tasa oficial...');
  
  try {
    const agent = new https.Agent({  
      rejectUnauthorized: false
    });

    const response = await axios.get('https://www.bcv.org.ve/', {
      httpsAgent: agent,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      },
      timeout: 10000
    });

    const $ = cheerio.load(response.data);
    
    // El BCV usa estos IDs específicos para cada moneda
    const tasaRaw = $('#dolar strong').text().trim().replace(',', '.');
    const tasa = parseFloat(tasaRaw);

    if (isNaN(tasa) || tasa <= 0) {
      throw new Error('No se pudo parsear la tasa del BCV');
    }

    console.log(`[BCV] Tasa detectada: ${tasa} VES/USD`);

    // Asegurarnos de que existe la tabla de tasas en public antes de insertar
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

    // Guardar en la base de datos
    await pool.query(
      `INSERT INTO public.tasas_cambio (codigo_divisa, monto_tasa, fecha_vigencia)
       VALUES ('VES', $1, CURRENT_DATE)
       ON CONFLICT (codigo_divisa, fecha_vigencia) DO UPDATE SET monto_tasa = EXCLUDED.monto_tasa`,
      [tasa]
    );

    console.log('✅ [BCV] Base de datos actualizada exitosamente.');
    return tasa;

  } catch (err) {
    console.error('❌ [BCV] Error al obtener tasa oficial:', err.message);
    
    try {
      const tableExists = await pool.query(`
        SELECT EXISTS (
          SELECT FROM information_schema.tables 
          WHERE table_schema = 'public' 
          AND table_name = 'tasas_cambio'
        );
      `);
      if (tableExists.rows[0]?.exists) {
        const ultima = await pool.query('SELECT monto_tasa FROM public.tasas_cambio WHERE codigo_divisa = \'VES\' ORDER BY fecha_vigencia DESC LIMIT 1');
        return ultima.rows[0]?.monto_tasa || null;
      }
      return null;
    } catch (dbErr) {
      console.error('❌ [BCV] La base de datos no está disponible. Fallback imposible:', dbErr.message);
      return null;
    }
  }
}
