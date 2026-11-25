import { Router } from 'express';
import crypto from 'crypto';

const router = Router();

// Helper de cifrado para bitácora fiscal SENIAT
function generarHashAuditoriaLocal(payload, hashPrevio = '') {
  return crypto.createHash('sha256').update(`${JSON.stringify(payload)}|${hashPrevio}`).digest('hex');
}

// 1. Listar productos activos del tenant
router.get('/', async (req, res) => {
  try {
    const resultado = await req.db.query(
      `SELECT p.*, 
              (SELECT nombre FROM centros_operacion co WHERE co.id = p.id_centro_operacion) as nombre_centro
       FROM productos p 
       WHERE p.activo = TRUE 
       ORDER BY p.nombre_producto`
    );
    res.json(resultado.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. Buscar por código de barras — POS
router.get('/barcode/:codigo', async (req, res) => {
  try {
    const resultado = await req.db.query(
      `SELECT * FROM productos WHERE codigo_barras = $1 AND activo = TRUE`,
      [req.params.codigo]
    );

    if (resultado.rows.length === 0) {
      return res.status(404).json({ error: 'Producto no encontrado' });
    }
    res.json(resultado.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. Buscar productos por coincidencia de texto
router.get('/buscar/:texto', async (req, res) => {
  try {
    const resultado = await req.db.query(
      `SELECT * FROM productos 
       WHERE (nombre_producto ILIKE $1 OR codigo_barras ILIKE $1 OR categoria ILIKE $1) 
       AND activo = TRUE LIMIT 30`,
      [`%${req.params.texto}%`]
    );
    res.json(resultado.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Crear producto
router.post('/', async (req, res) => {
  const { 
    codigo_barras, nombre_producto, descripcion_tecnica, 
    unidad_medida, costo_base_usd, precio_venta_usd, 
    alicuota_iva, porcentaje_iva, stock_actual, stock_minimo,
    es_servicio, es_preparado, atributos_rubro, categoria, id_centro_operacion
  } = req.body;

  if (!nombre_producto || precio_venta_usd === undefined) {
    return res.status(400).json({ error: 'nombre_producto y precio_venta_usd son obligatorios' });
  }

  try {
    // Si id_centro_operacion no está provisto, buscaremos el primero disponible
    let centroId = id_centro_operacion || null;
    if (!centroId) {
      const centroRes = await req.db.query(`SELECT id FROM centros_operacion LIMIT 1`);
      centroId = centroRes.rows[0]?.id || null;
    }

    const resultado = await req.db.query(
      `INSERT INTO productos (
        id_centro_operacion, codigo_barras, nombre_producto, descripcion_tecnica, 
        categoria, unidad_medida, costo_base_usd, precio_venta_usd, 
        alicuota_iva, porcentaje_iva, stock_actual, stock_minimo, 
        es_servicio, es_preparado, atributos_rubro
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb)
      RETURNING *`,
      [
        centroId,
        codigo_barras || null,
        nombre_producto,
        descripcion_tecnica || '',
        categoria || 'General',
        unidad_medida || 'UNIDAD',
        costo_base_usd || 0.0000,
        precio_venta_usd,
        alicuota_iva || 'GENERAL',
        porcentaje_iva || 16.00,
        stock_actual || 0.00,
        stock_minimo || 0,
        !!es_servicio,
        !!es_preparado,
        JSON.stringify(atributos_rubro || {})
      ]
    );

    res.status(201).json(resultado.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 5. Actualizar producto completo
router.put('/:id', async (req, res) => {
  const { 
    codigo_barras, nombre_producto, descripcion_tecnica, 
    unidad_medida, costo_base_usd, precio_venta_usd, 
    alicuota_iva, porcentaje_iva, stock_actual, stock_minimo,
    es_servicio, es_preparado, atributos_rubro, categoria, id_centro_operacion,
    usuario_id = 'GERENTE'
  } = req.body;

  const client = req.db;

  try {
    await client.query('BEGIN');

    // Registrar auditoría antes del update
    const anteriorRes = await client.query(`SELECT * FROM productos WHERE id = $1`, [req.params.id]);
    if (anteriorRes.rows.length === 0) {
      throw new Error('Producto no encontrado');
    }
    const anterior = anteriorRes.rows[0];

    const resultado = await client.query(
      `UPDATE productos SET
        codigo_barras = COALESCE($1, codigo_barras),
        nombre_producto = COALESCE($2, nombre_producto),
        descripcion_tecnica = COALESCE($3, descripcion_tecnica),
        unidad_medida = COALESCE($4, unidad_medida),
        costo_base_usd = COALESCE($5, costo_base_usd),
        precio_venta_usd = COALESCE($6, precio_venta_usd),
        alicuota_iva = COALESCE($7, alicuota_iva),
        porcentaje_iva = COALESCE($8, porcentaje_iva),
        stock_actual = COALESCE($9, stock_actual),
        stock_minimo = COALESCE($10, stock_minimo),
        es_servicio = COALESCE($11, es_servicio),
        es_preparado = COALESCE($12, es_preparado),
        atributos_rubro = COALESCE($13::jsonb, atributos_rubro),
        categoria = COALESCE($14, categoria),
        id_centro_operacion = COALESCE($15, id_centro_operacion),
        actualizado_el = CURRENT_TIMESTAMP
       WHERE id = $16
       RETURNING *`,
      [
        codigo_barras, nombre_producto, descripcion_tecnica, 
        unidad_medida, costo_base_usd, precio_venta_usd, 
        alicuota_iva, porcentaje_iva, stock_actual, stock_minimo,
        es_servicio, es_preparado, atributos_rubro ? JSON.stringify(atributos_rubro) : null,
        categoria, id_centro_operacion, req.params.id
      ]
    );

    const nuevo = resultado.rows[0];

    // Obtener hash previo para encadenamiento (Blockchain-like)
    const lastAuditRes = await client.query(`SELECT hash_integridad FROM auditoria_fiscal ORDER BY id DESC LIMIT 1`);
    const hashPrevio = lastAuditRes.rows.length > 0 ? (lastAuditRes.rows[0].hash_integridad || '0000000000000000000000000000000000000000000000000000000000000000') : '0000000000000000000000000000000000000000000000000000000000000000';
    
    const payloadAudit = { id_producto: req.params.id, precio_anterior: anterior.precio_venta_usd, precio_nuevo: nuevo.precio_venta_usd, tipo: 'UPDATE_PRECIO' };
    const hashActual = generarHashAuditoriaLocal(payloadAudit, hashPrevio);

    // Grabar en auditoria_fiscal
    await client.query(`
      INSERT INTO auditoria_fiscal (
        tabla_afectada, id_registro_afectado, accion, valor_anterior, valor_nuevo, usuario_id, hash_integridad
      ) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7)
    `, ['productos', req.params.id, 'UPDATE', JSON.stringify(anterior), JSON.stringify(nuevo), usuario_id, hashActual]);

    await client.query('COMMIT');
    res.json(nuevo);
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  }
});

// 6. Desactivar producto (Soft Delete)
router.patch('/:id/desactivar', async (req, res) => {
  try {
    await req.db.query(
      `UPDATE productos SET activo = FALSE, actualizado_el = CURRENT_TIMESTAMP WHERE id = $1`,
      [req.params.id]
    );
    res.json({ success: true, mensaje: 'Producto desactivado exitosamente.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── GESTIÓN DE LOTES E INVENTARIO FIFO ───

// 7. Listar todos los lotes de inventario (Libro de Compras)
router.get('/lotes', async (req, res) => {
  try {
    // Migración rápida condicional
    await req.db.query(`
      ALTER TABLE lotes_inventario ADD COLUMN IF NOT EXISTS id_proveedor UUID REFERENCES contribuyentes(id);
      ALTER TABLE lotes_inventario ADD COLUMN IF NOT EXISTS numero_factura_compra VARCHAR(100);
      ALTER TABLE lotes_inventario ADD COLUMN IF NOT EXISTS comprobante_retencion VARCHAR(100);
    `).catch(err => console.log('Migration for lotes_inventario ignored:', err.message));

    const resultado = await req.db.query(
      `SELECT l.*, p.nombre_producto, p.codigo_barras, p.categoria, p.unidad_medida,
              (SELECT c.razon_social FROM contribuyentes c WHERE c.id = l.id_proveedor) as razon_social_proveedor,
              (SELECT c.rif FROM contribuyentes c WHERE c.id = l.id_proveedor) as rif_proveedor
       FROM lotes_inventario l
       JOIN productos p ON p.id = l.id_producto
       ORDER BY l.fecha_recepcion DESC, l.fecha_vencimiento ASC NULLS LAST, p.nombre_producto`
    );
    res.json(resultado.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8. Crear un nuevo lote (Con validación condicional para Farmacia)
router.post('/lotes', async (req, res) => {
  const { id_producto, numero_lote, cantidad_inicial, fecha_vencimiento, costo_compra_usd, id_proveedor, numero_factura_compra, comprobante_retencion } = req.body;

  if (!id_producto || cantidad_inicial === undefined) {
    return res.status(400).json({ error: 'id_producto y cantidad_inicial son obligatorios' });
  }

  const client = req.db;

  try {
    // Asegurar que las columnas existen antes de insertar
    await client.query(`
      ALTER TABLE lotes_inventario ADD COLUMN IF NOT EXISTS id_proveedor UUID REFERENCES contribuyentes(id);
      ALTER TABLE lotes_inventario ADD COLUMN IF NOT EXISTS numero_factura_compra VARCHAR(100);
      ALTER TABLE lotes_inventario ADD COLUMN IF NOT EXISTS comprobante_retencion VARCHAR(100);
    `).catch(err => {});

    // 8.1. Obtener la industria/módulos del inquilino consultando public.suscriptores
    const schemaParts = req.schema.split('_');
    const rifTent = schemaParts[1] ? schemaParts[1].toUpperCase() : '';

    const subscriberRes = await client.query(
      `SELECT modulos FROM public.suscriptores WHERE RIF = $1`,
      [rifTent]
    );

    const modulos = subscriberRes.rows[0]?.modulos || [];
    const esFarmacia = modulos.includes('Farmacia');

    // 8.2. Si es Farmacia, validar obligatoriedad de lote y fecha_vencimiento
    if (esFarmacia) {
      if (!numero_lote || !fecha_vencimiento) {
        return res.status(400).json({ 
          error: 'Para empresas del rubro Farmacia es obligatorio suministrar el Número de Lote y la Fecha de Vencimiento.' 
        });
      }
    }

    const finalLoteNum = numero_lote || 'LOTE-GENERICO';

    await client.query('BEGIN');

    // Crear el lote
    const resultLote = await client.query(
      `INSERT INTO lotes_inventario (
        id_producto, numero_lote, cantidad_inicial, cantidad_actual, fecha_vencimiento, costo_compra_usd,
        id_proveedor, numero_factura_compra, comprobante_retencion
      ) VALUES ($1, $2, $3, $3, $4, $5, $6, $7, $8)
      RETURNING *`,
      [id_producto, finalLoteNum, cantidad_inicial, fecha_vencimiento || null, costo_compra_usd || null, id_proveedor || null, numero_factura_compra || null, comprobante_retencion || null]
    );

    // Incrementar el stock_actual del producto principal
    await client.query(
      `UPDATE productos SET 
        stock_actual = stock_actual + $1,
        actualizado_el = CURRENT_TIMESTAMP
       WHERE id = $2`,
      [cantidad_inicial, id_producto]
    );

    await client.query('COMMIT');
    res.status(201).json(resultLote.rows[0]);

  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  }
});

// 9. Productos con stock bajo mínimo
router.get('/reabastecimiento', async (req, res) => {
  try {
    const resultado = await req.db.query(
      `SELECT p.*, (SELECT nombre FROM centros_operacion co WHERE co.id = p.id_centro_operacion) as nombre_centro
       FROM productos p 
       WHERE p.activo = TRUE AND p.stock_actual <= p.stock_minimo
       ORDER BY p.nombre_producto`
    );
    res.json(resultado.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
