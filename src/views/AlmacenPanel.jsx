import { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { api } from '../api';
import { useApp } from '../context/useApp';
import { socket } from '../socket';

const ESTADOS = ['Pendiente', 'Preparando', 'Listo', 'Entregado'];

const BADGE_ESTADO = {
  Pendiente:  'bg-amber-100 text-amber-800 border-amber-200',
  Preparando: 'bg-sky-100 text-sky-800 border-sky-200',
  Listo:      'bg-emerald-100 text-emerald-800 border-emerald-200',
  Entregado:  'bg-slate-100 text-slate-500 border-slate-200',
};

export default function AlmacenPanel() {
  const { inquilino } = useApp();
  const [ordenes, setOrdenes] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [filtro, setFiltro] = useState('Activos');

  const cargarOrdenes = useCallback(async () => {
    try {
      const data = await api.quiosco.despachos();
      setOrdenes(Array.isArray(data) ? data : []);
    } catch (err) {
      toast.error(err.message || 'No se pudieron cargar las órdenes de despacho');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargarOrdenes();

    if (inquilino?.rif) {
      socket.emit('unirse_tenant', inquilino.rif);
    }

    const onActualizacion = (orden) => {
      setOrdenes(prev => {
        const existe = prev.some(o => o.id === orden.id);
        if (existe) return prev.map(o => (o.id === orden.id ? orden : o));
        toast.success(`📦 Nueva orden de despacho: ${orden.cliente_nombre}`);
        return [orden, ...prev];
      });
    };

    socket.on('despacho_actualizado', onActualizacion);
    return () => {
      socket.off('despacho_actualizado', onActualizacion);
    };
  }, [cargarOrdenes, inquilino?.rif]);

  const cambiarEstado = async (id, nuevoEstado) => {
    try {
      const actualizada = await api.quiosco.actualizarDespacho(id, nuevoEstado);
      setOrdenes(prev => prev.map(o => (o.id === id ? actualizada : o)));
      toast.success(`Orden marcada como ${nuevoEstado}`);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const imprimirNotaDespacho = (orden) => {
    const items = Array.isArray(orden.items) ? orden.items : [];
    const ventana = window.open('', '_blank', 'width=420,height=640');
    if (!ventana) {
      toast.error('Permite ventanas emergentes para imprimir la nota de despacho.');
      return;
    }
    ventana.document.write(`
      <html>
        <head>
          <title>Nota de Despacho - ${orden.numero_factura || orden.id.slice(0, 8)}</title>
          <style>
            body { font-family: monospace; padding: 16px; color: #111; }
            h2 { margin: 0 0 6px; font-size: 16px; }
            .meta { font-size: 12px; margin-bottom: 12px; border-bottom: 1px dashed #333; padding-bottom: 8px; }
            table { width: 100%; border-collapse: collapse; font-size: 12px; }
            th, td { text-align: left; padding: 4px 0; border-bottom: 1px dotted #ccc; }
            .foot { margin-top: 16px; font-size: 11px; text-align: center; }
          </style>
        </head>
        <body>
          <h2>NOTA DE DESPACHO · ALMACÉN</h2>
          <div class="meta">
            <div><strong>Empresa:</strong> ${inquilino?.nombre_empresa || 'Griskmon V2'}</div>
            <div><strong>Factura:</strong> ${orden.numero_factura || 'N/A'}</div>
            <div><strong>Cliente:</strong> ${orden.cliente_nombre} (${orden.cliente_rif || ''})</div>
            <div><strong>Pago:</strong> ${orden.metodo_pago || 'Confirmado'} · <strong>Total:</strong> $${Number(orden.total_usd || 0).toFixed(2)}</div>
            <div><strong>Fecha:</strong> ${new Date(orden.creado_el).toLocaleString('es-VE')}</div>
          </div>
          <table>
            <thead><tr><th>Cant.</th><th>Producto</th></tr></thead>
            <tbody>
              ${items.map(i => `<tr><td><strong>${i.cantidad}</strong></td><td>${i.nombre_producto}</td></tr>`).join('')}
            </tbody>
          </table>
          <div class="foot">
            <p>Firma Almacenista: ______________________</p>
            <p>Firma Cliente: __________________________</p>
          </div>
        </body>
      </html>
    `);
    ventana.document.close();
    ventana.focus();
    ventana.print();
  };

  const ordenesFiltradas = ordenes.filter(o => {
    if (filtro === 'Activos') return o.estado !== 'Entregado';
    if (filtro === 'Todos') return true;
    return o.estado === filtro;
  });

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-900 text-white p-6 rounded-3xl shadow-xl">
        <div>
          <span className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-400">
            Fase 2 · Tiempo Real vía Socket.IO
          </span>
          <h1 className="text-2xl font-black tracking-tight mt-1">
            📦 Despacho de Almacén
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Órdenes enviadas automáticamente desde el Quiosco al emitirse la factura.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {['Activos', ...ESTADOS, 'Todos'].map(f => (
            <button
              key={f}
              onClick={() => setFiltro(f)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${
                filtro === f ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {cargando ? (
        <div className="bg-white rounded-3xl p-8 text-center text-xs text-slate-500 border border-slate-200">
          Cargando órdenes de despacho...
        </div>
      ) : ordenesFiltradas.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 text-center border border-slate-200">
          <p className="text-3xl mb-2">📦</p>
          <p className="text-sm font-bold text-slate-700">No hay órdenes en esta vista</p>
          <p className="text-xs text-slate-400 mt-1">
            Cuando se emita una venta en el Quiosco Bot AIDA aparecerá aquí al instante.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {ordenesFiltradas.map(orden => {
            const items = Array.isArray(orden.items) ? orden.items : [];
            return (
              <div key={orden.id} className="bg-white rounded-3xl p-5 shadow-sm border border-slate-200 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                        {orden.numero_factura || 'Orden Directa'}
                      </p>
                      <h3 className="text-sm font-black text-slate-900">{orden.cliente_nombre}</h3>
                      <p className="text-[11px] text-slate-500">
                        {orden.cliente_rif} · {orden.metodo_pago} · ${Number(orden.total_usd || 0).toFixed(2)}
                      </p>
                    </div>
                    <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase border ${BADGE_ESTADO[orden.estado] || ''}`}>
                      {orden.estado}
                    </span>
                  </div>

                  <div className="bg-slate-50 rounded-2xl p-3 space-y-1.5 border border-slate-100">
                    {items.map((it, idx) => (
                      <div key={idx} className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-700">{it.nombre_producto}</span>
                        <span className="px-2 py-0.5 rounded-lg bg-slate-900 text-white font-black text-[11px]">
                          x{it.cantidad}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <button
                    onClick={() => imprimirNotaDespacho(orden)}
                    className="w-full py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
                  >
                    🖨️ Imprimir Nota de Despacho
                  </button>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      onClick={() => cambiarEstado(orden.id, 'Preparando')}
                      disabled={orden.estado === 'Preparando'}
                      className="py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-700 text-[11px] font-bold disabled:opacity-40"
                    >
                      Preparando
                    </button>
                    <button
                      onClick={() => cambiarEstado(orden.id, 'Listo')}
                      disabled={orden.estado === 'Listo'}
                      className="py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[11px] font-bold disabled:opacity-40"
                    >
                      Listo
                    </button>
                    <button
                      onClick={() => cambiarEstado(orden.id, 'Entregado')}
                      disabled={orden.estado === 'Entregado'}
                      className="py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold disabled:opacity-40"
                    >
                      Entregado
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
