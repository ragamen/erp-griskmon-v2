import React, { useState, useEffect } from 'react';
import { api } from '../api';
import { useApp } from '../context/useApp';
import toast from 'react-hot-toast';

export default function BarRack({ onIrA }) {
  const { tasaBCV, usuario } = useApp();
  
  // Estados de datos
  const [puestos, setPuestos] = useState([]);
  const [productos, setProductos] = useState([]);
  const [contribuyentes, setContribuyentes] = useState([]);
  const [cargando, setCargando] = useState(true);

  // Mesa / Puesto seleccionado para el panel lateral
  const [puestoSeleccionado, setPuestoSeleccionado] = useState(null);
  const [comandaActiva, setComandaActiva] = useState(null);

  // Modales
  const [modalApertura, setModalApertura] = useState(false);
  const [modalComanda, setModalComanda] = useState(false);

  // Formulario Apertura
  const [fApertura, setFApertura] = useState({ id_cliente: '', mesero: '', nota_general: '' });

  // Formulario Agregar Platos
  const [carrito, setCarrito] = useState([]); // Listado de { producto, cantidad, nota_item }
  const [busquedaPlato, setBusquedaPlato] = useState('');
  const [categoriaFiltrada, setCategoriaFiltrada] = useState('Todos');

  useEffect(() => {
    cargarDatos();
    
    // Intervalo de actualización en vivo para comandas y estados de cocina
    const interval = setInterval(() => {
      refrescarSoloEstados();
    }, 6000);

    return () => clearInterval(interval);
  }, []);

  const cargarDatos = async () => {
    try {
      setCargando(true);
      const pts = await api.barrack.puestos().catch(() => []);
      const prods = await api.productos.listar().catch(() => []);
      const cont = await api.contribuyentes.listar().catch(() => []);
      
      setPuestos(pts || []);
      // Filtrar productos preparados o consumibles de restaurante
      setProductos(prods || []);
      setContribuyentes(cont || []);
    } catch (err) {
      toast.error('Error al cargar datos del salón.');
    } finally {
      setCargando(false);
    }
  };

  const refrescarSoloEstados = async () => {
    try {
      const pts = await api.barrack.puestos().catch(() => []);
      setPuestos(pts || []);
      
      // Si hay mesa seleccionada, refrescar su comanda también
      if (puestoSeleccionado) {
        const com = await api.barrack.comandaActiva(puestoSeleccionado.id).catch(() => null);
        setComandaActiva(com);
      }
    } catch (err) {
      console.log('Error refrescando estados:', err.message);
    }
  };

  const handleSeleccionarPuesto = async (puesto) => {
    setPuestoSeleccionado(puesto);
    setComandaActiva(null);
    setCarrito([]);

    if (puesto.estado !== 'Libre') {
      const com = await api.barrack.comandaActiva(puesto.id).catch(() => null);
      setComandaActiva(com);
    }
  };

  const handleAbrirMesaClick = () => {
    setFApertura({ id_cliente: '', mesero: usuario?.nombre_completo || 'Mesonero Central', nota_general: '' });
    setModalApertura(true);
  };

  const handleAbrirMesaSubmit = async (e) => {
    e.preventDefault();
    try {
      await api.barrack.crearComanda({
        id_puesto: puestoSeleccionado.id,
        id_cliente: fApertura.id_cliente || null,
        mesero: fApertura.mesero,
        nota_general: fApertura.nota_general
      });
      toast.success(`Mesa ${puestoSeleccionado.numero} Abierta.`);
      setModalApertura(false);
      cargarDatos();
      setPuestoSeleccionado(null);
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
    nCart[idx].cantidad = Math.max(1, parseInt(cant || 1));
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
          nota_item: c.nota_item
        }))
      });
      toast.success('Orden enviada a Cocina/Bar exitosamente.');
      setModalComanda(false);
      setCarrito([]);
      refrescarSoloEstados();
    } catch (err) {
      toast.error(err.message || 'Error al enviar orden.');
    }
  };

  const handlePedirCuenta = async () => {
    if (!comandaActiva) return;
    try {
      await api.barrack.pedirCuenta(comandaActiva.id);
      toast.success('Estado cambiado a Cuenta Pedida. Imprimiendo precuenta...');
      refrescarSoloEstados();
    } catch (err) {
      toast.error(err.message || 'Error al solicitar cuenta.');
    }
  };

  const handleFacturarCerrar = async () => {
    if (!comandaActiva) return;
    try {
      // 1. Cerrar comanda en base de datos para liberar mesa
      await api.barrack.cerrarComanda(comandaActiva.id);
      toast.success('Comanda cobrada y mesa liberada.');
      setPuestoSeleccionado(null);
      setComandaActiva(null);
      cargarDatos();
    } catch (err) {
      toast.error(err.message || 'Error al cerrar comanda.');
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

  if (cargando) {
    return (
      <div className="p-12 text-center text-slate-500 font-bold uppercase tracking-widest animate-pulse">
        Cargando salón de mesas y rack de comandas...
      </div>
    );
  }

  // Filtrar productos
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
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">🍽 Salón & Barra de Pedidos</h1>
          <p className="text-xs text-slate-500 font-bold uppercase tracking-widest mt-1">
            Plano de mesas interactivo, comandas digitales y sincronización con cocina
          </p>
        </div>
        <div className="flex gap-2">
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
            👨‍🍳 Ir a Panel Cocina
          </button>
        </div>
      </div>

      {/* Rack de Plano del Salón */}
      <div className="flex flex-col lg:flex-row gap-8 items-start">
        
        {/* Grilla Principal del Salón */}
        <div className="flex-1 space-y-6 w-full">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm">
            <h3 className="text-xs font-black text-slate-900 uppercase tracking-widest border-b border-slate-100 pb-2 mb-6">📌 Plano de Salón Interactiva</h3>
            
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-6">
              {puestos.map(puesto => {
                const esCuentaPedida = puesto.estado === 'Cuenta Pedida';
                const esOcupada = puesto.estado === 'Ocupado';
                
                return (
                  <button
                    key={puesto.id}
                    onClick={() => handleSeleccionarPuesto(puesto)}
                    className={`border-2 rounded-3xl p-6 text-left flex flex-col justify-between h-36 transition-all hover:scale-[1.02] ${
                      puestoSeleccionado?.id === puesto.id ? 'ring-2 ring-slate-900' : ''
                    } ${
                      esCuentaPedida 
                        ? 'border-sky-300 bg-sky-50/50 text-sky-800 animate-pulse' 
                        : esOcupada 
                          ? 'border-rose-200 bg-rose-50/20 text-rose-800' 
                          : 'border-slate-200 bg-slate-50/30 hover:bg-slate-50 text-slate-600'
                    }`}
                  >
                    <div className="flex justify-between items-start w-full">
                      <span className="font-mono text-[10px] font-black uppercase bg-white/80 border border-slate-200 px-2 py-0.5 rounded-md shadow-sm">
                        {puesto.tipo} {puesto.numero}
                      </span>
                      <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full border ${
                        esCuentaPedida 
                          ? 'bg-sky-100 border-sky-300 text-sky-700' 
                          : esOcupada 
                            ? 'bg-rose-100 border-rose-200 text-rose-700' 
                            : 'bg-slate-200 border-slate-300 text-slate-600'
                      }`}>
                        {puesto.estado}
                      </span>
                    </div>
                    
                    <div className="mt-4">
                      <p className="text-xs font-bold uppercase text-slate-400">Capacidad: {puesto.capacidad} PAX</p>
                      <p className="text-[10px] font-semibold text-slate-500 mt-0.5 italic">{puesto.zona}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Panel lateral: Comanda Activa */}
        {puestoSeleccionado && (
          <div className="w-full lg:w-96 bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-6 flex flex-col justify-between shrink-0 animate-fadeIn">
            <div>
              <div className="flex justify-between items-center border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-lg font-black text-slate-950">{puestoSeleccionado.tipo} {puestoSeleccionado.numero}</h3>
                  <p className="text-[9px] text-slate-400 font-bold uppercase">{puestoSeleccionado.zona}</p>
                </div>
                <span className="bg-slate-100 text-slate-600 border border-slate-300 px-2 py-0.5 rounded-full text-[9px] font-black uppercase">
                  {puestoSeleccionado.estado}
                </span>
              </div>

              {/* Botón de Apertura si Libre */}
              {puestoSeleccionado.estado === 'Libre' && (
                <div className="py-8 text-center space-y-4">
                  <p className="text-xs text-slate-500 font-semibold">Este puesto no tiene comandas cargadas. Ábralo para comenzar a despachar.</p>
                  <button 
                    onClick={handleAbrirMesaClick}
                    className="w-full bg-slate-900 hover:bg-slate-800 text-white font-black text-xs py-3 rounded-2xl uppercase transition-all shadow-md"
                  >
                    🔑 Abrir Mesa / Barra
                  </button>
                </div>
              )}

              {/* Detalle Comanda si Ocupada */}
              {puestoSeleccionado.estado !== 'Libre' && comandaActiva && (
                <div className="space-y-6 pt-4">
                  
                  {/* Ficha Comanda */}
                  <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 text-xs space-y-1">
                    <div className="flex justify-between font-bold">
                      <span className="text-slate-400">Atiende:</span>
                      <span className="text-slate-900">{comandaActiva.mesero}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Apertura:</span>
                      <span className="text-slate-900 font-mono">{new Date(comandaActiva.abierta_el).toLocaleTimeString('es-VE')}</span>
                    </div>
                    {comandaActiva.nota_general && (
                      <div className="pt-2 border-t border-slate-200 mt-2 font-medium text-slate-500 italic">
                        "{comandaActiva.nota_general}"
                      </div>
                    )}
                  </div>

                  {/* Listado de Platos Solicitados */}
                  <div className="space-y-3">
                    <div className="flex justify-between items-center">
                      <h4 className="text-[10px] font-black text-slate-900 uppercase tracking-widest">Platos & Bebidas</h4>
                      <button 
                        onClick={() => { setCarrito([]); setModalComanda(true); }}
                        className="text-[9px] font-black text-sky-600 uppercase hover:underline"
                      >
                        ➕ Comandar Platos
                      </button>
                    </div>

                    <div className="divide-y divide-slate-100 overflow-y-auto max-h-52 px-2 border border-slate-100 rounded-xl">
                      {comandaActiva.items?.length === 0 ? (
                        <p className="text-center py-6 text-xs text-slate-400 italic">Mesa sin platos cargados.</p>
                      ) : (
                        comandaActiva.items?.map(item => (
                          <div key={item.id} className="py-2.5 flex justify-between items-start text-xs">
                            <div className="space-y-1">
                              <div className="font-bold text-slate-900">
                                {item.nombre_producto} <span className="text-sky-600 font-mono">x{item.cantidad}</span>
                              </div>
                              {item.nota_item && <p className="text-[9px] text-slate-400 italic">"{item.nota_item}"</p>}
                              {getBadgeCocina(item.estado_cocina)}
                            </div>
                            <span className="font-mono font-bold text-slate-800">${(parseFloat(item.precio_unitario_usd) * item.cantidad).toFixed(2)}</span>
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

                  {/* Acciones */}
                  <div className="space-y-2 pt-2">
                    {puestoSeleccionado.estado === 'Ocupado' && (
                      <button 
                        onClick={handlePedirCuenta}
                        className="w-full bg-sky-600 hover:bg-sky-500 text-white font-black text-xs py-3 rounded-2xl uppercase transition-all shadow-md flex items-center justify-center gap-2"
                      >
                        🧾 Solicitar Precuenta / Mesa
                      </button>
                    )}
                    {puestoSeleccionado.estado === 'Cuenta Pedida' && (
                      <button 
                        onClick={handleFacturarCerrar}
                        className="w-full bg-rose-600 hover:bg-rose-500 text-white font-black text-xs py-3 rounded-2xl uppercase transition-all shadow-md flex items-center justify-center gap-2"
                      >
                        💰 Cerrar Mesa & Despachar Factura
                      </button>
                    )}
                  </div>

                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Modal: Apertura de Mesa */}
      {modalApertura && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-sm overflow-hidden shadow-2xl animate-scaleIn">
            <div className="bg-slate-900 p-6 flex justify-between items-center text-white">
              <div>
                <h2 className="text-sm font-black uppercase tracking-wider">🔑 Abrir Puesto / Mesa {puestoSeleccionado?.numero}</h2>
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
                  placeholder="Ej: Cumpleañeros, Terraza mesa 2 de pie..." 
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

      {/* Modal: Comandar / Agregar Platos a Comanda */}
      {modalComanda && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-4xl overflow-hidden shadow-2xl animate-scaleIn flex flex-col md:flex-row h-[80vh]">
            
            {/* Panel Izquierdo: Catálogo de Platos/Bebidas */}
            <div className="flex-1 p-6 flex flex-col justify-between overflow-y-auto">
              <div className="space-y-4">
                <div className="flex justify-between items-center">
                  <h3 className="text-sm font-black uppercase text-slate-950">📋 Catálogo de Platos & Bebidas</h3>
                  <button onClick={() => setModalComanda(false)} className="text-slate-400 hover:text-slate-800 transition-colors md:hidden">✕</button>
                </div>
                
                {/* Filtros */}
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

                {/* Grilla de Platos */}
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

            {/* Panel Derecho: Carrito / Comanda a Enviar */}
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
