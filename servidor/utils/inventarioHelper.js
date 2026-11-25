/**
 * utils/inventarioHelper.js
 * Lógica universal de descuento de inventario FIFO para erp-griskmon-V2.
 * Descuenta de los lotes del producto y del stock_actual central.
 */

export async function descontarInventarioFIFO(db, id_producto, cantidad) {
  const cantNum = parseFloat(cantidad);
  if (isNaN(cantNum) || cantNum <= 0) return;

  // 1. Deducir de los lotes activos (FIFO / FEFO: ordenar por vencimiento ascendente, luego ingreso)
  let restante = cantNum;
  const lotesRes = await db.query(
    `SELECT id, cantidad_actual FROM lotes_inventario 
     WHERE id_producto = $1 AND cantidad_actual > 0 
     ORDER BY fecha_vencimiento ASC NULLS LAST, fecha_recepcion ASC`,
    [id_producto]
  );

  for (const lote of lotesRes.rows) {
    if (restante <= 0) break;
    const disponible = parseFloat(lote.cantidad_actual);
    const aSacar = Math.min(disponible, restante);

    await db.query(
      `UPDATE lotes_inventario 
       SET cantidad_actual = cantidad_actual - $1 
       WHERE id = $2`,
      [aSacar, lote.id]
    );

    restante -= aSacar;
  }

  // 2. Descontar del stock_actual del producto principal
  await db.query(
    `UPDATE productos 
     SET stock_actual = stock_actual - $1,
         actualizado_el = CURRENT_TIMESTAMP
     WHERE id = $2`,
    [cantNum, id_producto]
  );
}
