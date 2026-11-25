import React, { useState, useEffect } from 'react';
import { api } from '../api';
import toast from 'react-hot-toast';

export default function PuestosConfig({ onIrA }) {
  const [puestos, setPuestos] = useState([]);
  const [cargando, setCargando] = useState(true);
  
  // Formulario
  const [fPuesto, setFPuesto] = useState({ numero: '', tipo: 'Mesa', zona: 'Salon Principal', capacidad: 2 });

  useEffect(() => {
    cargarPuestos();
  }, []);

  const cargarPuestos = async () => {
    try {
      setCargando(true);
      const data = await api.barrack.puestos();
      setPuestos(data || []);
    } catch (err) {
      toast.error('Error al cargar la distribución de mesas.');
    } finally {
      setCargando(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!fPuesto.numero || !fPuesto.capacidad) {
      toast.error('Todos los campos son obligatorios.');
      return;
    }
    try {
      await api.barrack.crearPuesto(fPuesto);
      toast.success(`Mesa / Barra ${fPuesto.numero} agregada con éxito.`);
      setFPuesto({ numero: '', tipo: 'Mesa', zona: 'Salon Principal', capacidad: 2 });
      cargarPuestos();
    } catch (err) {
      toast.error(err.message || 'Error al agregar puesto.');
    }
  };

  if (cargando) {
    return (
      <div className="p-12 text-center text-slate-500 font-bold uppercase tracking-widest animate-pulse">
        Cargando configuración del plano...
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Cabecera */}
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">🛠 Configuración de Salón & Mesas</h1>
          <p className="text-xs text-slate-500 font-bold uppercase tracking-widest mt-1">Configuración del plano del restaurante / bar</p>
        </div>
        <button 
          onClick={() => onIrA('barrack')}
          className="bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md"
        >
          🎛 Regresar al Salón
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
        
        {/* Formulario de creación */}
        <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm">
          <h3 className="text-xs font-black text-slate-900 uppercase tracking-widest border-b border-slate-100 pb-2 mb-6">➕ Agregar Mesa o Puesto</h3>
          
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1">
              <label className="text-[10px] font-black text-slate-500 uppercase">Identificador / Número</label>
              <input 
                type="text" 
                placeholder="Ej: 1, 2, Barra 4, VIP A" 
                value={fPuesto.numero}
                onChange={(e) => setFPuesto({ ...fPuesto, numero: e.target.value })}
                className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase">Tipo</label>
                <select 
                  value={fPuesto.tipo}
                  onChange={(e) => setFPuesto({ ...fPuesto, tipo: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none font-bold"
                >
                  <option value="Mesa">Mesa</option>
                  <option value="Barra">Barra</option>
                  <option value="Terraza">Terraza</option>
                  <option value="VIP">VIP</option>
                  <option value="Salon">Salón</option>
                  <option value="Delivery">Delivery</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase">Capacidad (Personas)</label>
                <input 
                  type="number" 
                  min="1"
                  value={fPuesto.capacidad}
                  onChange={(e) => setFPuesto({ ...fPuesto, capacidad: parseInt(e.target.value || 2) })}
                  className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400"
                  required
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-black text-slate-500 uppercase">Ubicación / Zona</label>
              <input 
                type="text" 
                placeholder="Ej: Terraza Exterior, Planta Alta, Barra Principal" 
                value={fPuesto.zona}
                onChange={(e) => setFPuesto({ ...fPuesto, zona: e.target.value })}
                className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400"
              />
            </div>

            <button 
              type="submit"
              className="w-full bg-slate-900 hover:bg-slate-800 text-white font-black text-xs py-3 rounded-2xl uppercase transition-all shadow-md"
            >
              Agregar Mesa
            </button>
          </form>
        </div>

        {/* Listado de mesas existentes */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
          <div className="p-6 border-b border-slate-100">
            <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">Mesas & Puestos Habilitados</h3>
          </div>
          
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-600">
              <thead className="bg-slate-50 text-slate-500 font-black uppercase tracking-wider border-b border-slate-200">
                <tr>
                  <th className="px-6 py-4">Mesa / Puesto</th>
                  <th className="px-6 py-4">Tipo</th>
                  <th className="px-6 py-4">Ubicación</th>
                  <th className="px-6 py-4 text-center">Capacidad</th>
                  <th className="px-6 py-4 text-center">Estatus actual</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {puestos.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="px-6 py-12 text-center text-slate-400 italic">
                      No hay ningún puesto registrado. Crea uno usando el panel lateral.
                    </td>
                  </tr>
                ) : (
                  puestos.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/50 transition-colors">
                      <td className="px-6 py-4 font-mono font-bold text-slate-900">
                        {p.tipo} {p.numero}
                      </td>
                      <td className="px-6 py-4">
                        <span className="bg-slate-100 border border-slate-200 px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider">
                          {p.tipo}
                        </span>
                      </td>
                      <td className="px-6 py-4 font-medium text-slate-700">{p.zona}</td>
                      <td className="px-6 py-4 text-center font-bold font-mono text-sm text-slate-500">{p.capacidad} Pax</td>
                      <td className="px-6 py-4 text-center">
                        <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase border ${
                          p.estado === 'Libre' 
                            ? 'bg-emerald-50 text-emerald-600 border-emerald-200' 
                            : 'bg-rose-50 text-rose-600 border-rose-200'
                        }`}>
                          {p.estado}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

      </div>
    </div>
  );
}
