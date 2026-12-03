import React, { useState, useEffect, useCallback, useRef } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { api } from '../api';
import { useApp } from '../context/useApp';
import { socket } from '../socket';
import toast from 'react-hot-toast';

export default function BarRack({ onIrA }) {
  const { tasaBCV, usuario, inquilino } = useApp();

  const [puestos, setPuestos] = useState([]);
  const [productos, setProductos] = useState([]);
  const [contribuyentes, setContribuyentes] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [lanHost, setLanHost] = useState(window.location.hostname);

  const [puestoSeleccionado, setPuestoSeleccionado] = useState(null);
  const [comandaActiva, setComandaActiva] = useState(null);
  const puestoSelRef = useRef(null);
  puestoSelRef.current = puestoSeleccionado;

  const [modalApertura, setModalApertura] = useState(false);
  const [modalComanda, setModalComanda] = useState(false);
  const [modalQrMesa, setModalQrMesa] = useState(null);
  const [modalQrDelivery, setModalQrDelivery] = useState(false);
  const [deliveries, setDeliveries] = useState([]);
  const [despachandoDeliveryId, setDespachandoDeliveryId] = useState(null);
  const [serviciosPendientes, setServiciosPendientes] = useState({});

  const [fApertura, setFApertura] = useState({ id_cliente: '', mesero: '', nota_general: '' });
  const [carrito, setCarrito] = useState([]);
  const [busquedaPlato, setBusquedaPlato] = useState('');
  const [categoriaFiltrada, setCategoriaFiltrada] = useState('Todos');
  const [metodoFactura, setMetodoFactura] = useState('Punto de Venta');
  const [cobrando, setCobrando] = useState(false);

  const refrescarSoloEstados = useCallback(async () => {
    try {
      const [pts, dlvs] = await Promise.all([
        api.barrack.puestos().catch(() => []),
        api.barrack.deliveries().catch(() => []),
      ]);
      setPuestos(pts || []);
      setDeliveries(dlvs || []);
      const sel = puestoSelRef.current;
      if (sel) {
        const actualizado = (pts || []).find(p => p.id === sel.id);
        if (actualizado) setPuestoSeleccionado(actualizado);
        const com = await api.barrack.comandaActiva(sel.id).catch(() => null);
        setComandaActiva(com);
      }
    } catch {
      // Silencioso en polling
    }
  }, []);

  const cargarDatos = useCallback(async () => {
    try {
      setCargando(true);
      const [pts, dlvs, prods, cont, lan] = await Promise.all([
        api.barrack.puestos().catch(() => []),
        api.barrack.deliveries().catch(() => []),
        api.productos.listar().catch(() => []),
        api.contribuyentes.listar().catch(() => []),
        api.agentePublico.hostLan().catch(() => ({ lanIp: window.location.hostname })),
      ]);

      setPuestos(pts || []);
      setDeliveries(dlvs || []);
      setProductos(prods || []);
      setContribuyentes(cont || []);
      if (lan?.lanIp && window.location.hostname === 'localhost') {
        setLanHost(lan.lanIp);
      }
    } catch {
      toast.error('Error al cargar datos del salón.');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargarDatos();

    const onMesaEvt = () => refrescarSoloEstados();
    const onNuevaComanda = (data) => {
      toast(`🍽️ Nueva orden recibida${data?.mesa ? ` · ${data.mesa}` : ''}`, { icon: '🔥' });
      refrescarSoloEstados();
    };
    const onNuevoDelivery = (data) => {
      toast(`🛵 Nuevo pedido ${data?.tipo_servicio || 'Online'} · ${data?.cliente_nombre || 'Cliente'}`, {
        icon: '🛵',
        duration: 7000,
      });
      refrescarSoloEstados();
    };
    const onSolicitaPago = (data) => {
      const esPos = /punto/i.test(data?.metodo_pago || '');
      toast(
        esPos
          ? `💳 ${data?.mesa || 'Mesa'} solicita POS al mesonero`
          : `📱 ${data?.mesa || 'Mesa'} envió comprobante (${data?.pago_estado || 'Validar'})`,
        { icon: esPos ? '💳' : '🧾', duration: 6000 }
      );
      refrescarSoloEstados();
    };
    const onSolicitaServicio = (data) => {
      if (!data?.id_puesto || !data?.solicitud) return;
      toast(`🛎️ ${data.mesa || 'Mesa'} pidió agregado al servicio: ${data.solicitud}`, {
        icon: '🛎️',
        duration: 6000,
      });
      setServiciosPendientes(prev => {
        const actuales = prev[data.id_puesto] || [];
        return {
          ...prev,
          [data.id_puesto]: [
            ...actuales,
            { id: `${Date.now()}-${Math.random()}`, solicitud: data.solicitud, detalles: data.detalles || null, hora: data.hora },
          ],
        };
      });
    };

    socket.on('nueva_comanda_item', onNuevaComanda);
    socket.on('nuevo_delivery', onNuevoDelivery);
    socket.on('cambio_estado_cocina', onMesaEvt);
    socket.on('mesa_actualizada', onMesaEvt);
    socket.on('mesa_solicita_pago', onSolicitaPago);
    socket.on('mesa_solicita_servicio', onSolicitaServicio);

    const interval = setInterval(refrescarSoloEstados, 6000);
    return () => {
      socket.off('nueva_comanda_item', onNuevaComanda);
      socket.off('nuevo_delivery', onNuevoDelivery);
      socket.off('cambio_estado_cocina', onMesaEvt);
      socket.off('mesa_actualizada', onMesaEvt);
      socket.off('mesa_solicita_pago', onSolicitaPago);
      socket.off('mesa_solicita_servicio', onSolicitaServicio);
      clearInterval(interval);
    };
  }, [cargarDatos, refrescarSoloEstados]);

  const handleSeleccionarPuesto = async (puesto) => {
    setPuestoSeleccionado(puesto);
    setComandaActiva(null);
    setCarrito([]);
    if (puesto.pago_solicitado_metodo) {
      setMetodoFactura(puesto.pago_solicitado_metodo);
    }

    if (puesto.estado !== 'Libre') {
      const com = await api.barrack.comandaActiva(puesto.id).catch(() => null);
      setComandaActiva(com);
      if (com?.pago_solicitado_metodo) setMetodoFactura(com.pago_solicitado_metodo);
    }
  };

  const crearMesasDemo = async () => {
    try {
      await api.barrack.crearMesasDemo();
      toast.success('4 mesas de salón creadas');
      cargarDatos();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleAbrirMesaClick = () => {
    setFApertura({ id_cliente: '', mesero: usuario?.nombre || 'Mesonero Central', nota_general: '' });
    setModalApertura(true);
  };

  const handleAbrirMesaSubmit = async (e) => {
    e.preventDefault();
    try {
      await api.barrack.crearComanda({
        id_puesto: puestoSeleccionado.id,
        id_cliente: fApertura.id_cliente || null,
        mesero: fApertura.mesero,
        nota_general: fApertura.nota_general,
      });
      toast.success(`Mesa ${puestoSeleccionado.numero} Abierta.`);
      setModalApertura(false);
      await refrescarSoloEstados();
      const com = await api.barrack.comandaActiva(puestoSeleccionado.id).catch(() => null);
      setComandaActiva(com);
    } catch (err) {
      toast.error(err.message || 'Error al abrir mesa.');
    }
  };

  const handleAgregarAlCarrito = (prod) => {
    const yaExisteIdx = carrito.findIndex(c => c.producto.id === prod.id);
    if (yaExisteIdx >= 0) {
      const nCart = [...carrito];
      nCart[yaExisteIdx].cantidad += 1;
      setCarrito(nCart);
    } else {
      setCarrito([...carrito, { producto: prod, cantidad: 1, nota_item: '' }]);
    }
    toast.success(`${prod.nombre_producto} agregado.`);
  };

  const handleRemoverDelCarrito = (idx) => {
    const nCart = [...carrito];
    nCart.splice(idx, 1);
    setCarrito(nCart);
  };

  const handleCarritoCantidad = (idx, cant) => {
    const nCart = [...carrito];
    nCart[idx].cantidad = Math.max(1, parseInt(cant || 1, 10));
    setCarrito(nCart);
  };

  const handleCarritoNota = (idx, nota) => {
    const nCart = [...carrito];
    nCart[idx].nota_item = nota;
    setCarrito(nCart);
  };

  const handleEnviarComandaCocina = async () => {
    if (carrito.length === 0) {
      toast.error('La comanda está vacía.');
      return;
    }
    try {
      await api.barrack.agregarItems(comandaActiva.id, {
        items: carrito.map(c => ({
          id_producto: c.producto.id,
          cantidad: c.cantidad,
          nota_item: c.nota_item,
        })),
      });
      toast.success('Orden enviada a Cocina/Bar exitosamente.');
      setModalComanda(false);
      setCarrito([]);
      refrescarSoloEstados();
    } catch (err) {
      toast.error(err.message || 'Error al enviar orden.');
    }
  };

  const marcarItemEntregado = async (itemId) => {
    try {
      await api.barrack.cambiarCocina(itemId, 'Entregado');
      toast.success('Plato entregado en mesa ✓');
      refrescarSoloEstados();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handlePedirCuenta = async () => {
    if (!comandaActiva) return;
    try {
      await api.barrack.pedirCuenta(comandaActiva.id);
      toast.success('Estado cambiado a Cuenta Pedida.');
      refrescarSoloEstados();
    } catch (err) {
      toast.error(err.message || 'Error al solicitar cuenta.');
    }
  };

  const handleFacturarCerrar = async () => {
    if (!comandaActiva || cobrando) return;
    setCobrando(true);
    try {
      // Emitir factura fiscal si hay ítems en la mesa
      const itemsAgrupados = [];
      for (const item of (comandaActiva.items || [])) {
        const existe = itemsAgrupados.find(x => x.id_producto === item.id_producto);
        if (existe) existe.cantidad += Number(item.cantidad);
        else itemsAgrupados.push({ id_producto: item.id_producto, cantidad: Number(item.cantidad) });
      }

      if (itemsAgrupados.length > 0) {
        await api.ventas.emitir({
          id_cliente: comandaActiva.id_cliente || null,
          rif_cliente_manual: comandaActiva.rif || 'V-00000000',
          razon_social_manual: comandaActiva.razon_social || `MESA ${puestoSeleccionado?.numero || ''}`.trim(),
          metodo_pago: metodoFactura || comandaActiva.pago_solicitado_metodo || 'Punto de Venta',
          vendedor_asignado: comandaActiva.mesero || 'Salón',
          items: itemsAgrupados,
        });
      }

      await api.barrack.cerrarComanda(comandaActiva.id);
      toast.success('✅ Pago validado, factura emitida y mesa liberada.');
      setPuestoSeleccionado(null);
      setComandaActiva(null);
      cargarDatos();
    } catch (err) {
      toast.error(err.message || 'Error al cobrar y liberar mesa.');
    } finally {
      setCobrando(false);
    }
  };

  const getBadgeCocina = (estado) => {
    switch (estado) {
      case 'Pendiente':
        return <span className="bg-slate-100 text-slate-500 border border-slate-200 px-2 py-0.5 rounded text-[8px] font-black uppercase">PENDIENTE ⏳</span>;
      case 'En Preparacion':
        return <span className="bg-amber-50 text-amber-600 border border-amber-200 px-2 py-0.5 rounded text-[8px] font-black uppercase animate-pulse">PREPARANDO 🔥</span>;
      case 'Listo':
        return <span className="bg-emerald-50 text-emerald-600 border border-emerald-200 px-2 py-0.5 rounded text-[8px] font-black uppercase">LISTO 🛎</span>;
      case 'Entregado':
        return <span className="bg-sky-50 text-sky-600 border border-sky-200 px-2 py-0.5 rounded text-[8px] font-black uppercase">ENTREGADO ✓</span>;
      default:
        return null;
    }
  };

  const construirUrlQrMesa = (puesto) => {
    const port = window.location.port ? `:${window.location.port}` : '';
    const origin = `${window.location.protocol}//${lanHost}${port}`;
    const q = new URLSearchParams({
      agente: '1',
      rif: inquilino?.rif || '',
      puesto: puesto.id,
      mesa: `${puesto.tipo} ${puesto.numero}`,
      ...(puesto.token_sesion ? { t: puesto.token_sesion } : {}),
    });
    return `${origin}/?${q.toString()}`;
  };

  const construirUrlQrDelivery = () => {
    const port = window.location.port ? `:${window.location.port}` : '';
    const origin = `${window.location.protocol}//${lanHost}${port}`;
    const q = new URLSearchParams({
      agente: '1',
      rif: inquilino?.rif || '',
      modo: 'delivery',
    });
    return `${origin}/?${q.toString()}`;
  };

  const rotarPinMesa = async (puesto) => {
    try {
      const res = await api.barrack.rotarPin(puesto.id);
      toast.success(`🔐 Nuevo PIN para ${puesto.tipo} ${puesto.numero}: ${res.pin_mesa}`);
      setPuestos(prev => prev.map(p => (p.id === puesto.id ? { ...p, token_sesion: res.token_sesion, pin_mesa: res.pin_mesa } : p)));
      if (puestoSeleccionado?.id === puesto.id) {
        setPuestoSeleccionado(prev => ({ ...prev, token_sesion: res.token_sesion, pin_mesa: res.pin_mesa }));
      }
      if (modalQrMesa?.id === puesto.id) {
        setModalQrMesa(prev => ({ ...prev, token_sesion: res.token_sesion, pin_mesa: res.pin_mesa }));
      }
    } catch (err) {
      toast.error(err.message || 'No se pudo rotar el PIN');
    }
  };

  const despacharDelivery = async (orden) => {
    setDespachandoDeliveryId(orden.id);
    try {
      const itemsAgrupados = [];
      for (const item of (orden.items || [])) {
        const existe = itemsAgrupados.find(x => x.id_producto === item.id_producto);
        if (existe) existe.cantidad += Number(item.cantidad);
        else itemsAgrupados.push({ id_producto: item.id_producto, cantidad: Number(item.cantidad) });
      }
      if (itemsAgrupados.length > 0) {
        await api.ventas.emitir({
          rif_cliente_manual: 'V-00000000',
          razon_social_manual: `${orden.tipo_servicio || 'Delivery'} · ${orden.cliente_nombre || 'Cliente Online'}`,
          metodo_pago: orden.pago_solicitado_metodo || 'Pago Movil',
          vendedor_asignado: orden.tipo_servicio || 'Delivery Online',
          items: itemsAgrupados,
        });
      }
      await api.barrack.cerrarComanda(orden.id);
      toast.success(`✅ ${orden.tipo_servicio} facturado y despachado`);
      refrescarSoloEstados();
    } catch (err) {
      toast.error(err.message || 'Error al facturar pedido online');
    } finally {
      setDespachandoDeliveryId(null);
    }
  };

  const limpiarServiciosMesa = (puestoId) => {
    setServiciosPendientes(prev => {
      const next = { ...prev };
      delete next[puestoId];
      return next;
    });
    toast.success('Solicitud de servicio atendida ✓');
  };

  if (cargando) {
    return (
      <div className="p-12 text-center text-slate-500 font-bold uppercase tracking-widest animate-pulse">
        Cargando salón de mesas y rack de comandas...
      </div>
    );
  }

  const platosFiltrados = productos.filter(p => {
    const matchesSearch = p.nombre_producto.toLowerCase().includes(busquedaPlato.toLowerCase());
    const matchesCat = categoriaFiltrada === 'Todos' || p.categoria === categoriaFiltrada;
    return matchesSearch && matchesCat;
  });

  const categorias = ['Todos', ...new Set(productos.map(p => p.categoria))];

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">🍽 Salón &amp; Barra de Pedidos</h1>
          <p className="text-xs text-slate-500 font-bold uppercase tracking-widest mt-1">
            Mesas en vivo · Pedidos QR por mesa · Cocina KDS y validación de pagos
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setModalQrDelivery(true)}
            className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2.5 rounded-xl text-xs font-black transition-all shadow-md flex items-center gap-2"
          >
            🛵 QR Delivery / Retiro
          </button>
          <button
            onClick={() => onIrA('puestos_config')}
            className="bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2"
          >
            🛠 Configurar Mesas
          </button>
          <button
            onClick={() => onIrA('cocina')}
            className="bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md flex items-center gap-2"
          >
            👨‍🍳 Ir a Panel Cocina (KDS)
          </button>
        </div>
      </div>

      {/* Rack de Plano del Salón */}
      <div className="flex flex-col lg:flex-row gap-8 items-start">
        <div className="flex-1 space-y-6 w-full">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-6">
              <h3 className="text-xs font-black text-slate-900 uppercase tracking-widest">📌 Plano de Salón Interactivo</h3>
              <span className="text-[11px] font-bold text-slate-400">{puestos.length} puestos activos</span>
            </div>

            {puestos.length === 0 ? (
              <div className="py-12 text-center space-y-4">
                <p className="text-sm text-slate-500 font-semibold">
                  No hay mesas configuradas en este restaurante todavía.
                </p>
                <button
                  onClick={crearMesasDemo}
                  className="bg-sky-600 hover:bg-sky-500 text-white px-5 py-3 rounded-2xl text-xs font-black uppercase tracking-wider shadow-md"
                >
                  ✨ Crear 4 Mesas Demo
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
                {puestos.map(puesto => {
                  const esCuentaPedida = puesto.estado === 'Cuenta Pedida';
                  const esOcupada = puesto.estado === 'Ocupado';
                  const listos = Number(puesto.items_listos || 0);
                  const cocina = Number(puesto.items_pendientes || 0) + Number(puesto.items_preparando || 0);

                  return (
                    <button
                      key={puesto.id}
                      onClick={() => handleSeleccionarPuesto(puesto)}
                      className={`border-2 rounded-3xl p-5 text-left flex flex-col justify-between min-h-[154px] transition-all hover:scale-[1.02] ${
                        puestoSeleccionado?.id === puesto.id ? 'ring-2 ring-slate-900' : ''
                      } ${
                        esCuentaPedida
                          ? 'border-sky-400 bg-sky-50/70 text-sky-900'
                          : esOcupada
                          ? 'border-rose-200 bg-rose-50/30 text-rose-900'
                          : 'border-slate-200 bg-slate-50/40 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <div className="flex justify-between items-start w-full gap-2">
                        <span className="font-mono text-[10px] font-black uppercase bg-white border border-slate-200 px-2 py-0.5 rounded-md shadow-sm">
                          {puesto.tipo} {puesto.numero}
                        </span>
                        <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full border ${
                          esCuentaPedida
                            ? 'bg-sky-100 border-sky-300 text-sky-800 animate-pulse'
                            : esOcupada
                            ? 'bg-rose-100 border-rose-200 text-rose-700'
                            : 'bg-slate-200 border-slate-300 text-slate-600'
                        }`}>
                          {puesto.estado}
                        </span>
                      </div>

                      {/* Badges en tiempo real para el mesonero */}
                      <div className="flex flex-wrap gap-1 my-2">
                        {listos > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500 text-white text-[9px] font-black animate-pulse">
                            🛎️ {listos} Listo{listos > 1 ? 's' : ''}
                          </span>
                        )}
                        {cocina > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[9px] font-bold">
                            🔥 {cocina} Cocina
                          </span>
                        )}
                        {puesto.pago_solicitado_metodo && (
                          <span className="px-2 py-0.5 rounded-full bg-sky-600 text-white text-[9px] font-black">
                            {/punto/i.test(puesto.pago_solicitado_metodo) ? '💳 Pide POS' : `📱 ${puesto.pago_solicitado_metodo}`}
                          </span>
                        )}
                        {(serviciosPendientes[puesto.id] || []).length > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-500 text-white text-[9px] font-black animate-pulse">
                            🛎️ {serviciosPendientes[puesto.id].map(s => s.solicitud).slice(-2).join(', ')}
                          </span>
                        )}
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[11px] font-bold text-slate-500">
                            {Number(puesto.total_usd || 0) > 0 ? `$${Number(puesto.total_usd).toFixed(2)} · ` : ''}
                            {puesto.capacidad} PAX
                          </p>
                          {puesto.pin_mesa && (
                            <span className="font-mono text-[9px] font-black text-slate-500 bg-white border border-slate-200 px-1.5 py-0.5 rounded">
                              PIN {puesto.pin_mesa}
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] font-semibold text-slate-400 italic">{puesto.zona}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Pedidos Online (Delivery / Retiro en Local) pre-pagados */}
          <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="text-xs font-black text-slate-900 uppercase tracking-widest">
                🛵 Pedidos Online (Delivery / Retiro Pre-Pagado)
              </h3>
              <span className="text-[11px] font-bold text-slate-400">{deliveries.length} activos</span>
            </div>

            {deliveries.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center italic">
                Sin pedidos Delivery o Retiro en curso. Comparte el botón &ldquo;🛵 QR Delivery / Retiro&rdquo; para recibir órdenes pagadas fuera del local.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {deliveries.map(ord => (
                  <div key={ord.id} className="p-4 rounded-2xl border border-emerald-200 bg-emerald-50/30 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[9px] font-black uppercase">
                          {ord.tipo_servicio === 'Retiro' ? '🛍️ Retiro en Local' : '🛵 Delivery'}
                        </span>
                        <h4 className="text-sm font-black text-slate-900 mt-1">{ord.cliente_nombre}</h4>
                        <p className="text-[11px] font-mono text-slate-600">{ord.cliente_telefono}</p>
                      </div>
                      <div className="text-right">
                        <div className="text-sm font-black text-emerald-700">${Number(ord.total_usd || 0).toFixed(2)}</div>
                        <div className="text-[10px] font-mono text-slate-500">
                          Ref: {ord.pago_referencia || 'Validado'}
                        </div>
                      </div>
                    </div>

                    {ord.direccion_entrega && (
                      <p className="text-[11px] text-slate-600 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5">
                        📍 {ord.direccion_entrega}
                      </p>
                    )}

                    <div className="space-y-1 text-xs">
                      {(ord.items || []).map(it => (
                        <div key={it.id} className="flex items-center justify-between gap-2">
                          <span className="truncate text-slate-800 font-semibold">
                            {it.cantidad}x {it.nombre_producto}
                            {it.nota_item ? <em className="text-amber-700"> ({it.nota_item})</em> : null}
                          </span>
                          {getBadgeCocina(it.estado_cocina)}
                        </div>
                      ))}
                    </div>

                    <button
                      onClick={() => despacharDelivery(ord)}
                      disabled={despachandoDeliveryId === ord.id}
                      className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black uppercase disabled:opacity-50"
                    >
                      {despachandoDeliveryId === ord.id ? 'Facturando...' : '✅ Facturar y Despachar'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Panel lateral: Comanda Activa y QR de Mesa */}
        {puestoSeleccionado && (
          <div className="w-full lg:w-96 bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-5 flex flex-col justify-between shrink-0 animate-fadeIn">
            <div>
              <div className="flex justify-between items-center border-b border-slate-100 pb-3 gap-2">
                <div>
                  <h3 className="text-lg font-black text-slate-950">{puestoSeleccionado.tipo} {puestoSeleccionado.numero}</h3>
                  <p className="text-[9px] text-slate-400 font-bold uppercase">{puestoSeleccionado.zona}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => rotarPinMesa(puestoSeleccionado)}
                    title="Invalidar QR anterior y generar nuevo PIN"
                    className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold"
                  >
                    🔄
                  </button>
                  <button
                    onClick={() => setModalQrMesa(puestoSeleccionado)}
                    className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold"
                  >
                    📱 QR Mesa
                  </button>
                </div>
              </div>

              {puestoSeleccionado.pin_mesa && (
                <div className="mt-3 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
                  <span className="text-[10px] font-black uppercase text-slate-500">PIN Sesión Actual:</span>
                  <span className="font-mono font-black text-slate-900 tracking-widest">{puestoSeleccionado.pin_mesa}</span>
                </div>
              )}

              {(serviciosPendientes[puestoSeleccionado.id] || []).length > 0 && (
                <div className="mt-4 p-3 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-wider text-amber-800">Agregados al servicio</p>
                    <p className="font-bold text-amber-950">
                      {serviciosPendientes[puestoSeleccionado.id].map(s => s.solicitud).join(' · ')}
                    </p>
                  </div>
                  <button
                    onClick={() => limpiarServiciosMesa(puestoSeleccionado.id)}
                    className="shrink-0 px-2.5 py-1 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-black"
                  >
                    ✓ Atendido
                  </button>
                </div>
              )}

              {puestoSeleccionado.estado === 'Libre' && (
                <div className="py-6 text-center space-y-4">
                  <p className="text-xs text-slate-500 font-semibold">
                    Mesa libre. Los clientes pueden abrirla escaneando su QR o puedes abrirla manualmente aquí:
                  </p>
                  <button
                    onClick={handleAbrirMesaClick}
                    className="w-full bg-slate-900 hover:bg-slate-800 text-white font-black text-xs py-3 rounded-2xl uppercase transition-all shadow-md"
                  >
                    🔑 Abrir Mesa / Barra
                  </button>
                </div>
              )}

              {puestoSeleccionado.estado !== 'Libre' && comandaActiva && (
                <div className="space-y-5 pt-4">
                  <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 text-xs space-y-1">
                    <div className="flex justify-between font-bold">
                      <span className="text-slate-400">Atiende:</span>
                      <span className="text-slate-900">{comandaActiva.mesero}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Apertura:</span>
                      <span className="text-slate-900 font-mono">{new Date(comandaActiva.abierta_el).toLocaleTimeString('es-VE')}</span>
                    </div>
                    {comandaActiva.pago_solicitado_metodo && (
                      <div className="pt-2 border-t border-slate-200 mt-2 flex justify-between font-bold text-sky-700">
                        <span>Pago solicitado:</span>
                        <span>{comandaActiva.pago_solicitado_metodo}</span>
                      </div>
                    )}
                    {comandaActiva.pago_referencia && (
                      <div className="flex justify-between font-mono text-[11px] text-emerald-700">
                        <span>Ref. Capture:</span>
                        <span>{comandaActiva.pago_referencia} ({comandaActiva.pago_estado})</span>
                      </div>
                    )}
                  </div>

                  {/* Listado de Platos */}
                  <div className="space-y-3">
                    <div className="flex justify-between items-center">
                      <h4 className="text-[10px] font-black text-slate-900 uppercase tracking-widest">Platos &amp; Bebidas</h4>
                      <button
                        onClick={() => { setCarrito([]); setModalComanda(true); }}
                        className="text-[10px] font-black text-sky-600 uppercase hover:underline"
                      >
                        ➕ Comandar Platos
                      </button>
                    </div>

                    <div className="divide-y divide-slate-100 overflow-y-auto max-h-56 px-2 border border-slate-100 rounded-xl">
                      {comandaActiva.items?.length === 0 ? (
                        <p className="text-center py-6 text-xs text-slate-400 italic">Mesa sin platos cargados.</p>
                      ) : (
                        comandaActiva.items?.map(item => (
                          <div key={item.id} className="py-2.5 flex justify-between items-center gap-2 text-xs">
                            <div className="space-y-1 min-w-0">
                              <div className="font-bold text-slate-900 truncate">
                                {item.nombre_producto} <span className="text-sky-600 font-mono">x{item.cantidad}</span>
                              </div>
                              {item.nota_item && <p className="text-[9px] text-amber-600 italic">&ldquo;{item.nota_item}&rdquo;</p>}
                              <div className="flex items-center gap-1.5">
                                {getBadgeCocina(item.estado_cocina)}
                                {item.estado_cocina === 'Listo' && (
                                  <button
                                    onClick={() => marcarItemEntregado(item.id)}
                                    className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[9px] font-black"
                                  >
                                    ✓ Entregado
                                  </button>
                                )}
                              </div>
                            </div>
                            <span className="font-mono font-bold text-slate-800 shrink-0">${(parseFloat(item.precio_unitario_usd) * item.cantidad).toFixed(2)}</span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Totales */}
                  <div className="bg-slate-50 border-t-2 border-dashed border-slate-200 p-4 rounded-2xl text-xs space-y-1">
                    <div className="flex justify-between font-black text-slate-900 text-sm">
                      <span>Total Consumos USD:</span>
                      <span className="font-mono">
                        ${comandaActiva.items?.reduce((acc, i) => acc + (parseFloat(i.precio_unitario_usd) * i.cantidad), 0).toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between font-mono text-[10px] text-slate-500">
                      <span>Total Consumos VES:</span>
                      <span>
                        {(comandaActiva.items?.reduce((acc, i) => acc + (parseFloat(i.precio_unitario_usd) * i.cantidad), 0) * tasaBCV).toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs.
                      </span>
                    </div>
                  </div>

                  {/* Validación de Pago / Acciones */}
                  <div className="space-y-2 pt-2">
                    <select
                      value={metodoFactura}
                      onChange={e => setMetodoFactura(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold"
                    >
                      <option value="Punto de Venta">Punto de Venta (POS)</option>
                      <option value="Pago Movil">Pago Móvil</option>
                      <option value="Transferencia">Transferencia</option>
                      <option value="Efectivo Bs">Efectivo Bs.</option>
                      <option value="Divisas">Divisas (+3% IGTF)</option>
                    </select>

                    {puestoSeleccionado.estado === 'Ocupado' && (
                      <button
                        onClick={handlePedirCuenta}
                        className="w-full bg-sky-600 hover:bg-sky-500 text-white font-black text-xs py-3 rounded-2xl uppercase transition-all shadow-md"
                      >
                        🧾 Marcar Cuenta Pedida
                      </button>
                    )}

                    <button
                      onClick={handleFacturarCerrar}
                      disabled={cobrando}
                      className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs py-3 rounded-2xl uppercase transition-all shadow-md disabled:opacity-50"
                    >
                      {cobrando ? 'Emitiendo factura...' : '✅ Validar Pago, Facturar y Liberar Mesa'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Modal QR de Mesa */}
      {modalQrMesa && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 backdrop-blur-sm p-4" onClick={() => setModalQrMesa(null)}>
          <div onClick={e => e.stopPropagation()} className="bg-white border border-slate-200 rounded-3xl w-full max-w-sm p-6 text-center space-y-4 shadow-2xl">
            <h3 className="text-sm font-black uppercase tracking-wider text-slate-900">
              📱 QR {modalQrMesa.tipo} {modalQrMesa.numero}
            </h3>
            <p className="text-xs text-slate-500">
              QR con token de sesión vigente (se invalida automáticamente al liberar la mesa para evitar pedidos desde fuera).
            </p>
            {modalQrMesa.pin_mesa && (
              <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-slate-100 border border-slate-200 text-xs font-black text-slate-900">
                <span>PIN Mesa:</span>
                <span className="font-mono text-sky-600 tracking-widest">{modalQrMesa.pin_mesa}</span>
              </div>
            )}
            <div className="inline-block bg-white p-4 rounded-2xl border border-slate-200 shadow-inner">
              <QRCodeSVG value={construirUrlQrMesa(modalQrMesa)} size={200} />
            </div>
            <p className="text-[10px] font-mono text-slate-400 break-all bg-slate-50 p-2 rounded-xl">
              {construirUrlQrMesa(modalQrMesa)}
            </p>
            <div className="flex gap-2">
              <a
                href={construirUrlQrMesa(modalQrMesa)}
                target="_blank"
                rel="noreferrer"
                className="flex-1 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-black"
              >
                🔗 Abrir Vista Móvil
              </a>
              <button
                onClick={() => rotarPinMesa(modalQrMesa)}
                className="px-3 py-2.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-800 text-xs font-black"
              >
                🔄 Rotar PIN
              </button>
              <button
                onClick={() => setModalQrMesa(null)}
                className="px-3 py-2.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal QR Público de Delivery / Retiro en Local */}
      {modalQrDelivery && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 backdrop-blur-sm p-4" onClick={() => setModalQrDelivery(false)}>
          <div onClick={e => e.stopPropagation()} className="bg-white border border-slate-200 rounded-3xl w-full max-w-sm p-6 text-center space-y-4 shadow-2xl">
            <h3 className="text-sm font-black uppercase tracking-wider text-emerald-700">
              🛵 QR Delivery &amp; Retiro en Local
            </h3>
            <p className="text-xs text-slate-500">
              Enlace seguro para clientes fuera del local o en redes sociales: muestra la carta estilo Delivery y exige pago previo validado antes de enviar a Cocina.
            </p>
            <div className="inline-block bg-white p-4 rounded-2xl border border-slate-200 shadow-inner">
              <QRCodeSVG value={construirUrlQrDelivery()} size={200} />
            </div>
            <p className="text-[10px] font-mono text-slate-400 break-all bg-slate-50 p-2 rounded-xl">
              {construirUrlQrDelivery()}
            </p>
            <div className="flex gap-2">
              <a
                href={construirUrlQrDelivery()}
                target="_blank"
                rel="noreferrer"
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black"
              >
                🔗 Probar Delivery
              </a>
              <button
                onClick={() => setModalQrDelivery(false)}
                className="px-4 py-2.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Apertura de Mesa */}
      {modalApertura && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-sm overflow-hidden shadow-2xl animate-scaleIn">
            <div className="bg-slate-900 p-6 flex justify-between items-center text-white">
              <div>
                <h2 className="text-sm font-black uppercase tracking-wider">🔑 Abrir {puestoSeleccionado?.tipo} {puestoSeleccionado?.numero}</h2>
                <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Iniciando comanda de salón</p>
              </div>
              <button onClick={() => setModalApertura(false)} className="text-slate-400 hover:text-white transition-colors text-lg">✕</button>
            </div>

            <form onSubmit={handleAbrirMesaSubmit} className="p-6 space-y-4">
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase">Mesonero Asignado</label>
                <input
                  type="text"
                  value={fApertura.mesero}
                  onChange={(e) => setFApertura({ ...fApertura, mesero: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase">Cliente Asociado (Opcional)</label>
                <select
                  value={fApertura.id_cliente}
                  onChange={(e) => setFApertura({ ...fApertura, id_cliente: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200"
                >
                  <option value="">Consumidor Final</option>
                  {contribuyentes.map(c => (
                    <option key={c.id} value={c.id}>{c.rif} - {c.razon_social}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase">Nota General de Mesa</label>
                <input
                  type="text"
                  placeholder="Ej: Cumpleañeros, Terraza..."
                  value={fApertura.nota_general}
                  onChange={(e) => setFApertura({ ...fApertura, nota_general: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200"
                />
              </div>

              <div className="flex gap-2 justify-end pt-4 border-t border-slate-100">
                <button type="button" onClick={() => setModalApertura(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-5 py-2.5 rounded-xl text-xs font-bold transition-all">Cancelar</button>
                <button type="submit" className="bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md">Abrir Comanda</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Comandar / Agregar Platos */}
      {modalComanda && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-4xl overflow-hidden shadow-2xl animate-scaleIn flex flex-col md:flex-row h-[80vh]">
            <div className="flex-1 p-6 flex flex-col justify-between overflow-y-auto">
              <div className="space-y-4">
                <div className="flex justify-between items-center">
                  <h3 className="text-sm font-black uppercase text-slate-950">📋 Catálogo de Platos &amp; Bebidas</h3>
                  <button onClick={() => setModalComanda(false)} className="text-slate-400 hover:text-slate-800 transition-colors md:hidden">✕</button>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    placeholder="Buscar plato..."
                    value={busquedaPlato}
                    onChange={(e) => setBusquedaPlato(e.target.value)}
                    className="text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 flex-1"
                  />
                  <select
                    value={categoriaFiltrada}
                    onChange={(e) => setCategoriaFiltrada(e.target.value)}
                    className="text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-bold"
                  >
                    {categorias.map(cat => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-4 max-h-[50vh] overflow-y-auto custom-scrollbar pr-2">
                  {platosFiltrados.map(prod => (
                    <button
                      key={prod.id}
                      onClick={() => handleAgregarAlCarrito(prod)}
                      className="border border-slate-200 rounded-2xl p-4 bg-slate-50/50 hover:bg-slate-50 text-left flex justify-between items-center transition-all"
                    >
                      <div>
                        <span className="text-[8px] font-black text-slate-400 uppercase tracking-widest">{prod.categoria}</span>
                        <h4 className="text-xs font-black text-slate-900 mt-1 leading-tight">{prod.nombre_producto}</h4>
                        <p className="text-[10px] text-sky-600 font-mono font-bold mt-1">${parseFloat(prod.precio_venta_usd).toFixed(2)}</p>
                      </div>
                      <span className="text-slate-300 hover:text-sky-600 font-black text-lg font-mono">+</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="w-full md:w-80 bg-slate-900 text-white p-6 flex flex-col justify-between overflow-y-auto shrink-0 border-t md:border-t-0 md:border-l border-slate-800">
              <div className="space-y-4">
                <h3 className="text-xs font-black uppercase tracking-widest text-sky-400">📝 Nueva Comanda de Envío</h3>

                <div className="divide-y divide-slate-800 max-h-[48vh] overflow-y-auto custom-scrollbar pr-2">
                  {carrito.length === 0 ? (
                    <p className="text-xs text-slate-500 italic py-12 text-center">Seleccione platos del catálogo a comandar.</p>
                  ) : (
                    carrito.map((item, idx) => (
                      <div key={item.producto.id} className="py-3 space-y-2">
                        <div className="flex justify-between items-start text-xs">
                          <span className="font-bold pr-2 leading-tight">{item.producto.nombre_producto}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoverDelCarrito(idx)}
                            className="text-rose-500 text-[10px] font-bold hover:underline"
                          >
                            Quitar
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          <div className="col-span-1 space-y-1">
                            <span className="text-[8px] text-slate-400 uppercase font-black">Cant.</span>
                            <input
                              type="number"
                              min="1"
                              value={item.cantidad}
                              onChange={(e) => handleCarritoCantidad(idx, e.target.value)}
                              className="w-full text-center text-xs font-bold bg-slate-800 border border-slate-700 rounded py-0.5 text-white"
                            />
                          </div>
                          <div className="col-span-2 space-y-1">
                            <span className="text-[8px] text-slate-400 uppercase font-black">Nota Cocina</span>
                            <input
                              type="text"
                              placeholder="Ej: sin sal, término medio"
                              value={item.nota_item}
                              onChange={(e) => handleCarritoNota(idx, e.target.value)}
                              className="w-full text-[10px] bg-slate-800 border border-slate-700 rounded px-2 py-0.5 text-white focus:outline-none"
                            />
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-800 space-y-3">
                <button
                  onClick={handleEnviarComandaCocina}
                  className="w-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black py-3 rounded-2xl uppercase transition-all shadow-md"
                >
                  🔥 Enviar Orden a Cocina
                </button>
                <button
                  onClick={() => setModalComanda(false)}
                  className="w-full bg-slate-800 hover:bg-slate-750 text-slate-400 text-xs font-bold py-2.5 rounded-2xl uppercase transition-all"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
