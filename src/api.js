const BASE_URL = '/api';

function getTenantRif() {
  try {
    const inquilino = JSON.parse(sessionStorage.getItem('griskmon_inquilino') || '{}');
    return inquilino.rif || '';
  } catch { return ''; }
}

function getTenantHeaders() {
  const rif = getTenantRif();
  const u = JSON.parse(sessionStorage.getItem('griskmon_usuario_interno') || 'null');
  const inq = JSON.parse(sessionStorage.getItem('griskmon_inquilino') || 'null');
  const userId = u?.id || null;
  const userRol = u?.rol || (inq?.esAdmin ? 'Dueño' : null);
  const userCentro = u?.centro_costo || 'Global';
  const userNombre = u?.nombre_completo || inq?.nombre_empresa || '';

  return {
    'Content-Type': 'application/json',
    ...(rif ? { 'x-tenant-rif': rif } : {}),
    ...(userId ? { 'x-user-id': userId } : {}),
    ...(userRol ? { 'x-user-rol': userRol } : {}),
    ...(userCentro ? { 'x-user-centro': userCentro } : {}),
    ...(userNombre ? { 'x-user-nombre': userNombre } : {}),
  };
}

async function peticion(ruta, opciones = {}) {
  const headers = {
    ...getTenantHeaders(),
    ...opciones.headers,
  };
  const respuesta = await fetch(`${BASE_URL}${ruta}`, {
    ...opciones,
    headers,
  });

  if (!respuesta.ok) {
    const error = await respuesta.json().catch(() => ({ error: 'Error de red' }));
    throw new Error(error.error || 'Error del servidor');
  }

  return respuesta.json();
}

