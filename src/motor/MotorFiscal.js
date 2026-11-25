import { FISCAL_CONFIG } from '../config/fiscalConfig';

export const ALICUOTAS_IVA = {
  GENERAL: FISCAL_CONFIG.iva_general_percent || 16.00,
  REDUCIDA: 8.00,
  LUJO:     22.00,
  EXENTO:   0.00,
};

export const TASA_IGTF = FISCAL_CONFIG.igtf_percent || 3.00;
export const IGTF_HABILITADO = FISCAL_CONFIG.igtf_enabled !== false;
export const METODOS_CON_IGTF = FISCAL_CONFIG.igtf_methods || ['Divisas', 'Mixto'];

function roundDecimal(valor) {
  return Math.round((valor + Number.EPSILON) * 100) / 100;
}

export function calcularResumenFiscal(items, metodo_pago, tasa_bcv) {
  let base_exenta_usd = 0;
  let base_reducida_usd = 0;
  let base_general_usd = 0;
  let base_lujo_usd = 0;

  let iva_reducido_usd = 0;
  let iva_general_usd = 0;
  let iva_lujo_usd = 0;

  for (const item of items) {
    const total_linea = item.cantidad * item.precio_venta_usd;
    const alicuotaType = item.alicuota_iva || 'GENERAL';
    
    let alicuotaValue = 16.00;
    if (alicuotaType === 'EXENTO') alicuotaValue = 0.00;
    else if (alicuotaType === 'REDUCIDO') alicuotaValue = 8.00;
    else if (alicuotaType === 'GENERAL') alicuotaValue = 16.00;
    else if (alicuotaType === 'LUJO') alicuotaValue = 22.00;

    if (item.porcentaje_iva !== undefined) {
      alicuotaValue = parseFloat(item.porcentaje_iva);
    }

    const iva_linea = roundDecimal(total_linea * (alicuotaValue / 100));

    if (alicuotaValue === 0) {
      base_exenta_usd += total_linea;
    } else if (alicuotaValue === 8.00) {
      base_reducida_usd += total_linea;
      iva_reducido_usd += iva_linea;
    } else if (alicuotaValue === 16.00) {
      base_general_usd += total_linea;
      iva_general_usd += iva_linea;
    } else if (alicuotaValue === 22.00) {
      base_lujo_usd += total_linea;
      iva_lujo_usd += iva_linea;
    } else {
      base_general_usd += total_linea;
      iva_general_usd += iva_linea;
    }
  }

  base_exenta_usd = roundDecimal(base_exenta_usd);
  base_reducida_usd = roundDecimal(base_reducida_usd);
  base_general_usd = roundDecimal(base_general_usd);
  base_lujo_usd = roundDecimal(base_lujo_usd);
  
  iva_reducido_usd = roundDecimal(iva_reducido_usd);
  iva_general_usd = roundDecimal(iva_general_usd);
  iva_lujo_usd = roundDecimal(iva_lujo_usd);

  const subtotal_usd = roundDecimal(base_exenta_usd + base_reducida_usd + base_general_usd + base_lujo_usd);
  const monto_iva_usd = roundDecimal(iva_reducido_usd + iva_general_usd + iva_lujo_usd);

  const aplica_igtf = (metodo_pago === 'Divisas' || metodo_pago === 'Mixto') && IGTF_HABILITADO;
  const monto_igtf_usd = aplica_igtf ? roundDecimal((subtotal_usd + monto_iva_usd) * (TASA_IGTF / 100)) : 0;
  
  const total_final_usd = roundDecimal(subtotal_usd + monto_iva_usd + monto_igtf_usd);
  const total_final_ves = roundDecimal(total_final_usd * tasa_bcv);

  return {
    base_exenta_usd,
    base_reducida_usd,
    base_general_usd,
    base_lujo_usd,
    iva_reducido_usd,
    iva_general_usd,
    iva_lujo_usd,
    monto_iva_usd,
    aplica_igtf,
    monto_igtf_usd,
    subtotal_usd,
    total_final_usd,
    total_final_ves,
  };
}

export function generarNumerosDocumento(correlativo, fecha = new Date()) {
  const pad  = (n, len = 2) => String(n).padStart(len, '0');
  const anio = fecha.getFullYear();
  const mes  = pad(fecha.getMonth() + 1);
  const dia  = pad(fecha.getDate());

  const numero_control  = `CTRL-${pad(correlativo, 8)}`;
  const numero_factura  = `FAC-${anio}${mes}${dia}-${pad(correlativo, 8)}`;

  return { numero_factura, numero_control };
}

export function formatearMonto(monto, moneda = 'USD') {
  if (moneda === 'VES') {
    return new Intl.NumberFormat('es-VE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(monto) + ' Bs.';
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(monto);
}

export function generarPayloadQR(datos) {
  const campos = [
    `RIF:${datos.rif}`,
    `FACT:${datos.numero_factura}`,
    `CTRL:${datos.numero_control}`,
    `TOTAL:${datos.total}`,
    `FECHA:${datos.fecha}`,
  ];
  return campos.join('|');
}
