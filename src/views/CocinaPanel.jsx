import React, { useState, useEffect } from 'react';
import { api } from '../api';
import toast from 'react-hot-toast';

export default function CocinaPanel({ onIrA }) {
  const [pedidos, setPedidos] = useState([]);
  const [cargando, setCargando] = useState(true);

  useEffect(() => {
    cargarPedidos();

    // Actualización en vivo automática de la fila de cocina
    const interval = setInterval(() => {
      refrescarPedidosSilencioso();
    }, 4000);

    return () => clearInterval(interval);
  }, []);

  const cargarPedidos = async () => {
    try {
      setCargando(true);
      const data = await api.barrack.pedidosCocina();
      setPedidos(data || []);
    } catch (err) {
      toast.error('Error al cargar la cola de cocina.');
    } finally {
      setCargando(false);
    }
  };

  const refrescarPedidosSilencioso = async () => {
    try {
      const data = await api.barrack.pedidosCocina();
      setPedidos(data || []);
    } catch (err) {
      console.log('Error de actualización en cocina:', err.message);
    }
  };

  const handleEstadoChange = async (id, nuevoEstado) => {
    try {
      await api.barrack.cambiarCocina(id, nuevoEstado);
      
      let msg = '';
      if (nuevoEstado === 'En Preparacion') msg = 'Preparación iniciada 👨‍🍳';
      if (nuevoEstado === 'Listo') msg = '¡Plato listo para retirar! 🛎';
      if (nuevoEstado === 'Entregado') msg = 'Comanda entregada ✓';
      toast.success(msg);
      
      refrescarPedidosSilencioso();
    } catch (err) {
      toast.error('Error al cambiar el estatus de la preparación.');
    }
  };

  if (cargando) {
    return (
      <div className="p-12 text-center text-slate-500 font-bold uppercase tracking-widest animate-pulse">
        Cargando monitor de cocina activa...
      </div>
    );
  }

  // Filtrar pendientes vs preparando
  const pendientes = pedidos.filter(p => p.estado_cocina === 'Pendiente');
  const enPreparacion = pedidos.filter(p => p.estado_cocina === 'En Preparacion');

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Cabecera */}
      <div className="flex justify-between items-center bg-slate-900 text-white p-6 rounded-3xl border border-slate-800 shadow-lg">
        <div>
          <h1 className="text-2xl font-black tracking-tight flex items-center gap-2">
            👨‍🍳 Monitor de Cocina & Bar
          </h1>
          <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">
            Cola de preparación de comidas y despacho de bebidas en tiempo real
          </p>
        </div>
        <div className="flex gap-2">
          <button 
            onClick={() => onIrA('barrack')}
            className="bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 px-4 py-2 rounded-xl text-xs font-bold transition-all"
          >
            🎛 Regresar al Salón
          </button>
          <button 
            onClick={cargarPedidos}
            className="bg-sky-600 hover:bg-sky-500 text-white px-4 py-2 rounded-xl text-xs font-bold transition-all shadow-md"
          >
            🔄 Refrescar
          </button>
        </div>
      </div>

      {/* Grid de Cocina */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        
        {/* COLUMNA 1: ORDENES PENDIENTES (NUEVAS) */}
        <div className="space-y-4">
          <h2 className="text-xs font-black text-slate-500 uppercase tracking-widest flex justify-between items-center px-2">
            <span>⏳ En Cola de Espera</span>
            <span className="bg-slate-200 border border-slate-300 text-slate-700 px-2 py-0.5 rounded-full font-mono text-[10px]">
              {pendientes.length} Tickets
            </span>
          </h2>

          <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-2 custom-scrollbar">
            {pendientes.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-3xl p-12 text-center text-slate-400 italic">
                ✅ No hay comandas pendientes. Todo al día.
              </div>
            ) : (
              pendientes.map(item => (
                <div key={item.id} className="bg-white border border-slate-200 rounded-3xl p-5 shadow-sm space-y-4 hover:scale-[1.01] transition-transform">
                  <div className="flex justify-between items-start border-b border-slate-100 pb-2">
                    <div>
                      <span className="font-mono text-[9px] font-black uppercase bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md text-slate-600">
                        {item.tipo_puesto} {item.numero_puesto}
                      </span>
                      <p className="text-[9px] text-slate-400 font-bold uppercase mt-1">Ordenado: {new Date(item.creado_el).toLocaleTimeString('es-VE')}</p>
                    </div>
                    <span className="bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded text-[8px] font-black uppercase">
                      {item.categoria}
                    </span>
                  </div>

                  <div className="space-y-1">
                    <h3 className="text-base font-black text-slate-900 leading-tight">
                      {item.nombre_producto} <span className="text-sky-600 font-mono">x{item.cantidad}</span>
                    </h3>
                    {item.nota_item && (
                      <div className="bg-amber-50/50 border border-amber-100 rounded-xl p-3 font-semibold text-xs text-amber-700 italic mt-2">
                        ⚠️ Nota: "{item.nota_item}"
                      </div>
                    )}
                  </div>

                  <button
                    onClick={() => handleEstadoChange(item.id, 'En Preparacion')}
                    className="w-full bg-slate-900 hover:bg-slate-800 text-white font-black text-xs py-3 rounded-2xl uppercase transition-all shadow-md"
                  >
                    🔥 Comenzar Preparación
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* COLUMNA 2: ORDENES EN PREPARACION */}
        <div className="space-y-4">
          <h2 className="text-xs font-black text-slate-500 uppercase tracking-widest flex justify-between items-center px-2">
            <span>🔥 En Cocina / Estufas</span>
            <span className="bg-amber-100 border border-amber-200 text-amber-700 px-2 py-0.5 rounded-full font-mono text-[10px]">
              {enPreparacion.length} En Cocción
            </span>
          </h2>

          <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-2 custom-scrollbar">
            {enPreparacion.length === 0 ? (
              <div className="bg-slate-100 border border-slate-200 rounded-3xl p-12 text-center text-slate-400 italic">
                👨‍🍳 No hay platos cocinándose actualmente.
              </div>
            ) : (
              enPreparacion.map(item => (
                <div key={item.id} className="bg-white border-2 border-amber-200 rounded-3xl p-5 shadow-md space-y-4 hover:scale-[1.01] transition-transform">
                  <div className="flex justify-between items-start border-b border-slate-100 pb-2">
                    <div>
                      <span className="font-mono text-[9px] font-black uppercase bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md text-amber-700">
                        {item.tipo_puesto} {item.numero_puesto}
                      </span>
                      <p className="text-[9px] text-slate-400 font-bold uppercase mt-1">Ordenado: {new Date(item.creado_el).toLocaleTimeString('es-VE')}</p>
                    </div>
                    <span className="bg-amber-50 text-amber-600 border border-amber-200 px-2 py-0.5 rounded text-[8px] font-black uppercase animate-pulse">
                      Cocinando
                    </span>
                  </div>

                  <div className="space-y-1">
                    <h3 className="text-base font-black text-slate-900 leading-tight">
                      {item.nombre_producto} <span className="text-sky-600 font-mono">x{item.cantidad}</span>
                    </h3>
                    {item.nota_item && (
                      <div className="bg-amber-50/50 border border-amber-100 rounded-xl p-3 font-semibold text-xs text-amber-700 italic mt-2">
                        ⚠️ Nota: "{item.nota_item}"
                      </div>
                    )}
                  </div>

                  <button
                    onClick={() => handleEstadoChange(item.id, 'Listo')}
                    className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs py-3 rounded-2xl uppercase transition-all shadow-md"
                  >
                    🛎 Completar & Listo
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

      </div>
    </div>
  );
}