export const api = {
  tasas: {
    obtenerHoy:   () => peticion('/tasas/hoy'),
    registrar:    (datos) => peticion('/tasas', { method: 'POST', body: JSON.stringify(datos) }),
  },

  contribuyentes: {
    listar:       () => peticion('/contribuyentes'),
    buscarPorRif: (rif) => peticion(`/contribuyentes/buscar/${rif}`),
    crear:        (datos) => peticion('/contribuyentes', { method: 'POST', body: JSON.stringify(datos) }),
  },

  productos: {
    listar:         () => peticion('/productos'),
    porBarcode:     (codigo) => peticion(`/productos/barcode/${codigo}`),
    buscar:         (texto) => peticion(`/productos/buscar/${texto}`),
    crear:          (datos) => peticion('/productos', { method: 'POST', body: JSON.stringify(datos) }),
    actualizar:     (id, datos) => peticion(`/productos/${id}`, { method: 'PUT', body: JSON.stringify(datos) }),
    desactivar:     (id) => peticion(`/productos/${id}/desactivar`, { method: 'PATCH' }),
    lotes:          () => peticion('/productos/lotes'),
    crearLote:      (datos) => peticion('/productos/lotes', { method: 'POST', body: JSON.stringify(datos) }),
    reabastecimiento: () => peticion('/productos/reabastecimiento'),
  },

  ventas: {
    emitir:         (datos) => peticion('/ventas', { method: 'POST', body: JSON.stringify(datos) }),
    listar:         () => peticion('/ventas'),
    libro:          (mes, anio) => peticion(`/ventas/libro?mes=${mes || ''}&anio=${anio || ''}`),
    contingencia:   () => peticion('/ventas/contingencia'),
    documento:      (id) => peticion(`/ventas/documentos/${id}`),
  },

  notasCredito: {
    facturas:       () => peticion('/notas-credito/facturas'),
    listar:         () => peticion('/notas-credito'),
    crearNC:        (datos) => peticion('/notas-credito/credito', { method: 'POST', body: JSON.stringify(datos) }),
    crearND:        (datos) => peticion('/notas-credito/debito', { method: 'POST', body: JSON.stringify(datos) }),
  },

  cartera: {
    listar:         () => peticion('/cartera-financiera'),
    crear:          (datos) => peticion('/cartera-financiera', { method: 'POST', body: JSON.stringify(datos) }),
    abono:          (datos) => peticion('/cartera-financiera/abono', { method: 'POST', body: JSON.stringify(datos) }),
  },

  bancos: {
    cuentas:        () => peticion('/bancos/cuentas'),
    crearCuenta:    (datos) => peticion('/bancos/cuentas', { method: 'POST', body: JSON.stringify(datos) }),
    movimientos:    () => peticion('/bancos/movimientos'),
    crearMovimiento:(datos) => peticion('/bancos/movimientos', { method: 'POST', body: JSON.stringify(datos) }),
    conciliar:      (id) => peticion(`/bancos/movimientos/${id}/conciliar`, { method: 'PATCH' }),
  },

  turnos: {
    abrir:      (datos) => peticion('/turnos/abrir', { method: 'POST', body: JSON.stringify(datos) }),
    cerrar:     (id, datos) => peticion(`/turnos/${id}/cerrar`, { method: 'PATCH', body: JSON.stringify(datos) }),
    actual:     () => peticion('/turnos/actual'),
    historial:  (centro, desde, hasta) => peticion(`/turnos/historial?centro=${centro || ''}&desde=${desde || ''}&hasta=${hasta || ''}`),
  },

  admin: {
    suscriptores:     () => fetch(`${BASE_URL}/admin/suscriptores`).then(r => r.json()),
    crearSuscriptor:  (datos) => fetch(`${BASE_URL}/admin/suscriptores`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(datos)
    }).then(r => { if(!r.ok) return r.json().then(e => { throw new Error(e.error) }); return r.json(); }),
    handshake:        (datos) => fetch(`${BASE_URL}/admin/suscriptores/handshake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(datos)
    }).then(r => r.json()),
    onboarding:       (datos) => fetch(`${BASE_URL}/admin/suscriptores/onboarding`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(datos)
    }).then(r => r.json()),
    actualizarSuscriptor: (rif, datos) => peticion(`/admin/suscriptores/${rif}`, {
      method: 'PUT',
      body: JSON.stringify(datos)
    }),
  },
  
  auditoria: {
    listar:           () => peticion('/auditoria-fiscal'),
  },
  
  hoteleria: {
    habitaciones:    () => peticion('/hoteleria/habitaciones'),
    crearHabitacion: (datos) => peticion('/hoteleria/habitaciones', { method: 'POST', body: JSON.stringify(datos) }),
    cambiarEstado:   (id, estado) => peticion(`/hoteleria/habitaciones/${id}/estado`, { method: 'PATCH', body: JSON.stringify({ estado }) }),
    reservas:        () => peticion('/hoteleria/reservas'),
    crearReserva:    (datos) => peticion('/hoteleria/reservas', { method: 'POST', body: JSON.stringify(datos) }),
    folios:          (id) => peticion(`/hoteleria/reservas/${id}/folios`),
    crearFolio:      (id, datos) => peticion(`/hoteleria/reservas/${id}/folios`, { method: 'POST', body: JSON.stringify(datos) }),
    checkout:        (id) => peticion(`/hoteleria/reservas/${id}/checkout`, { method: 'POST' }),
    libroHuespedes:  () => peticion('/hoteleria/libro-huespedes'),
  },

  barrack: {
    puestos:         () => peticion('/barrack/puestos'),
    crearMesasDemo:  () => peticion('/barrack/puestos/demo', { method: 'POST' }),
    crearPuesto:     (datos) => peticion('/barrack/puestos', { method: 'POST', body: JSON.stringify(datos) }),
    rotarPin:        (id) => peticion(`/barrack/puestos/${id}/rotar-pin`, { method: 'POST' }),
    deliveries:      () => peticion('/barrack/deliveries'),
    comandaActiva:   (id) => peticion(`/barrack/puestos/${id}/comanda-activa`),
    crearComanda:    (datos) => peticion('/barrack/comandas', { method: 'POST', body: JSON.stringify(datos) }),
    agregarItems:    (id, datos) => peticion(`/barrack/comandas/${id}/items`, { method: 'POST', body: JSON.stringify(datos) }),
    pedidosCocina:   () => peticion('/barrack/pedidos-cocina'),
    cambiarCocina:   (id, estado_cocina) => peticion(`/barrack/items-comanda/${id}/cocina`, { method: 'PATCH', body: JSON.stringify({ estado_cocina }) }),
    pedirCuenta:     (id) => peticion(`/barrack/comandas/${id}/pedir-cuenta`, { method: 'POST' }),
    cerrarComanda:   (id) => peticion(`/barrack/comandas/${id}/cerrar`, { method: 'POST' }),
  },

  agentePublico: {
    hostLan:         () => fetch(`${BASE_URL}/public/agente/host-lan`).then(r => r.json()),
  },

  usuarios: {
    listar:          () => peticion('/usuarios'),
    crear:           (datos) => peticion('/usuarios', { method: 'POST', body: JSON.stringify(datos) }),
    actualizar:      (id, datos) => peticion(`/usuarios/${id}`, { method: 'PUT', body: JSON.stringify(datos) }),
    cambiarEstado:   (id, activo) => peticion(`/usuarios/${id}/estado`, { method: 'PATCH', body: JSON.stringify({ activo }) }),
  },

  quiosco: {
    chat:               (datos) => peticion('/quiosco/chat', { method: 'POST', body: JSON.stringify(datos) }),
    analizarMuestra:    (datos) => peticion('/quiosco/analizar-muestra', { method: 'POST', body: JSON.stringify(datos) }),
    validarCapture:     (datos) => peticion('/quiosco/validar-capture', { method: 'POST', body: JSON.stringify(datos) }),
    despachos:          () => peticion('/quiosco/despachos'),
    crearDespacho:      (datos) => peticion('/quiosco/despacho', { method: 'POST', body: JSON.stringify(datos) }),
    actualizarDespacho: (id, estado) => peticion(`/quiosco/despacho/${id}`, { method: 'PATCH', body: JSON.stringify({ estado }) }),
    rostros:            () => peticion('/quiosco/rostros'),
    guardarRostro:      (datos) => peticion('/quiosco/rostros', { method: 'POST', body: JSON.stringify(datos) }),
    accesoInterno:      (datos) => peticion('/quiosco/acceso-interno', { method: 'POST', body: JSON.stringify(datos) }),
    accesoFacial:       (datos) => peticion('/quiosco/acceso-facial', { method: 'POST', body: JSON.stringify(datos) }),
    habilidades:        () => peticion('/quiosco/habilidades'),
    crearHabilidad:     (datos) => peticion('/quiosco/habilidades', { method: 'POST', body: JSON.stringify(datos) }),
    actualizarHabilidad:(id, datos) => peticion(`/quiosco/habilidades/${id}`, { method: 'PATCH', body: JSON.stringify(datos) }),
  }
};
