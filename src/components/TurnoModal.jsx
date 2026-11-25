import React, { useState } from 'react';
import { api } from '../api';
import { useApp } from '../context/useApp';

export default function TurnoModal({ onTurnoAbierto }) {
  const { tasaBCV } = useApp();
  const [fondoUsd, setFondoUsd] = useState(0);
  const [fondoVes, setFondoVes] = useState(0);
  const [observaciones, setObservaciones] = useState('');
  const [cargando, setCargando] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setCargando(true);
    try {
      const data = await api.turnos.abrir({
        fondo_inicial_usd: parseFloat(fondoUsd),
        fondo_inicial_ves: parseFloat(fondoVes || (fondoUsd * tasaBCV)),
        observaciones
      });
      alert('¡Turno de caja abierto correctamente!');
      onTurnoAbierto(data);
    } catch (err) {
      alert(err.message);
    } finally {
      setCargando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-6 backdrop-blur-sm animate-fadeIn">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-8 text-white space-y-6 shadow-2xl">
        <div>
          <h3 className="text-lg font-black text-sky-400 uppercase tracking-tight">🔑 Apertura de Turno</h3>
          <p className="text-[9px] text-slate-500 uppercase tracking-widest mt-1">Configura el fondo de caja inicial para arqueo bimonetario</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Fondo USD ($)</label>
              <input
                type="number"
                step="0.01"
                required
                className="w-full bg-slate-800 border border-slate-700 rounded-xl p-2.5 text-xs font-mono font-bold text-white outline-none focus:border-sky-500"
                value={fondoUsd}
                onChange={e => {
                  setFondoUsd(e.target.value);
                  setFondoVes((parseFloat(e.target.value || 0) * tasaBCV).toFixed(2));
                }}
              />
            </div>
            <div>
              <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Fondo VES (Bs)</label>
              <input
                type="number"
                step="0.01"
                required
                className="w-full bg-slate-800 border border-slate-700 rounded-xl p-2.5 text-xs font-mono font-bold text-white outline-none focus:border-sky-500"
                value={fondoVes}
                onChange={e => setFondoVes(e.target.value)}
              />
            </div>
          </div>

          <div>
            <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Observaciones</label>
            <textarea
              className="w-full bg-slate-800 border border-slate-700 rounded-xl p-2.5 text-xs text-white outline-none focus:border-sky-500"
              placeholder="Ej: Fondo inicial en denominaciones chicas..."
              value={observaciones}
              onChange={e => setObservaciones(e.target.value)}
            />
          </div>

          <button
            type="submit"
            disabled={cargando}
            className="w-full bg-sky-600 hover:bg-sky-700 py-3 rounded-xl font-black text-xs uppercase tracking-widest transition-all disabled:opacity-50"
          >
            {cargando ? 'Abriendo Caja...' : '🚀 Iniciar Operaciones'}
          </button>
        </form>
      </div>
    </div>
  );
}
