import React, { useState, useEffect } from 'react';
import { api } from '../api';

export default function Lotes() {
  const [lotes, setLotes] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    cargarLotes();
  }, []);

  const cargarLotes = async () => {
    try {
      setCargando(true);
      setError(null);
      const data = await api.productos.lotes();
      setLotes(data || []);
    } catch (err) {
      console.error(err);
      setError('Error al cargar inventario por lotes.');
    } finally {
      setCargando(false);
    }
  };

  const getAlerta = (vencimiento) => {
    if (!vencimiento) return <span className="bg-slate-100 text-slate-500 px-2 py-0.5 rounded-full text-[10px] font-bold border border-slate-200">SIN VENCIMIENTO</span>;
    const dias = Math.floor((new Date(vencimiento) - new Date()) / (1000 * 60 * 60 * 24));
    if (dias < 0) return <span className="bg-rose-50 text-rose-600 px-2 py-0.5 rounded-full text-[10px] font-bold border border-rose-200">EXPIRED</span>;
    if (dias <= 30) return <span className="bg-amber-50 text-amber-600 px-2 py-0.5 rounded-full text-[10px] font-bold border border-amber-200">VENCE EN {dias}d</span>;
    return <span className="bg-emerald-50 text-emerald-600 px-2 py-0.5 rounded-full text-[10px] font-bold border border-emerald-200">OK</span>;
  };

  if (cargando) {
    return (
      <div className="p-12 text-center text-slate-500 font-bold uppercase tracking-widest animate-pulse">
        Cargando lotes...
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">📦 Trazabilidad por Lotes</h1>
          <p className="text-xs text-slate-500 font-bold uppercase tracking-widest mt-1">Control de cola de inventario FIFO / FEFO</p>
        </div>
        <button onClick={cargarLotes} className="bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md">
          Refrescar Lotes
        </button>
      </div>

      {error && <div className="bg-rose-50 border border-rose-200 text-rose-600 p-4 rounded-xl text-xs font-bold">{error}</div>}

      <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600">
            <thead className="bg-slate-50 text-slate-500 font-black uppercase tracking-wider border-b border-slate-200">
              <tr>
                <th className="px-6 py-4">Código Lote</th>
                <th className="px-6 py-4">Producto</th>
                <th className="px-6 py-4 text-right">Cant. Inicial</th>
                <th className="px-6 py-4 text-right">Cantidad Remanente</th>
                <th className="px-6 py-4">Fecha Ingreso</th>
                <th className="px-6 py-4">Fecha Vencimiento</th>
                <th className="px-6 py-4 text-center">Estado Alarma</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lotes.length === 0 ? (
                <tr>
                  <td colSpan="7" className="px-6 py-12 text-center text-slate-400 italic">
                    No hay ningún lote de inventario registrado en este centro.
                  </td>
                </tr>
              ) : (
                lotes.map((lote) => (
                  <tr key={lote.id} className="hover:bg-slate-50/50 transition-colors">
                    <td className="px-6 py-4 font-mono font-bold text-sky-600">{lote.numero_lote}</td>
                    <td className="px-6 py-4">
                      <div className="font-bold text-slate-900 text-sm">{lote.nombre_producto}</div>
                      <div className="text-[10px] text-slate-400 font-mono mt-0.5">EAN: {lote.codigo_barras || 'N/A'}</div>
                    </td>
                    <td className="px-6 py-4 text-right font-semibold text-slate-500">{lote.cantidad_inicial}</td>
                    <td className="px-6 py-4 text-right font-black text-slate-900 text-sm font-mono">
                      {lote.cantidad_actual}
                    </td>
                    <td className="px-6 py-4 text-slate-500">
                      {new Date(lote.fecha_recepcion).toLocaleDateString('es-VE')}
                    </td>
                    <td className="px-6 py-4 text-slate-500">
                      {lote.fecha_vencimiento ? new Date(lote.fecha_vencimiento).toLocaleDateString('es-VE') : 'N/A'}
                    </td>
                    <td className="px-6 py-4 text-center">
                      {getAlerta(lote.fecha_vencimiento)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
