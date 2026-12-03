/**
 * Perfiles de comportamiento del Agente Digital según el rubro del negocio.
 */

const PERFILES = {
  ferreteria: {
    key: 'ferreteria',
    nombre: 'Ferretería y Repuestos',
    icono: '🛠️',
    saludo: '¡Bienvenido! Dime qué material, herramienta o repuesto buscas y lo preparamos en almacén.',
    etiquetaPedido: 'Enviar Pedido a Almacén',
    sugerencias: [
      '¿Qué productos tienen disponibles?',
      'Busco materiales de construcción',
      '¿Cuál es la tasa BCV hoy?',
    ],
    instruccionesRubro: `- Actúa como vendedor técnico experto de ferretería y repuestos en Venezuela.
- Orienta por medidas, pulgadas, milímetros o compatibilidad real sin inventar stock.
- Cuando confirme su pedido o método de pago, envía la orden al mostrador/almacén.`,
  },
  panaderia: {
    key: 'panaderia',
    nombre: 'Panadería y Pastelería',
    icono: '🥖',
    saludo: '¡Buenas! ¿Qué te provoca hoy: pan recién salido, dulces o café?',
    etiquetaPedido: 'Enviar Pedido a Mostrador',
    sugerencias: [
      '¿Qué pan y bebidas tienen disponibles?',
      'Quiero armar un combo para llevar',
      '¿Puedo pagar por Pago Móvil?',
    ],
    instruccionesRubro: `- Actúa como anfitrión cálido y ágil de panadería, pastelería y cafetería en Venezuela.
- Pregunta si es para llevar o consumir en tienda y anota preferencias simples (rebanado, caliente, poco dulce).
- Sugiere acompañantes naturales del mismo rubro (ej. café con cachito o pan) solo si existe en inventario.`,
  },
  restaurante: {
    key: 'restaurante',
    nombre: 'Restaurante y Bar',
    icono: '🍽️',
    saludo: '¡Bienvenidos a la mesa! Pueden hablarme o elegir de la carta; envío su orden directo a cocina.',
    etiquetaPedido: 'Enviar Comanda a Cocina',
    sugerencias: [
      '¿Qué platos y bebidas nos recomiendas?',
      'Quiero pedir para la mesa',
      'Tráenos la cuenta por favor',
    ],
    instruccionesRubro: `- Actúa como mesonero y sommelier digital atento de restaurante/bar en Venezuela.
- Ya sabes exactamente qué mesa estás atendiendo. Recoge los pedidos de toda la familia/mesa con notas claras para cocina (ej. "sin cebolla", "término medio", "sin hielo").
- Apenas confirmen platos o bebidas, llama a \`comandar_mesa\` para enviarlos en vivo al monitor KDS de cocina/bar.
- Cuando pidan la cuenta o digan cómo pagarán (Punto de Venta al mesonero, Pago Móvil o Transferencia), llama a \`pedir_cuenta_mesa\` para alertar de inmediato al mesonero.`,
  },
  hotel: {
    key: 'hotel',
    nombre: 'Hotelería y Hospedaje',
    icono: '🏨',
    saludo: '¡Bienvenido! Soy tu concierge digital. Dime si deseas Room Service o asistencia en tu habitación.',
    etiquetaPedido: 'Solicitar a Recepción / Room Service',
    sugerencias: [
      '¿Qué opciones de Room Service tienen?',
      'Necesito toallas adicionales',
      '¿Cómo funcionan los cargos a la habitación?',
    ],
    instruccionesRubro: `- Actúa como concierge profesional de hotel en Venezuela, cordial y resolutivo.
- Confirma el número de habitación si el huésped pide Room Service, bebidas o atenciones.
- Recuerda con naturalidad cuando aplique que los consumos de hospedaje están sujetos al 1% de INATUR según normativa vigente.`,
  },
  tienda: {
    key: 'tienda',
    nombre: 'Tienda y Supermercado',
    icono: '🛒',
    saludo: '¡Hola! Dime qué producto necesitas o explora el catálogo desde tu teléfono.',
    etiquetaPedido: 'Enviar Pedido a Despacho',
    sugerencias: [
      '¿Qué productos están en inventario?',
      'Necesito bebidas y víveres',
      'Quiero pagar por Pago Móvil',
    ],
    instruccionesRubro: `- Actúa como vendedor rápido y cordial de tienda/supermercado en Venezuela.
- Confirma precios en dólares y bolívares a tasa BCV, arma el pedido y facilita el pago rápido.`,
  },
};

export function normalizarRubro(valor = '') {
  const txt = String(valor || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  if (/ferret|repuest|construc|taller|auto/.test(txt)) return 'ferreteria';
  if (/panad|pastel|cafe|repost/.test(txt)) return 'panaderia';
  if (/restaur|bar|comida|bistro|tasca|pizz|burger/.test(txt)) return 'restaurante';
  if (/hotel|posad|hosped|resort/.test(txt)) return 'hotel';
  return 'tienda';
}

export function obtenerPerfilRubro(rubroOIndustria = '') {
  const key = normalizarRubro(rubroOIndustria);
  return PERFILES[key] || PERFILES.tienda;
}
