import { pool } from '../db.js';
import fs from 'fs';
import path from 'path';

function normalizarIndustria(industria) {
  const ind = String(industria || '').trim();
  if (['Restaurante', 'Bar'].includes(ind)) return ind;
  if (['Ferreteria', 'Supermercado', 'Tienda'].includes(ind)) return ind;
  if (ind === 'Farmacia') return 'Farmacia';
  if (ind === 'Hoteleria') return 'Hoteleria';
  return 'General';
}

function obtenerModulosPorIndustria(industria) {
  const ind = normalizarIndustria(industria);
  if (['Restaurante', 'Bar'].includes(ind)) {
    return ["Restaurante", "General"];
  }
  if (['Ferreteria', 'Supermercado', 'Tienda'].includes(ind)) {
    return ["Tienda", "General"];
  }
  if (ind === 'Farmacia') {
    return ["Farmacia", "Tienda", "General"];
  }
  if (ind === 'Hoteleria') {
    return ["Hoteleria", "Restaurante", "General"];
  }
  return ["General"];
}

function generarClaveTemporal() {
  const semilla = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `GSK-${semilla}`;
}

export async function crearNuevoInquilino(rif, nombre, industria, passwordDueño = null) {
  const rifClean = String(rif || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  const schemaName = 'emp_' + rifClean;
  const rifUsuario = String(rif || '').toUpperCase().trim();
  const industriaNormalizada = normalizarIndustria(industria);
  const modulos = obtenerModulosPorIndustria(industriaNormalizada);
  
  console.log(`[SaaS] Creando entorno para: ${nombre} (${schemaName})...`);

  // Crear la tabla global de suscriptores si no existe
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.suscriptores (
      id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
      rif              VARCHAR(20) UNIQUE NOT NULL,
      nombre_empresa   VARCHAR(255) NOT NULL,
      industria        VARCHAR(50) NOT NULL CHECK (industria IN ('General','Farmacia','Restaurante','Bar','Ferreteria','Supermercado','Servicios','Hoteleria')),
      modulos          JSONB       DEFAULT '["General"]'::jsonb,
      subdominio       VARCHAR(50) UNIQUE,
      activo           BOOLEAN     DEFAULT TRUE,
      creado_el        TIMESTAMP   WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // 1. Registrar en la tabla maestra public.suscriptores
    const modulosJson = JSON.stringify(modulos);
    const subdominio = rifClean; // Default subdominio is cleaner RIF

    await client.query(
      `INSERT INTO public.suscriptores (rif, nombre_empresa, industria, modulos, subdominio) 
       VALUES ($1, $2, $3, $4::jsonb, $5) 
       ON CONFLICT (rif) DO UPDATE 
       SET nombre_empresa = EXCLUDED.nombre_empresa, 
           industria = EXCLUDED.industria, 
           modulos = EXCLUDED.modulos
       RETURNING id`,
      [rifUsuario, nombre, industriaNormalizada, modulosJson, subdominio]
    );

    // 2. Crear el Schema aislado
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${schemaName}`);

    // 3. Ejecutar el esquema SQL dentro del nuevo schema
    const sqlPath = path.join(process.cwd(), '..', 'src', 'db', 'esquema.sql');
    let sql = fs.readFileSync(sqlPath, 'utf8');
    
    // Configurar el path al nuevo esquema
    await client.query(`SET search_path TO ${schemaName}, public`);
    
    // Ejecutar el SQL de creación de tablas
    await client.query(sql);

    // 4. Crear el usuario primario de la empresa con rol "Dueño"
    const claveDueño = passwordDueño || generarClaveTemporal();
    const centroDefecto = 'Global';

    await client.query(
      `INSERT INTO usuarios_internos (usuario, password_hash, nombre_completo, rol, centro_costo)
       VALUES ($1, $2, $3, 'Dueño', $4)
       ON CONFLICT (usuario) DO NOTHING`,
      [rifUsuario, claveDueño, `Dueño ${nombre}`, centroDefecto]
    );

    // 5. Crear el usuario de Auditoría del SENIAT por defecto en el esquema
    await client.query(
      `INSERT INTO usuarios_internos (usuario, password_hash, nombre_completo, rol, centro_costo, activo)
       VALUES ('SENIAT', 'SENIAT', 'Auditor SENIAT', 'SENIAT', 'Global', TRUE)
       ON CONFLICT (usuario) DO NOTHING`
    );

    // 6. Cargar divisas básicas
    await client.query(`
      INSERT INTO divisas (codigo_iso, nombre, simbolo, es_moneda_base) VALUES 
      ('USD', 'Dolar Estadounidense', '$', TRUE),
      ('VES', 'Bolivar Venezolano', 'Bs.', FALSE)
      ON CONFLICT (codigo_iso) DO NOTHING;
    `);

    // 7. Cargar centro de operaciones por defecto
    await client.query(`
      INSERT INTO centros_operacion (nombre, descripcion) VALUES 
      ('Global', 'Centro de operaciones principal')
      ON CONFLICT (nombre) DO NOTHING;
    `);

    await client.query('COMMIT');
    console.log(`✅ [SaaS] Entorno configurado con éxito para ${nombre} (RIF: ${rifUsuario})`);
    
    return {
      success: true,
      schema: schemaName,
      industria: industriaNormalizada,
      modulos,
      credenciales: {
        usuario: rifUsuario,
        clave: claveDueño,
        rol: 'Dueño',
        centro: centroDefecto
      }
    };

  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ [SaaS] Error durante aprovisionamiento de inquilino:', err.message);
    throw err;
  } finally {
    client.release();
  }
}
