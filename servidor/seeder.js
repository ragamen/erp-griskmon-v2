import pg from 'pg';
import dotenv from 'dotenv';
import crypto from 'crypto';

dotenv.config();

const { Pool } = pg;

const pool = new Pool({
  user:     process.env.DB_USER,
  host:     process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: String(process.env.DB_PASS || ""), 
  port:     parseInt(process.env.DB_PORT || "5432"),
});

// Helper de cifrado para bitácora fiscal SENIAT
function generarHashAuditoriaLocal(payload, hashPrevio = '') {
  return crypto.createHash('sha256').update(`${JSON.stringify(payload)}|${hashPrevio}`).digest('hex');
}

async function main() {
  const schema = 'emp_v080557848';
  console.log(`🚀 Iniciando seeding para el inquilino V-080557848 (Esquema: ${schema})...`);
  
  const client = await pool.connect();

  try {
    // 1. Establecer search_path al esquema del tenant
    await client.query(`SET search_path TO ${schema}, public`);
    console.log(`✅ search_path establecido en: ${schema}`);

    await client.query('BEGIN');

    // 2. Limpieza de tablas operativas para evitar colisiones
    console.log('🧹 Limpiando tablas operativas previas...');
    await client.query(`
      TRUNCATE TABLE 
        documentos_fiscales, 
        detalles_ventas, 
        ventas, 
        lotes_inventario, 
        productos, 
        contribuyentes, 
        bancos_movimientos, 
        bancos_cuentas, 
        cartera_financiera, 
        turnos,
        auditoria_fiscal,
        cola_contingencia_fiscal
      RESTART IDENTITY CASCADE
    `);

    // Asegurarse de que existan las columnas de flete/repartidor/serial etc. en las tablas
    await client.query(`
      ALTER TABLE detalles_ventas ADD COLUMN IF NOT EXISTS serial_garantia VARCHAR(150);
      ALTER TABLE ventas ADD COLUMN IF NOT EXISTS vendedor_asignado VARCHAR(150);
      ALTER TABLE lotes_inventario ADD COLUMN IF NOT EXISTS id_proveedor UUID REFERENCES contribuyentes(id);
      ALTER TABLE lotes_inventario ADD COLUMN IF NOT EXISTS numero_factura_compra VARCHAR(100);
      ALTER TABLE lotes_inventario ADD COLUMN IF NOT EXISTS comprobante_retencion VARCHAR(100);
    `).catch(() => {});

    // 3. Crear Centro de Operación y Divisas por si faltan
    await client.query(`
      INSERT INTO centros_operacion (nombre, descripcion)
      VALUES ('Global', 'Centro de operaciones principal de la tienda')
      ON CONFLICT (nombre) DO NOTHING
    `);
    
    await client.query(`
      INSERT INTO divisas (codigo_iso, nombre, simbolo, es_moneda_base)
      VALUES 
        ('USD', 'Dolar Estadounidense', '$', TRUE),
        ('VES', 'Bolivar Venezolano', 'Bs.', FALSE)
      ON CONFLICT (codigo_iso) DO NOTHING
    `);

    // Obtener ID del centro de operación
    const centroRes = await client.query("SELECT id FROM centros_operacion WHERE nombre = 'Global'");
    const centroId = centroRes.rows[0].id;

    // Obtener o registrar Tasa BCV (Por si no hay tasas cargadas)
    console.log('📈 Registrando tasa cambiaria referencial del BCV (40.00 Bs/USD)...');
    await client.query(`
      INSERT INTO public.tasas_cambio (codigo_divisa, monto_tasa, fecha_vigencia, usuario_registro)
      VALUES ('VES', 40.000000, CURRENT_DATE, 'ScraperBCV')
      ON CONFLICT (codigo_divisa, fecha_vigencia) DO UPDATE SET monto_tasa = EXCLUDED.monto_tasa
    `);

    // 4. Crear Contribuyentes (Proveedores y Clientes)
    console.log('👤 Creando proveedores y clientes de prueba...');
    
    // Proveedor 1
    const prov1Res = await client.query(`
      INSERT INTO contribuyentes (rif, razon_social, direccion_fiscal, telefono, email, tipo_contribuyente, es_proveedor, es_cliente)
      VALUES ('J-000021345', 'Distribuidora de Alimentos Polar, C.A.', 'Av. Principal de Los Ruices, Caracas', '0212-2023300', 'ventas@alimentospolar.com', 'Especial', TRUE, FALSE)
      RETURNING id
    `);
    const provPolarId = prov1Res.rows[0].id;

    // Proveedor 2
    const prov2Res = await client.query(`
      INSERT INTO contribuyentes (rif, razon_social, direccion_fiscal, telefono, email, tipo_contribuyente, es_proveedor, es_cliente)
      VALUES ('V-123456789', 'Comercializadora El Campo, F.P.', 'Sector El Mercado local, Guárico', '0414-9876543', 'contacto@elcampofp.com', 'Ordinario', TRUE, FALSE)
      RETURNING id
    `);
    const provCampoId = prov2Res.rows[0].id;

    // Cliente 1
    const cli1Res = await client.query(`
      INSERT INTO contribuyentes (rif, razon_social, direccion_fiscal, telefono, email, tipo_contribuyente, es_proveedor, es_cliente)
      VALUES ('V-15678901', 'Juan Perez', 'Urbanización Las Mercedes, Calle A, Apto 3B', '0412-1112233', 'juan.perez@gmail.com', 'Consumidor Final', FALSE, TRUE)
      RETURNING id
    `);
    const cliJuanId = cli1Res.rows[0].id;

    // Cliente Genérico (Consumidor Final)
    const cliGenRes = await client.query(`
      INSERT INTO contribuyentes (rif, razon_social, direccion_fiscal, email, tipo_contribuyente, es_proveedor, es_cliente)
      VALUES ('V-99999999', 'CONSUMIDOR FINAL GENERICO', 'Caracas, Distrito Capital', 'consumidor.final@mail.com', 'Consumidor Final', FALSE, TRUE)
      RETURNING id
    `);
    const cliGenId = cliGenRes.rows[0].id;

    // 5. Crear Cuenta de Banco
    console.log('🏦 Creando cuenta de banco e inyectando fondos iniciales...');
    const bancoRes = await client.query(`
      INSERT INTO bancos_cuentas (banco_nombre, numero_cuenta, tipo_cuenta, moneda_codigo, saldo_actual)
      VALUES ('Banco Banesco', '0134-0070-12-1234567890', 'Corriente', 'USD', 5000.0000)
      RETURNING id
    `);
    const bancoId = bancoRes.rows[0].id;

    // 6. Cargar 30 Diferentes Productos (Rubro Abarrotes / Bodega / Tienda)
    console.log('🛒 Cargando catálogo maestro de 30 productos de abarrotes...');
    const itemsConfig = [
      { name: 'Arroz Premium 1kg', barcode: '7591000000010', cost: 0.80, price: 1.20, vat: 'EXENTO', pct: 0, cat: 'Abarrotes', u: 'KG' },
      { name: 'Caraotas Negras 1kg', barcode: '7591000000027', cost: 1.10, price: 1.60, vat: 'EXENTO', pct: 0, cat: 'Granos', u: 'KG' },
      { name: 'Azúcar Refinada 1kg', barcode: '7591000000034', cost: 0.90, price: 1.30, vat: 'EXENTO', pct: 0, cat: 'Abarrotes', u: 'KG' },
      { name: 'Sal de Mesa 1kg', barcode: '7591000000041', cost: 0.40, price: 0.70, vat: 'EXENTO', pct: 0, cat: 'Abarrotes', u: 'KG' },
      { name: 'Pasta Primor 1kg', barcode: '7591000000058', cost: 0.95, price: 1.45, vat: 'GENERAL', pct: 16, cat: 'Pastas', u: 'KG' },
      { name: 'Café Fama de América 500g', barcode: '7591000000065', cost: 2.20, price: 3.50, vat: 'GENERAL', pct: 16, cat: 'Bebidas', u: 'UNIDAD' },
      { name: 'Leche en Polvo Campestre 1kg', barcode: '7591000000072', cost: 5.50, price: 7.90, vat: 'EXENTO', pct: 0, cat: 'Lácteos', u: 'KG' },
      { name: 'Mantequilla Mavesa 500g', barcode: '7591000000089', cost: 1.80, price: 2.60, vat: 'GENERAL', pct: 16, cat: 'Lácteos', u: 'UNIDAD' },
      { name: 'Pan de Sándwich Bimbo', barcode: '7591000000096', cost: 1.50, price: 2.30, vat: 'EXENTO', pct: 0, cat: 'Panadería', u: 'UNIDAD' },
      { name: 'Queso Blanco Duro 1kg', barcode: '7591000000102', cost: 3.20, price: 4.80, vat: 'EXENTO', pct: 0, cat: 'Lácteos', u: 'KG' },
      { name: 'Salsa de Tomate Pampero 397g', barcode: '7591000000119', cost: 0.85, price: 1.35, vat: 'GENERAL', pct: 16, cat: 'Salsas', u: 'UNIDAD' },
      { name: 'Atún en Aceite Margarita 140g', barcode: '7591000000126', cost: 1.05, price: 1.70, vat: 'GENERAL', pct: 16, cat: 'Enlatados', u: 'UNIDAD' },
      { name: 'Aceite de Soya Vatel 1L', barcode: '7591000000133', cost: 1.90, price: 2.80, vat: 'GENERAL', pct: 16, cat: 'Abarrotes', u: 'LITRO' },
      { name: 'Harina de Trigo Robin Hood 1kg', barcode: '7591000000140', cost: 1.00, price: 1.50, vat: 'EXENTO', pct: 0, cat: 'Abarrotes', u: 'KG' },
      { name: 'Harina PAN 1kg', barcode: '7591000000157', cost: 0.90, price: 1.35, vat: 'EXENTO', pct: 0, cat: 'Abarrotes', u: 'KG' },
      { name: 'Cereal Flips Chocolate 220g', barcode: '7591000000164', cost: 2.10, price: 3.20, vat: 'GENERAL', pct: 16, cat: 'Cereales', u: 'UNIDAD' },
      { name: 'Galletas Club Social Pack', barcode: '7591000000171', cost: 1.40, price: 2.10, vat: 'GENERAL', pct: 16, cat: 'Snacks', u: 'UNIDAD' },
      { name: 'Refresco Coca-Cola 2L', barcode: '7591000000188', cost: 1.30, price: 2.20, vat: 'GENERAL', pct: 16, cat: 'Bebidas', u: 'UNIDAD' },
      { name: 'Jugo Yukery Durazno 1L', barcode: '7591000000195', cost: 1.10, price: 1.80, vat: 'GENERAL', pct: 16, cat: 'Bebidas', u: 'LITRO' },
      { name: 'Cerveza Polar Light Tercio', barcode: '7591000000201', cost: 0.70, price: 1.20, vat: 'LUJO', pct: 22, cat: 'Licores', u: 'UNIDAD' },
      { name: 'Jabón de Baño Las Llaves 3x', barcode: '7591000000218', cost: 1.50, price: 2.40, vat: 'GENERAL', pct: 16, cat: 'Cuidado Personal', u: 'UNIDAD' },
      { name: 'Shampoo Pantene 400ml', barcode: '7591000000225', cost: 2.80, price: 4.50, vat: 'GENERAL', pct: 16, cat: 'Cuidado Personal', u: 'UNIDAD' },
      { name: 'Crema Dental Colgate 100ml', barcode: '7591000000232', cost: 1.20, price: 1.95, vat: 'GENERAL', pct: 16, cat: 'Cuidado Personal', u: 'UNIDAD' },
      { name: 'Papel Higiénico Scott 4 rollos', barcode: '7591000000249', cost: 1.10, price: 1.80, vat: 'GENERAL', pct: 16, cat: 'Higiene', u: 'UNIDAD' },
      { name: 'Cloro Nevex 1L', barcode: '7591000000256', cost: 0.65, price: 1.10, vat: 'GENERAL', pct: 16, cat: 'Limpieza', u: 'LITRO' },
      { name: 'Detergente en Polvo Las Llaves 1kg', barcode: '7591000000263', cost: 2.10, price: 3.40, vat: 'GENERAL', pct: 16, cat: 'Limpieza', u: 'KG' },
      { name: 'Esponja Multiuso Scotch-Brite', barcode: '7591000000270', cost: 0.40, price: 0.75, vat: 'GENERAL', pct: 16, cat: 'Limpieza', u: 'UNIDAD' },
      { name: 'Bolsas de Basura 10und', barcode: '7591000000287', cost: 0.90, price: 1.50, vat: 'GENERAL', pct: 16, cat: 'Limpieza', u: 'UNIDAD' },
      { name: 'Cartón de Huevos 30und', barcode: '7591000000294', cost: 3.50, price: 5.20, vat: 'EXENTO', pct: 0, cat: 'Abarrotes', u: 'UNIDAD' },
      { name: 'Jamón de Pierna Plumrose 1kg', barcode: '7591000000300', cost: 6.80, price: 9.80, vat: 'EXENTO', pct: 0, cat: 'Charcutería', u: 'KG' }
    ];

    const productosIds = {};
    for (const item of itemsConfig) {
      const prodRes = await client.query(`
        INSERT INTO productos (
          id_centro_operacion, codigo_barras, nombre_producto, descripcion_tecnica, 
          categoria, unidad_medida, costo_base_usd, precio_venta_usd, 
          alicuota_iva, porcentaje_iva, stock_actual, stock_minimo, 
          es_servicio, es_preparado, atributos_rubro
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0, 5, FALSE, FALSE, '{}'::jsonb)
        RETURNING id
      `, [centroId, item.barcode, item.name, `Abarrotes - ${item.name} de alta rotación`, item.cat, item.u, item.cost, item.price, item.vat, item.pct]);
      
      productosIds[item.barcode] = prodRes.rows[0].id;
    }
    console.log(`✅ 30 Productos insertados en catálogo.`);

    // 7. Cargar Compras (2 Facturas de Compras - 5 Items Totales)
    console.log('🛍️ Recibiendo compras de mercancía (FIFO)...');
    
    // Factura Compra 1: Alimentos Polar (J-000021345)
    // 3 Items: Harina PAN, Arroz, Refresco Coca-Cola. Afectación Financiera: Contado.
    console.log('📥 Factura Compra 1 (FAC-COMPRA-1001) - 3 ítems a Contado...');
    
    const comprasFC1 = [
      { barcode: '7591000000157', qty: 100, cost: 0.90 }, // Harina PAN
      { barcode: '7591000000010', qty: 80,  cost: 0.80 }, // Arroz Premium
      { barcode: '7591000000188', qty: 50,  cost: 1.30 }  // Refresco Coca-Cola
    ];

    let totalFC1 = 0;
    for (const lot of comprasFC1) {
      const prodId = productosIds[lot.barcode];
      const costTotal = lot.qty * lot.cost;
      totalFC1 += costTotal;

      // Crear lote FIFO
      await client.query(`
        INSERT INTO lotes_inventario (id_producto, numero_lote, cantidad_inicial, cantidad_actual, fecha_vencimiento, costo_compra_usd, id_proveedor, numero_factura_compra)
        VALUES ($1, 'LOTE-POLAR-01', $2, $2, NULL, $3, $4, 'FAC-COMPRA-1001')
      `, [prodId, lot.qty, lot.cost, provPolarId]);

      // Incrementar stock central
      await client.query(`
        UPDATE productos SET stock_actual = stock_actual + $1 WHERE id = $2
      `, [lot.qty, prodId]);
    }

    // Egreso de Banco
    await client.query(`
      INSERT INTO bancos_movimientos (id_cuenta, descripcion, tipo_movimiento, monto, referencia)
      VALUES ($1, 'Pago Compra Mercancía Polar - FAC-COMPRA-1001', 'Egreso', $2, 'FAC-COMPRA-1001')
    `, [bancoId, totalFC1]);
    
    // Disminuir saldo banco
    await client.query(`
      UPDATE bancos_cuentas SET saldo_actual = saldo_actual - $1 WHERE id = $2
    `, [totalFC1, bancoId]);

    console.log(`✅ Factura Compra 1 procesada. Total Pagado: $${totalFC1.toFixed(2)}`);

    // Factura Compra 2: Comercializadora El Campo (V-123456789)
    // 2 Items: Caraotas Negras, Queso Blanco. Afectación Financiera: Crédito (30 días).
    console.log('📥 Factura Compra 2 (FAC-COMPRA-1002) - 2 ítems a Crédito...');
    
    const comprasFC2 = [
      { barcode: '7591000000027', qty: 60, cost: 1.10 }, // Caraotas
      { barcode: '7591000000102', qty: 40, cost: 3.20 }  // Queso Blanco
    ];

    let totalFC2 = 0;
    for (const lot of comprasFC2) {
      const prodId = productosIds[lot.barcode];
      const costTotal = lot.qty * lot.cost;
      totalFC2 += costTotal;

      // Crear lote FIFO
      await client.query(`
        INSERT INTO lotes_inventario (id_producto, numero_lote, cantidad_inicial, cantidad_actual, fecha_vencimiento, costo_compra_usd, id_proveedor, numero_factura_compra)
        VALUES ($1, 'LOTE-CAMPO-02', $2, $2, NULL, $3, $4, 'FAC-COMPRA-1002')
      `, [prodId, lot.qty, lot.cost, provCampoId]);

      // Incrementar stock central
      await client.query(`
        UPDATE productos SET stock_actual = stock_actual + $1 WHERE id = $2
      `, [lot.qty, prodId]);
    }

    // Cuenta Por Pagar en Cartera Financiera
    await client.query(`
      INSERT INTO cartera_financiera (id_contribuyente, tipo_operacion, monto_original_usd, monto_pendiente_usd, tasa_emision, fecha_vencimiento, estado)
      VALUES ($1, 'Pagar', $2, $2, 40.000000, CURRENT_DATE + INTERVAL '30 days', 'Pendiente')
    `, [provCampoId, totalFC2]);

    console.log(`✅ Factura Compra 2 procesada. Total a Crédito: $${totalFC2.toFixed(2)}`);

    // Adicionalmente, creamos stock en algunos otros productos para que el catálogo tenga existencias iniciales para el usuario
    console.log('📦 Rellenando stock para otros productos seleccionados...');
    const stockAdicional = [
      { barcode: '7591000000034', qty: 50, cost: 0.90 },  // Azúcar
      { barcode: '7591000000065', qty: 30, cost: 2.20 },  // Café
      { barcode: '7591000000201', qty: 120, cost: 0.70 }, // Cerveza Polar Light
      { barcode: '7591000000294', qty: 25, cost: 3.50 }   // Huevos
    ];
    for (const lot of stockAdicional) {
      const prodId = productosIds[lot.barcode];
      await client.query(`
        INSERT INTO lotes_inventario (id_producto, numero_lote, cantidad_inicial, cantidad_actual, fecha_vencimiento, costo_compra_usd, id_proveedor, numero_factura_compra)
        VALUES ($1, 'LOTE-INICIAL-GEN', $2, $2, NULL, $3, $4, 'SALDO-INICIAL')
      `, [prodId, lot.qty, lot.cost, provCampoId]);
      await client.query(`UPDATE productos SET stock_actual = stock_actual + $1 WHERE id = $2`, [lot.qty, prodId]);
    }


    // 8. Crear Turno / Apertura de Caja para el Dueño
    console.log('🔑 Obteniendo usuario y abriendo turno de caja...');
    const userRes = await client.query("SELECT id FROM usuarios_internos WHERE usuario = 'V-080557848' OR rol = 'Dueño' LIMIT 1");
    if (userRes.rows.length === 0) {
      throw new Error("No se encontró el usuario 'Dueño' para abrir el turno.");
    }
    const userId = userRes.rows[0].id;

    // Crear un turno activo abierto
    const turnoRes = await client.query(`
      INSERT INTO turnos (id_usuario, centro_costo, fondo_inicial_usd, fondo_inicial_ves, estado)
      VALUES ($1, 'Global', 100.00, 4000.00, 'Abierto')
      RETURNING numero_turno
    `, [userId]);
    const turnoNo = turnoRes.rows[0].numero_turno;
    console.log(`✅ Caja abierta con éxito. Turno de Caja #: ${turnoNo}`);


    // 9. Cargar 2 Ventas (Facturas)
    console.log('⚡ Procesando 2 Ventas de prueba (Afectación FIFO y auditoría)...');

    // ── VENTA 1 ─────────────────────────────────────────────────────────────
    // Cliente: Juan Perez. Pago: Divisas (Triggers IGTF 3%!).
    // Items: 3x Harina PAN ($1.35), 2x Queso Duro ($4.80), 1x Refresco Coca-Cola ($2.20)
    console.log('💰 Venta 1: Cliente Juan Perez - Pago en Divisas con IGTF...');
    const itemsV1 = [
      { barcode: '7591000000157', qty: 3, price: 1.35, vat: 'EXENTO' },    // Harina PAN
      { barcode: '7591000000102', qty: 2, price: 4.80, vat: 'EXENTO' },    // Queso Blanco
      { barcode: '7591000000188', qty: 1, price: 2.20, vat: 'GENERAL' }   // Coca-Cola
    ];

    let subtotalV1 = 0;
    let exentoV1 = 0;
    let baseV1 = 0;
    let ivaV1 = 0;

    const itemsProcesadosV1 = [];
    for (const item of itemsV1) {
      const prodId = productosIds[item.barcode];
      const totalItem = item.qty * item.price;
      subtotalV1 += totalItem;

      let pctIva = 0;
      if (item.vat === 'GENERAL') pctIva = 16;
      else if (item.vat === 'LUJO') pctIva = 22;

      const ivaVal = pctIva === 0 ? 0.00 : totalItem * (pctIva / 100);

      if (pctIva === 0) {
        exentoV1 += totalItem;
      } else {
        baseV1 += totalItem;
      }
      ivaV1 += ivaVal;

      // Buscar lote FIFO
      const lotRes = await client.query(
        "SELECT id, cantidad_actual FROM lotes_inventario WHERE id_producto = $1 AND cantidad_actual > 0 ORDER BY fecha_recepcion ASC LIMIT 1",
        [prodId]
      );
      const lotId = lotRes.rows[0]?.id || null;

      itemsProcesadosV1.push({
        id_producto: prodId,
        id_lote: lotId,
        cantidad: item.qty,
        precio_unitario: item.price,
        iva_linea: ivaVal
      });

      // Descontar inventario FIFO
      await client.query("UPDATE lotes_inventario SET cantidad_actual = cantidad_actual - $1 WHERE id = $2", [item.qty, lotId]);
      await client.query("UPDATE productos SET stock_actual = stock_actual - $1 WHERE id = $2", [item.qty, prodId]);
    }

    // Calcular IGTF (Pago Divisas)
    const totalConIvaV1 = subtotalV1 + ivaV1;
    const igtfV1 = parseFloat((totalConIvaV1 * 0.03).toFixed(2));
    const totalFinalUsdV1 = subtotalV1 + ivaV1 + igtfV1;
    const totalFinalVesV1 = totalFinalUsdV1 * 40.00; // Tasa BCV = 40.00

    // Grabar venta
    const v1Res = await client.query(`
      INSERT INTO ventas (
        id_cliente, subtotal_usd, monto_exento_usd, base_imponible_usd, monto_iva_usd, monto_igtf_usd,
        total_final_usd, tasa_bcv_aplicada, total_final_ves, metodo_pago, estado_pago, id_usuario, numero_turno
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, 40.000000, $8, 'Divisas', 'Pagado', $9, $10)
      RETURNING id
    `, [cliJuanId, subtotalV1, exentoV1, baseV1, ivaV1, igtfV1, totalFinalUsdV1, totalFinalVesV1, userId, turnoNo]);
    const v1Id = v1Res.rows[0].id;

    // Grabar detalles
    for (const d of itemsProcesadosV1) {
      await client.query(`
        INSERT INTO detalles_ventas (id_venta, id_producto, id_lote, cantidad, precio_unitario_usd, impuesto_iva_linea_usd)
        VALUES ($1, $2, $3, $4, $5, $6)
      `, [v1Id, d.id_producto, d.id_lote, d.cantidad, d.precio_unitario, d.iva_linea]);
    }

    // Documento Fiscal correlativo
    const corrV1 = String(1).padStart(8, '0');
    const facNoV1 = `FAC-20260527-${corrV1}`;
    const ctrlNoV1 = `CTRL-${corrV1}`;
    await client.query(`
      INSERT INTO documentos_fiscales (id_venta, tipo_documento, numero_factura, numero_control, url_codigo_qr, estatus)
      VALUES ($1, 'Factura', $2, $3, $4, 'Emitido')
    `, [v1Id, facNoV1, ctrlNoV1, `https://erp.griskmon.com/ver/${facNoV1}`]);

    // Bitácora fiscal SENIAT SHA-256
    const payloadAuditV1 = { numero_factura: facNoV1, total_usd: totalFinalUsdV1, base_imponible_usd: baseV1, tipo: 'INSERT' };
    const hashPrevioV1 = '0000000000000000000000000000000000000000000000000000000000000000';
    const hashV1 = generarHashAuditoriaLocal(payloadAuditV1, hashPrevioV1);
    await client.query(`
      INSERT INTO auditoria_fiscal (tabla_afectada, id_registro_afectado, accion, valor_nuevo, usuario_id, hash_integridad)
      VALUES ('ventas', $1, 'INSERT', $2::jsonb, 'V-080557848', $3)
    `, [v1Id, JSON.stringify(payloadAuditV1), hashV1]);

    console.log(`✅ Venta 1 procesada. Factura: ${facNoV1}, Monto: $${totalFinalUsdV1.toFixed(2)} (${totalFinalVesV1.toFixed(2)} Bs.)`);


    // ── VENTA 2 ─────────────────────────────────────────────────────────────
    // Cliente: Consumidor Final. Pago: Bolívares (Pago Móvil / Sin IGTF).
    // Items: 2x Arroz Premium ($1.20), 1x Caraotas ($1.60), 6x Cervezas Light ($1.20 - Alícuota LUJO 22%!)
    console.log('💰 Venta 2: Consumidor Final - Pago en Bs. con Cerveza (Lujo 22%)...');
    const itemsV2 = [
      { barcode: '7591000000010', qty: 2, price: 1.20, vat: 'EXENTO' },    // Arroz
      { barcode: '7591000000027', qty: 1, price: 1.60, vat: 'EXENTO' },    // Caraotas
      { barcode: '7591000000201', qty: 6, price: 1.20, vat: 'LUJO' }      // Cerveza Lujo
    ];

    let subtotalV2 = 0;
    let exentoV2 = 0;
    let baseV2 = 0;
    let ivaV2 = 0;

    const itemsProcesadosV2 = [];
    for (const item of itemsV2) {
      const prodId = productosIds[item.barcode];
      const totalItem = item.qty * item.price;
      subtotalV2 += totalItem;

      let pctIva = 0;
      if (item.vat === 'GENERAL') pctIva = 16;
      else if (item.vat === 'LUJO') pctIva = 22;

      const ivaVal = pctIva === 0 ? 0.00 : totalItem * (pctIva / 100);

      if (pctIva === 0) {
        exentoV2 += totalItem;
      } else {
        baseV2 += totalItem;
      }
      ivaV2 += ivaVal;

      // Buscar lote FIFO
      const lotRes = await client.query(
        "SELECT id, cantidad_actual FROM lotes_inventario WHERE id_producto = $1 AND cantidad_actual > 0 ORDER BY fecha_recepcion ASC LIMIT 1",
        [prodId]
      );
      const lotId = lotRes.rows[0]?.id || null;

      itemsProcesadosV2.push({
        id_producto: prodId,
        id_lote: lotId,
        cantidad: item.qty,
        precio_unitario: item.price,
        iva_linea: ivaVal
      });

      // Descontar inventario FIFO
      await client.query("UPDATE lotes_inventario SET cantidad_actual = cantidad_actual - $1 WHERE id = $2", [item.qty, lotId]);
      await client.query("UPDATE productos SET stock_actual = stock_actual - $1 WHERE id = $2", [item.qty, prodId]);
    }

    const totalFinalUsdV2 = subtotalV2 + ivaV2;
    const totalFinalVesV2 = totalFinalUsdV2 * 40.00;

    // Grabar venta
    const v2Res = await client.query(`
      INSERT INTO ventas (
        id_cliente, subtotal_usd, monto_exento_usd, base_imponible_usd, monto_iva_usd, monto_igtf_usd,
        total_final_usd, tasa_bcv_aplicada, total_final_ves, metodo_pago, estado_pago, id_usuario, numero_turno
      ) VALUES ($1, $2, $3, $4, $5, 0.00, $6, 40.000000, $7, 'Bolívares', 'Pagado', $8, $9)
      RETURNING id
    `, [cliGenId, subtotalV2, exentoV2, baseV2, ivaV2, totalFinalUsdV2, totalFinalVesV2, userId, turnoNo]);
    const v2Id = v2Res.rows[0].id;

    // Grabar detalles
    for (const d of itemsProcesadosV2) {
      await client.query(`
        INSERT INTO detalles_ventas (id_venta, id_producto, id_lote, cantidad, precio_unitario_usd, impuesto_iva_linea_usd)
        VALUES ($1, $2, $3, $4, $5, $6)
      `, [v2Id, d.id_producto, d.id_lote, d.cantidad, d.precio_unitario, d.iva_linea]);
    }

    // Documento Fiscal correlativo
    const corrV2 = String(2).padStart(8, '0');
    const facNoV2 = `FAC-20260527-${corrV2}`;
    const ctrlNoV2 = `CTRL-${corrV2}`;
    await client.query(`
      INSERT INTO documentos_fiscales (id_venta, tipo_documento, numero_factura, numero_control, url_codigo_qr, estatus)
      VALUES ($1, 'Factura', $2, $3, $4, 'Emitido')
    `, [v2Id, facNoV2, ctrlNoV2, `https://erp.griskmon.com/ver/${facNoV2}`]);

    // Bitácora fiscal SENIAT SHA-256 (Encadenamiento con hashV1 anterior)
    const payloadAuditV2 = { numero_factura: facNoV2, total_usd: totalFinalUsdV2, base_imponible_usd: baseV2, tipo: 'INSERT' };
    const hashV2 = generarHashAuditoriaLocal(payloadAuditV2, hashV1);
    await client.query(`
      INSERT INTO auditoria_fiscal (tabla_afectada, id_registro_afectado, accion, valor_nuevo, usuario_id, hash_integridad)
      VALUES ('ventas', $1, 'INSERT', $2::jsonb, 'V-080557848', $3)
    `, [v2Id, JSON.stringify(payloadAuditV2), hashV2]);

    console.log(`✅ Venta 2 procesada. Factura: ${facNoV2}, Monto: $${totalFinalUsdV2.toFixed(2)} (${totalFinalVesV2.toFixed(2)} Bs.)`);

    // 10. Actualizar Turno con el total de las ventas
    const totalTurnoUsd = totalFinalUsdV1 + totalFinalUsdV2;
    const totalTurnoVes = totalFinalVesV1 + totalFinalVesV2;
    const totalTurnoIgtfUsd = igtfV1;
    const totalTurnoIgtfVes = igtfV1 * 40.00;

    await client.query(`
      UPDATE turnos 
      SET 
        total_ventas_usd = $1, 
        total_ventas_ves = $2, 
        total_igtf_usd = $3, 
        total_igtf_ves = $4 
      WHERE numero_turno = $5
    `, [totalTurnoUsd, totalTurnoVes, totalTurnoIgtfUsd, totalTurnoIgtfVes, turnoNo]);
    console.log('⚙️ Turno de caja actualizado con montos de ventas y cobros IGTF.');

    await client.query('COMMIT');
    console.log('🎉 Seeding completado exitosamente con 30 productos, 2 compras (5 items) y 2 ventas!');

  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Error durante la ejecución del seeder:', err.message);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
