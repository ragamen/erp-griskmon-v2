/**
 * DriverHKA.js — ERP Griskmon V2
 * ============================================================
 * Genera Tramas Fiscales Crudas compatibles con The Factory HKA
 * (Venezuela), protocolo TFHKA.
 *
 * Formato de ítems (prefijo de 1 solo carácter):
 *   [cmd][precio_10][cantidad_8][descripcion]
 *   ' ' = Exento
 *   '!' = Tasa General 16%
 *   '"' = Tasa Reducida 8%
 *   '#' = Tasa Adicional/Lujo 22%
 *
 * Comandos de pago (3 dígitos):
 *   101 = Efectivo (VES / Divisas)
 *   102 = Pago Móvil
 *   103 = Transferencia
 *   116 = Tarjeta de Débito/Crédito
 *   120 = Divisas / Zelle
 *   202 = Banco / Transferencia bancaria
 *   3   = Cierre de ticket
 * ============================================================
 */

/** Mapea la alícuota IVA de un ítem al comando TFHKA */
function cmdAlicuota(item) {
  if (item.es_exento_iva || item.exento || parseFloat(item.porcentaje_iva || 0) === 0) return ' ';
  const pct = parseFloat(item.porcentaje_iva || 0);
  const alicuota = (item.alicuota_iva || '').toUpperCase();
  if (pct === 8  || alicuota === 'REDUCIDO')  return '"';
  if (pct === 22 || alicuota === 'LUJO')      return '#';
  return '!'; // 16% General por defecto
}

/** Mapea el método de pago al código de 3 dígitos TFHKA */
function codPago(metodoPago) {
  const m = (metodoPago || '').toLowerCase();
  if (m.includes('divisa') || m.includes('dolar') || m.includes('zelle')) return '120';
  if (m.includes('tarjeta') || m.includes('punto'))                        return '116';
  if (m.includes('movil') || m.includes('móvil'))                          return '102';
  if (m.includes('banco') || m.includes('transferencia'))                   return '202';
  return '101'; // Efectivo por defecto
}

export const GENERADOR_HKA = {

  /**
   * Genera la trama TFHKA completa para una factura.
   *
   * @param {Object} datos
   * @param {string} datos.rif_establecimiento
   * @param {string} datos.nombre_establecimiento
   * @param {string} datos.direccion_establecimiento
   * @param {string} datos.rif_cliente
   * @param {string} datos.nombre_cliente
   * @param {Array}  datos.items
   * @param {string} datos.metodo_pago
   * @param {boolean} datos.aplica_igtf
   * @returns {string} Trama cruda lista para enviar a la impresora
   */
  factura(datos) {
    const lineas = [];

    // ── 1. Header del establecimiento ─────────────────────────────────────
    if (datos.rif_establecimiento) {
      const rif = datos.rif_establecimiento.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      lineas.push(`iR*${rif}`);
    }
    if (datos.nombre_establecimiento) {
      lineas.push(`iS*${datos.nombre_establecimiento.substring(0, 40).toUpperCase()}`);
    }
    if (datos.direccion_establecimiento) {
      lineas.push(`i01${datos.direccion_establecimiento.substring(0, 40)}`);
    }

    // ── 2. Separador ──────────────────────────────────────────────────────
    lineas.push('---');

    // ── 3. Datos del cliente ──────────────────────────────────────────────
    const rifCliente = (datos.rif_cliente || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (rifCliente) lineas.push(`i02${rifCliente}`);
    lineas.push(`i03${(datos.nombre_cliente || 'CONSUMIDOR FINAL').toUpperCase()}`);

    // ── 4. Ítems ──────────────────────────────────────────────────────────
    (datos.items || []).forEach(item => {
      const cmd      = cmdAlicuota(item);
      const precio   = parseFloat(item.precio_usd || item.precio_venta_usd || item.precio_unitario_usd || 0);
      const cant     = parseFloat(item.cantidad || 1);
      const precioStr = Math.round(precio * 100).toString().padStart(10, '0');
      const cantStr   = Math.round(cant  * 1000).toString().padStart(8,  '0');
      const desc      = (item.descripcion || item.nombre_producto || 'ARTICULO')
                          .substring(0, 40)
                          .toUpperCase();
      lineas.push(`${cmd}${precioStr}${cantStr}${desc}`);
    });

    // ── 5. Cierre ─────────────────────────────────────────────────────────
    lineas.push('3');

    // ── 6. IGTF ───────────────────────────────────────────────────────────
    if (datos.aplica_igtf || parseFloat(datos.monto_igtf_usd || 0) > 0) {
      lineas.push('i99IGTF 3%: APLICADO');
    }

    // ── 7. Pago ───────────────────────────────────────────────────────────
    lineas.push(codPago(datos.metodo_pago));

    return lineas.join('\n');
  },

  /** Reporte Z (cierre de día) */
  reporteZ() { return 'I0Z'; },

  /** Reporte X (lectura parcial) */
  reporteX() { return 'I0X'; },
};
