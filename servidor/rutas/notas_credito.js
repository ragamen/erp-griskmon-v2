import { Router } from 'express';

const router = Router();

// 1. Obtener todas las facturas disponibles para notas correctivas
router.get('/facturas', async (req, res) => {
  try {
    const { rows } = await req.db.query(`
      SELECT 
        v.id, v.total_final_usd, v.total_final_ves, v.creado_el,
        d.id as documento_fiscal_id, d.numero_factura, d.numero_control, d.tipo_documento, d.estatus,
        c.razon_social, c.rif
      FROM ventas v
      JOIN documentos_fiscales d ON v.id = d.id_venta
      LEFT JOIN contribuyentes c ON v.id_cliente = c.id
      WHERE d.tipo_documento = 'Factura' AND d.estatus = 'Emitido'
      ORDER BY v.creado_el DESC
      LIMIT 100
    `);
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 2. Obtener lista de notas de crédito y débito generadas
router.get('/', async (req, res) => {
  try {
    const { rows } = await req.db.query(`
      SELECT 
        df.id, df.tipo_documento, df.numero_factura, df.numero_control, df.fecha_emision, df.motivo, df.estatus,
        v.total_final_usd, v.total_final_ves, v.tasa_bcv_aplicada,
        (SELECT df_orig.numero_factura FROM documentos_fiscales df_orig WHERE df_orig.id = df.id_documento_origen) as factura_afectada
      FROM documentos_fiscales df
      JOIN ventas v ON df.id_venta = v.id
      WHERE df.tipo_documento IN ('Nota de Credito', 'Nota de Debito')
      ORDER BY df.fecha_emision DESC
    `);
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 3. Crear una Nota de Crédito (Reversión e incremento de inventario)
router.post('/credito', async (req, res) => {
  const { id_documento_origen, motivo, lista_items_devueltos } = req.body;

  if (!id_documento_origen || !motivo) {
    return res.status(400).json({ error: 'id_documento_origen y motivo son obligatorios.' });
  }

  const client = req.db;

  try {
    await client.query('BEGIN');

    // 3.1. Verificar la existencia en documentos_fiscales y que sea una Factura emitida
    const docRes = await client.query(
      `SELECT df.*, v.subtotal_usd, v.monto_exento_usd, v.base_imponible_usd, v.monto_iva_usd, v.monto_igtf_usd, v.total_final_usd, v.total_final_ves, v.tasa_bcv_aplicada, v.metodo_pago, v.id_cliente
       FROM documentos_fiscales df
       JOIN ventas v ON v.id = df.id_venta
       WHERE df.id = $1 AND df.tipo_documento = 'Factura' AND df.estatus = 'Emitido'
       FOR UPDATE`,
      [id_documento_origen]
    );

    if (docRes.rows.length === 0) {
      throw new Error('La factura de origen no existe, ya fue anulada o no está disponible.');
    }

    const factura = docRes.rows[0];

    // 3.2. Calcular montos para la Nota de Crédito
    // Por defecto, si no se provee lista_items_devueltos, anulamos la factura por completo (100% de devolución)
    let subtotalReversar = parseFloat(factura.subtotal_usd);
    let exentoReversar = parseFloat(factura.monto_exento_usd);
    let baseReversar = parseFloat(factura.base_imponible_usd);
    let ivaReversar = parseFloat(factura.monto_iva_usd);
    let igtfReversar = parseFloat(factura.monto_igtf_usd);
    let totalReversar = parseFloat(factura.total_final_usd);
    let totalVesReversar = parseFloat(factura.total_final_ves);

    // Si se proveen ítems parciales, calculamos proporcionalmente
    if (Array.isArray(lista_items_devueltos) && lista_items_devueltos.length > 0) {
      subtotalReversar = 0;
      exentoReversar = 0;
      baseReversar = 0;
      ivaReversar = 0;

      for (const itemDev of lista_items_devueltos) {
        const { id_producto, cantidad } = itemDev;
        const cantDev = parseInt(cantidad || 1);

        // Buscar el detalle original de la venta
        const detRes = await client.query(
          `SELECT dv.*, p.alicuota_iva, p.porcentaje_iva 
           FROM detalles_ventas dv
           JOIN productos p ON p.id = dv.id_producto
           WHERE dv.id_venta = $1 AND dv.id_producto = $2`,
          [factura.id_venta, id_producto]
        );

        if (detRes.rows.length > 0) {
          const det = detRes.rows[0];
          const precioUnit = parseFloat(det.precio_unitario_usd);
          const itemSubtotal = precioUnit * cantDev;
          const esExento = det.alicuota_iva === 'EXENTO';
          const porcIva = parseFloat(det.porcentaje_iva || 16.00);
          const itemIva = esExento ? 0.00 : itemSubtotal * (porcIva / 100);

          subtotalReversar += itemSubtotal;
          if (esExento) {
            exentoReversar += itemSubtotal;
          } else {
            baseReversar += itemSubtotal;
          }
          ivaReversar += itemIva;

          // Restaurar stock del producto principal
          await client.query(
            `UPDATE productos SET stock_actual = stock_actual + $1, actualizado_el = CURRENT_TIMESTAMP WHERE id = $2`,
            [cantDev, id_producto]
          );

          // Si el detalle tenía lote, restauramos el stock del lote
          if (det.id_lote) {
            await client.query(
              `UPDATE lotes_inventario SET cantidad_actual = cantidad_actual + $1 WHERE id = $2`,
              [cantDev, det.id_lote]
            );
          }
        }
      }

      if (factura.metodo_pago === 'Divisas') {
        igtfReversar = parseFloat(((subtotalReversar + ivaReversar) * 0.03).toFixed(2));
      } else {
        igtfReversar = 0;
      }
      totalReversar = parseFloat((subtotalReversar + ivaReversar + igtfReversar).toFixed(2));
      totalVesReversar = parseFloat((totalReversar * parseFloat(factura.tasa_bcv_aplicada)).toFixed(2));
    } else {
      // Devolución completa de stock
      const detRes = await client.query(
        `SELECT id_producto, id_lote, cantidad FROM detalles_ventas WHERE id_venta = $1`,
        [factura.id_venta]
      );
      for (const det of detRes.rows) {
        await client.query(
          `UPDATE productos SET stock_actual = stock_actual + $1, actualizado_el = CURRENT_TIMESTAMP WHERE id = $2`,
          [det.cantidad, det.id_producto]
        );
        if (det.id_lote) {
          await client.query(
            `UPDATE lotes_inventario SET cantidad_actual = cantidad_actual + $1 WHERE id = $2`,
            [det.cantidad, det.id_lote]
          );
        }
      }
    }

    // 3.3. Insertar venta reversa con valores negativos en la tabla ventas (para contabilidad)
    const usuarioId = req.user?.id || null;
    const ventaRevRes = await client.query(
      `INSERT INTO ventas (
        id_cliente, subtotal_usd, monto_exento_usd, base_imponible_usd,
        monto_iva_usd, monto_igtf_usd, total_final_usd, tasa_bcv_aplicada,
        total_final_ves, metodo_pago, estado_pago, id_usuario
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'Reversado', $11)
      RETURNING id`,
      [
        factura.id_cliente,
        -Math.abs(subtotalReversar),
        -Math.abs(exentoReversar),
        -Math.abs(baseReversar),
        -Math.abs(ivaReversar),
        -Math.abs(igtfReversar),
        -Math.abs(totalReversar),
        factura.tasa_bcv_aplicada,
        -Math.abs(totalVesReversar),
        factura.metodo_pago,
        usuarioId
      ]
    );

    const ventaNCId = ventaRevRes.rows[0].id;

    // 3.4. Generar correlativos inalterables
    const corrRes = await client.query(`SELECT nextval('seq_numero_control') AS nro`);
    const nroCorr = String(corrRes.rows[0].nro).padStart(8, '0');
    const fecha = new Date();
    const fechaStr = `${fecha.getFullYear()}${String(fecha.getMonth()+1).padStart(2,'0')}${String(fecha.getDate()).padStart(2,'0')}`;
    const numeroNC = `NC-${fechaStr}-${nroCorr}`;
    const numeroControlNC = `CTRL-${nroCorr}`;

    // 3.5. Registrar el documento fiscal de tipo Nota de Credito
    await client.query(
      `INSERT INTO documentos_fiscales (
        id_venta, tipo_documento, id_documento_origen, numero_factura, numero_control, motivo, estatus
      ) VALUES ($1, 'Nota de Credito', $2, $3, $4, $5, 'Emitido')`,
      [ventaNCId, id_documento_origen, numeroNC, numeroControlNC, motivo]
    );

    // 3.6. Si la devolución es completa, actualizamos el estatus de la factura de origen
    if (!lista_items_devueltos || lista_items_devueltos.length === 0) {
      await client.query(
        `UPDATE documentos_fiscales SET estatus = 'Reversado' WHERE id = $1`,
        [id_documento_origen]
      );
    }

    await client.query('COMMIT');

    res.json({
      success: true,
      mensaje: 'Nota de Crédito emitida con éxito, stock de productos restaurado.',
      nota_credito_id: ventaNCId,
      numero_nota_credito: numeroNC,
      numero_control: numeroControlNC,
      total_reversado_usd: totalReversar,
      total_reversado_ves: totalVesReversar
    });

  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  }
});

// 4. Crear una Nota de Débito (Ajuste al alza)
router.post('/debito', async (req, res) => {
  const { id_documento_origen, motivo, monto_extra_usd } = req.body;

  if (!id_documento_origen || !motivo || isNaN(monto_extra_usd) || monto_extra_usd <= 0) {
    return res.status(400).json({ error: 'id_documento_origen, motivo y monto_extra_usd son obligatorios.' });
  }

  const client = req.db;

  try {
    await client.query('BEGIN');

    // 4.1. Verificar la factura original
    const docRes = await client.query(
      `SELECT df.*, v.metodo_pago, v.tasa_bcv_aplicada, v.id_cliente
       FROM documentos_fiscales df
       JOIN ventas v ON v.id = df.id_venta
       WHERE df.id = $1 AND df.tipo_documento = 'Factura' AND df.estatus = 'Emitido'
       FOR UPDATE`,
      [id_documento_origen]
    );

    if (docRes.rows.length === 0) {
      throw new Error('La factura de origen no existe o ya fue anulada.');
    }

    const factura = docRes.rows[0];

    // 4.2. Calcular montos
    const extraUsd = parseFloat(monto_extra_usd);
    const tasa = parseFloat(factura.tasa_bcv_aplicada);
    const ivaUsd = parseFloat((extraUsd * 0.16).toFixed(2)); // general IVA 16%

    let igtfUsd = 0;
    if (factura.metodo_pago === 'Divisas') {
      igtfUsd = parseFloat(((extraUsd + ivaUsd) * 0.03).toFixed(2));
    }

    const totalUsd = parseFloat((extraUsd + ivaUsd + igtfUsd).toFixed(2));
    const totalVes = parseFloat((totalUsd * tasa).toFixed(2));

    // 4.3. Insertar venta correctiva
    const usuarioId = req.user?.id || null;
    const ventaNDRes = await client.query(
      `INSERT INTO ventas (
        id_cliente, subtotal_usd, monto_exento_usd, base_imponible_usd,
        monto_iva_usd, monto_igtf_usd, total_final_usd, tasa_bcv_aplicada,
        total_final_ves, metodo_pago, estado_pago, id_usuario
      ) VALUES ($1, $2, 0.00, $2, $3, $4, $5, $6, $7, $8, 'Pagado', $9)
      RETURNING id`,
      [factura.id_cliente, extraUsd, ivaUsd, igtfUsd, totalUsd, tasa, totalVes, factura.metodo_pago, usuarioId]
    );
    const ventaNDId = ventaNDRes.rows[0].id;

    // 4.4. Generar correlativos correlativos
    const corrRes = await client.query(`SELECT nextval('seq_numero_control') AS nro`);
    const nroCorr = String(corrRes.rows[0].nro).padStart(8, '0');
    const fecha = new Date();
    const fechaStr = `${fecha.getFullYear()}${String(fecha.getMonth()+1).padStart(2,'0')}${String(fecha.getDate()).padStart(2,'0')}`;
    const numeroND = `ND-${fechaStr}-${nroCorr}`;
    const numeroControlND = `CTRL-${nroCorr}`;

    // 4.5. Registrar documento de tipo Nota de Debito
    await client.query(
      `INSERT INTO documentos_fiscales (
        id_venta, tipo_documento, id_documento_origen, numero_factura, numero_control, motivo, estatus
      ) VALUES ($1, 'Nota de Debito', $2, $3, $4, $5, 'Emitido')`,
      [ventaNDId, id_documento_origen, numeroND, numeroControlND, motivo]
    );

    await client.query('COMMIT');

    res.json({
      success: true,
      mensaje: 'Nota de Débito emitida con éxito.',
      nota_debito_id: ventaNDId,
      numero_nota_debito: numeroND,
      numero_control: numeroControlND,
      total_extra_usd: totalUsd,
      total_extra_ves: totalVes
    });

  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  }
});

export default router;
