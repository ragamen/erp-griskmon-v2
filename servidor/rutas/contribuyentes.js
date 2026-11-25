import { Router } from 'express';

const router = Router();

// ==========================================
// GESTIÓN DE CONTRIBUYENTES (Huéspedes / Clientes)
// ==========================================

// GET /api/contribuyentes/:rif — Buscar un huésped específico (Exacto)
router.get('/:rif', async (peticion, respuesta) => {
  try {
    const { rows: filas } = await peticion.db.query(
      `SELECT * FROM contribuyentes WHERE UPPER(rif) = UPPER($1) LIMIT 1`,
      [peticion.params.rif]
    );
    if (filas.length === 0) return respuesta.json(null);
    respuesta.json(filas[0]);
  } catch (error) {
    respuesta.status(500).json({ error: error.message });
  }
});

// GET /api/contribuyentes — Listar todos con búsqueda parcial
router.get('/', async (peticion, respuesta) => {
  const { busqueda } = peticion.query;
  try {
    let consulta = `SELECT * FROM contribuyentes`;
    let parametros = [];
    
    if (busqueda) {
      consulta += ` WHERE razon_social ILIKE $1 OR rif ILIKE $1`;
      parametros.push(`%${busqueda}%`);
    }
    
    consulta += ` ORDER BY razon_social LIMIT 50`;
    
    const { rows: filas } = await peticion.db.query(consulta, parametros);
    respuesta.json(filas);
  } catch (error) {
    respuesta.status(500).json({ error: error.message });
  }
});

// POST /api/contribuyentes — Registrar o Actualizar Huésped
router.post('/', async (peticion, respuesta) => {
  const { 
    rif, razon_social, direccion_fiscal, 
    email, telefono, nacionalidad, procedencia,
    fecha_nacimiento, genero, es_cliente, es_proveedor
  } = peticion.body;

  if (!rif || !razon_social) {
    return respuesta.status(400).json({ error: 'RIF y Nombre son campos obligatorios.' });
  }

  try {
    const flagCliente = es_cliente !== undefined ? es_cliente : true;
    const flagProveedor = es_proveedor || false;

    const { rows: [cliente] } = await peticion.db.query(
      `INSERT INTO contribuyentes (
        rif, razon_social, direccion_fiscal, 
        email, telefono, nacionalidad, procedencia,
        fecha_nacimiento, genero, es_cliente, es_proveedor
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      ON CONFLICT (rif) DO UPDATE SET 
        razon_social = EXCLUDED.razon_social,
        email = COALESCE(EXCLUDED.email, contribuyentes.email),
        telefono = COALESCE(EXCLUDED.telefono, contribuyentes.telefono),
        nacionalidad = COALESCE(EXCLUDED.nacionalidad, contribuyentes.nacionalidad),
        procedencia = COALESCE(EXCLUDED.procedencia, contribuyentes.procedencia)
      RETURNING *`,
      [
        rif.trim().toUpperCase(), 
        razon_social.trim().toUpperCase(), 
        direccion_fiscal, 
        email, 
        telefono, 
        nacionalidad || 'Venezolana',
        procedencia,
        fecha_nacimiento,
        genero,
        flagCliente,
        flagProveedor
      ]
    );
    respuesta.status(201).json(cliente);
  } catch (error) {
    console.error('[ERROR POST CONTRIBUYENTE]', error.message);
    respuesta.status(500).json({ error: error.message });
  }
});

export default router;
