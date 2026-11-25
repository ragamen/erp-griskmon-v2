import { pool } from './db.js';

async function check() {
  try {
    const res = await pool.query(`
      INSERT INTO emp_v080557848.lotes_inventario (
        id_producto, numero_lote, cantidad_inicial, cantidad_actual, fecha_vencimiento, costo_compra_usd,
        id_proveedor, numero_factura_compra, comprobante_retencion
      ) VALUES (
        (SELECT id FROM emp_v080557848.productos LIMIT 1), 'TEST', 1, 1, null, 10,
        (SELECT id FROM emp_v080557848.contribuyentes LIMIT 1), null, null
      ) RETURNING *;
    `);
    console.log("Success:", res.rows[0].id);
  } catch(e) {
    console.error("Error:", e.message);
  } finally {
    pool.end();
  }
}
check();
