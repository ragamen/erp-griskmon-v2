import { pool } from '../db.js';
import fs from 'fs';
import path from 'path';

const INDUSTRIAS_VALIDAS = [
  'General',
  'Tienda',
  'Farmacia',
  'Restaurante',
  'Bar',
  'Ferreteria',
  'Panaderia',
  'Supermercado',
  'Servicios',
  'Hoteleria',
];

function normalizarIndustria(industria) {
  const ind = String(industria || '').trim();
  const encontrada = INDUSTRIAS_VALIDAS.find(v => v.toLowerCase() === ind.toLowerCase());
  return encontrada || 'General';
}

function obtenerModulosPorIndustria(industria) {
  const ind = normalizarIndustria(industria);
  switch (ind) {
    case 'Restaurante':
    case 'Bar':
      return ['Restaurante', 'General'];
    case 'Hoteleria':
      return ['Hoteleria', 'General'];
    case 'Farmacia':
      return ['Farmacia', 'Tienda', 'General'];
    case 'Ferreteria':
      return ['Ferreteria', 'Tienda', 'General'];
    case 'Panaderia':
      return ['Panaderia', 'Tienda', 'General'];
    case 'Tienda':
    case 'Supermercado':
      return ['Tienda', 'General'];
    default:
      return ['General'];
  }
}

export async function asegurarRestriccionIndustriaSuscriptores() {
  await pool.query(`
    DO $$
    DECLARE
      r RECORD;
    BEGIN
      FOR r IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.suscriptores'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%industria%'
      LOOP
        EXECUTE format('ALTER TABLE public.suscriptores DROP CONSTRAINT IF EXISTS %I', r.conname);
      END LOOP;
      ALTER TABLE public.suscriptores
        ADD CONSTRAINT suscriptores_industria_check
        CHECK (industria IN ('General','Tienda','Farmacia','Restaurante','Bar','Ferreteria','Panaderia','Supermercado','Servicios','Hoteleria'));
    END $$;
  `).catch(() => {});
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
  
  console.log(`[SaaS] Creando entorno para: ${nombre} (${schemaName}) · Categoría: ${industriaNormalizada}...`);

  // Crear la tabla global de suscriptores si no existe
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.suscriptores (
      id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
      rif              VARCHAR(20) UNIQUE NOT NULL,
      nombre_empresa   VARCHAR(255) NOT NULL,
      industria        VARCHAR(50) NOT NULL CHECK (industria IN ('General','Tienda','Farmacia','Restaurante','Bar','Ferreteria','Panaderia','Supermercado','Servicios','Hoteleria')),
      modulos          JSONB       DEFAULT '["General"]'::jsonb,
      subdominio       VARCHAR(50) UNIQUE,
      activo           BOOLEAN     DEFAULT TRUE,
      creado_el        TIMESTAMP   WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `);
  await asegurarRestriccionIndustriaSuscriptores();

  // Asegurar que uuid-ossp viva en el esquema public para todos los tenants
  await pool.query(`
    DO $$
    BEGIN
      CREATE EXTENSION IF NOT EXISTS "uuid-ossp" SCHEMA public;
      IF EXISTS (
        SELECT 1 FROM pg_extension e
        JOIN pg_namespace n ON n.oid = e.extnamespace
        WHERE e.extname = 'uuid-ossp' AND n.nspname <> 'public'
      ) THEN
        ALTER EXTENSION "uuid-ossp" SET SCHEMA public;
      END IF;
    END $$;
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

    // 8. Semilla de plantilla exclusiva por categoría de negocio
    if (['Restaurante', 'Bar'].includes(industriaNormalizada)) {
      const cntMesas = await client.query(`SELECT COUNT(*)::int AS total FROM puestos`);
      if (cntMesas.rows[0].total === 0) {
        for (let i = 1; i <= 4; i++) {
          await client.query(
            `INSERT INTO puestos (numero, tipo, zona, capacidad, estado)
             VALUES ($1, 'Mesa', 'Salón Principal', 4, 'Libre')`,
            [String(i)]
          );
        }
      }
    }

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
