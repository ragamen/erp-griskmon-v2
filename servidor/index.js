/**
 * index.js — Servidor Core de erp-griskmon-V2
 * ============================================================
 * API REST bimonetaria y multi-tenant.
 * Puerto por defecto: 4000
 * Aislamiento físico de datos por Esquemas de PostgreSQL 15+
 * ============================================================
 */
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { createServer } from 'http';
import { initSocket } from './socket.js';
import cron from 'node-cron';
import { actualizarTasaBCV } from './servicios/bcvScraper.js';
import { pool } from './db.js';

// Importar rutas
import rutasTasas from './rutas/tasas.js';
import rutasSuscriptores from './rutas/suscriptores.js';
import rutasProductos from './rutas/productos.js';
import rutasVentas from './rutas/ventas.js';
import rutasNotasCredito from './rutas/notas_credito.js';
import rutasCartera from './rutas/cartera.js';
import rutasBancos from './rutas/bancos.js';
import rutasTurnos from './rutas/turnos.js';
import rutasHoteleria from './rutas/hoteleria.js';
import rutasBarrack from './rutas/barrack.js';
import rutasUsuarios from './rutas/usuarios.js';
import rutasContribuyentes from './rutas/contribuyentes.js';
import rutasQuiosco from './rutas/quiosco.js';
import rutasAgentePublico from './rutas/agente_publico.js';

dotenv.config();

const app = express();
const httpServer = createServer(app);
const PORT = process.env.PORT || 4000;

// Inicializar WebSockets
initSocket(httpServer);

// ── Tarea Programada: Scraper BCV diario a las 9:00 AM ──
cron.schedule('0 9 * * *', () => {
  actualizarTasaBCV();
}, {
  timezone: "America/Caracas"
});

// Forzar actualización inicial al arrancar el servidor para tener tasa actual
actualizarTasaBCV();

// ── Middlewares Globales ──────────────────────────────────────
app.use(cors({
  origin: '*', // Permitir cualquier origen (para acceso LAN desde celulares)
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'x-tenant-rif', 'x-user-id', 'x-user-rol', 'x-user-centro', 'x-user-nombre']
}));
app.use(express.json({ limit: '10mb' }));

// Log básico de peticiones
app.use((req, _res, next) => {
  const hora = new Date().toLocaleTimeString('es-VE');
  console.log(`[${hora}] ${req.method} ${req.path}`);
  next();
});

// ── Middleware de Ruteo Físico por Tenant (search_path) ──
async function tenantMiddleware(req, res, next) {
  try {
    const tenantRif = req.headers['x-tenant-rif'];
    if (!tenantRif) {
      return res.status(400).json({ error: 'x-tenant-rif header is required for private endpoints.' });
    }

    // Traducir a nombre de esquema
    const schemaName = tenantRif === 'ADMIN' 
      ? 'public' 
      : 'emp_' + tenantRif.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

    // Obtener conexión del pool exclusiva para esta petición
    const client = await pool.connect();

    // Cambiar dinámicamente el search_path en PostgreSQL
    await client.query(`SET search_path TO ${schemaName}, public`);
    
    // Inyectar base de datos y esquema en request
    req.db = client;
    req.schema = schemaName;

    // Extraer datos de identidad del usuario pasados por los headers del sessionStorage
    req.user = {
      id: req.headers['x-user-id'] || null,
      rol: req.headers['x-user-rol'] || null,
      centro: req.headers['x-user-centro'] || null,
      nombre: req.headers['x-user-nombre'] || null,
    };

    // Liberar cliente de forma segura al finalizar el request
    let released = false;
    const release = () => {
      if (!released) {
        client.release();
        released = true;
      }
    };

    res.on('finish', release);
    res.on('close',  release);

    next();
  } catch (error) {
    console.error('❌ Error en tenantMiddleware:', error.message);
    res.status(500).json({ error: 'Error interno de comunicación con la base de datos.' });
  }
}

// ── Rutas Públicas (Globales) ─────────────────────────────────
app.use('/api/tasas', async (req, res, next) => {
  try {
    const client = await pool.connect();
    await client.query(`SET search_path TO public`);
    req.db = client;
    
    let released = false;
    const release = () => {
      if (!released) {
        client.release();
        released = true;
      }
    };
    res.on('finish', release);
    res.on('close', release);
    next();
  } catch (err) { res.status(500).json({ error: err.message }); }
}, rutasTasas);

// Rutas de administración y onboarding de inquilinos
app.use('/api/admin/suscriptores', rutasSuscriptores);
app.use('/api/public/agente', rutasAgentePublico);

app.post('/api/admin/login', async (req, res) => {
  const { password } = req.body;
  if (password === (process.env.ADMIN_PASSWORD || 'Griskmon2024!')) {
    return res.json({ autenticado: true });
  }
  res.status(401).json({ error: 'Contraseña incorrecta' });
});


// ── Rutas Privadas (Específicas de cada Empresa Tenant) ─────
app.use('/api/productos', tenantMiddleware, rutasProductos);
app.use('/api/ventas', tenantMiddleware, rutasVentas);
app.use('/api/notas-credito', tenantMiddleware, rutasNotasCredito);
app.use('/api/cartera-financiera', tenantMiddleware, rutasCartera);
app.use('/api/bancos', tenantMiddleware, rutasBancos);
app.use('/api/turnos', tenantMiddleware, rutasTurnos);
app.use('/api/hoteleria', tenantMiddleware, rutasHoteleria);
app.use('/api/barrack', tenantMiddleware, rutasBarrack);
app.use('/api/usuarios', tenantMiddleware, rutasUsuarios);
app.use('/api/contribuyentes', tenantMiddleware, rutasContribuyentes);
app.use('/api/quiosco', tenantMiddleware, rutasQuiosco);



// ── Endpoint Auditoria Fiscal Especial (Visor SENIAT) ────────
app.get('/api/auditoria-fiscal', tenantMiddleware, async (req, res) => {
  try {
    const resultado = await req.db.query(
      `SELECT id, tabla_afectada, id_registro_afectado, accion, valor_anterior, valor_nuevo, usuario_id, hash_integridad, fecha_accion
       FROM auditoria_fiscal ORDER BY fecha_accion DESC LIMIT 200`
    );
    res.json(resultado.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Endpoint Estado del Servidor ─────────────────────────────
app.get('/api/estado', (_req, res) => {
  res.json({
    estado: 'Operativo',
    sistema: 'Griskmon V2 — Facturador Universal SaaS',
    version: '2.0.0',
    timestamp: new Date().toISOString(),
  });
});

// ── Iniciar el Servidor API ──────────────────────────────────
httpServer.listen(PORT, () => {
  console.log('');
  console.log('════════════════════════════════════════════════');
  console.log('  🇻🇪 erp-griskmon-V2 — Servidor API SaaS');
  console.log(`  Url local: http://localhost:${PORT}`);
  console.log('  Base de Datos: erp_griskmon_v2');
  console.log('════════════════════════════════════════════════');
  console.log('');
});
