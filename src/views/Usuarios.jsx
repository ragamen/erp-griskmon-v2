import React, { useState, useEffect } from 'react';
import { api } from '../api';
import toast from 'react-hot-toast';

const ROLES_DISPONIBLES = ['Dueño', 'Gerente', 'Recepcionista', 'Cajero', 'Mesonero', 'Cocina', 'Barman', 'Auditor', 'SENIAT'];
const CENTROS_DISPONIBLES = ['Global', 'Hotel', 'Bar', 'Tienda'];

const ROLES_LABELS = {
  Dueño: '👑 Dueño / Director',
  Gerente: '💼 Gerente de Sucursal',
  Recepcionista: '🏨 Recepcionista Hotel',
  Cajero: '🛒 Cajero General',
  Mesonero: '🍽️ Mesonero / Mesas',
  Cocina: '🍳 Personal de Cocina',
  Barman: '🍺 Barman / Bebidas',
  Auditor: '🔐 Auditor Fiscal Interno',
  SENIAT: '🛡️ Enlace Oficial SENIAT',
};

const CENTRO_LABELS = {
  Global: '🌐 Global / Todo el Holding',
  Hotel: '🏨 Operaciones Hotel',
  Bar: '🍺 Bar & Restaurante',
  Tienda: '🛒 Tienda & POS',
};

export default function Usuarios() {
  const [usuarios, setUsuarios] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState('');
  const [modalCrear, setModalCrear] = useState(false);
  const [modalClave, setModalClave] = useState(false);

  // Formulario Crear
  const [fCrear, setFCrear] = useState({ usuario: '', password: '', nombre_completo: '', rol: 'Gerente', centro_costo: 'Global' });

  // Formulario Reset Clave
  const [userSeleccionado, setUserSeleccionado] = useState(null);
  const [nuevaClave, setNuevaClave] = useState('');

  useEffect(() => {
    cargarUsuarios();
  }, []);

  const cargarUsuarios = async () => {
    try {
      setCargando(true);
      setErrorCarga('');
      const data = await api.usuarios.listar();
      setUsuarios(Array.isArray(data) ? data : []);
    } catch (err) {
      setErrorCarga(err.message || 'Error al cargar la lista de responsables.');
      toast.error('Error al cargar la lista de responsables.');
    } finally {
      setCargando(false);
    }
  };

  const handleCrearUsuarioSubmit = async (e) => {
    e.preventDefault();
    if (!fCrear.usuario || !fCrear.password || !fCrear.nombre_completo) {
      toast.error('Todos los campos son obligatorios para otorgar acceso.');
      return;
    }

    try {
      await api.usuarios.crear(fCrear);
      toast.success(`Acceso autorizado para @${fCrear.usuario.toLowerCase()}`);
      setModalCrear(false);
      setFCrear({ usuario: '', password: '', nombre_completo: '', rol: 'Gerente', centro_costo: 'Global' });
      cargarUsuarios();
    } catch (err) {
      toast.error(err.message || 'Error al autorizar responsable.');
    }
  };

  const handleToggleEstado = async (id, activoActual) => {
    try {
      await api.usuarios.cambiarEstado(id, !activoActual);
      toast.success(activoActual ? 'Acceso de responsable suspendido.' : 'Acceso de responsable autorizado.');
      cargarUsuarios();
    } catch (err) {
      toast.error(err.message || 'Error al cambiar estatus.');
    }
  };

  const handleResetClaveSubmit = async (e) => {
    e.preventDefault();
    if (!nuevaClave.trim()) {
      toast.error('La clave de seguridad no puede estar vacía.');
      return;
    }

    try {
      await api.usuarios.actualizar(userSeleccionado.id, { password: nuevaClave.trim() });
      toast.success(`Clave de @${userSeleccionado.usuario} actualizada con éxito.`);
      setModalClave(false);
      setUserSeleccionado(null);
      setNuevaClave('');
    } catch (err) {
      toast.error(err.message || 'Error al actualizar credenciales.');
    }
  };

  if (cargando) {
    return (
      <div className="p-12 text-center text-slate-500 font-bold uppercase tracking-widest animate-pulse">
        Sincronizando bóveda de responsables y credenciales...
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">🔑 Usuarios y Estaciones Internas</h1>
          <p className="text-xs text-slate-500 font-bold uppercase tracking-widest mt-1">
            Asignación de personal operativo y boveda de claves por centro de costo
          </p>
        </div>
        <button 
          onClick={() => setModalCrear(true)}
          className="bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md flex items-center gap-2"
        >
          ➕ Registrar Nuevo Operador
        </button>
      </div>

      {errorCarga && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-center justify-between gap-3">
          <span className="text-xs font-bold text-rose-700">{errorCarga}</span>
          <button
            onClick={cargarUsuarios}
            className="px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold"
          >
            Reintentar
          </button>
        </div>
      )}

      {/* Tabla Responsables */}
      <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600">
            <thead className="bg-slate-50 text-slate-500 font-black uppercase tracking-wider border-b border-slate-200">
              <tr>
                <th className="px-6 py-4">Usuario</th>
                <th className="px-6 py-4">Nombre Completo</th>
                <th className="px-6 py-4">Rango / Rol</th>
                <th className="px-6 py-4">Centro Operativo</th>
                <th className="px-6 py-4 text-center">Estatus</th>
                <th className="px-6 py-4 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {usuarios.length === 0 ? (
                <tr>
                  <td colSpan="6" className="px-6 py-12 text-center text-slate-400 italic">
                    No hay ningún usuario interno registrado en este tenant.
                  </td>
                </tr>
              ) : (
                usuarios.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/50 transition-colors">
                    <td className="px-6 py-4 font-mono font-bold text-sky-600">@{u.usuario}</td>
                    <td className="px-6 py-4 font-bold text-slate-950">{u.nombre_completo}</td>
                    <td className="px-6 py-4">
                      <span className="bg-slate-100 border border-slate-200 px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wide">
                        {ROLES_LABELS[u.rol] || u.rol}
                      </span>
                    </td>
                    <td className="px-6 py-4 font-medium text-slate-500">
                      {CENTRO_LABELS[u.centro_costo] || u.centro_costo}
                    </td>
                    <td className="px-6 py-4 text-center">
                      <span className={`px-2.5 py-1 rounded-full text-[9px] font-black uppercase border ${
                        u.activo 
                          ? 'bg-emerald-50 text-emerald-600 border-emerald-200' 
                          : 'bg-rose-50 text-rose-600 border-rose-200'
                      }`}>
                        {u.activo ? 'Autorizado' : 'Inhabilitado'}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-right space-x-2">
                      <button 
                        onClick={() => { setUserSeleccionado(u); setModalClave(true); }}
                        className="bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 px-3 py-1.5 rounded-lg text-[10px] font-bold shadow-sm transition-all"
                      >
                        🔑 Reset Clave
                      </button>
                      <button 
                        onClick={() => handleToggleEstado(u.id, u.activo)}
                        className={`px-3 py-1.5 rounded-lg text-[10px] font-bold shadow-sm border transition-all ${
                          u.activo 
                            ? 'bg-rose-50 hover:bg-rose-100 text-rose-600 border-rose-200' 
                            : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-600 border-emerald-200'
                        }`}
                      >
                        {u.activo ? 'Revocar' : 'Habilitar'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal: Crear Usuario */}
      {modalCrear && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl animate-scaleIn">
            <div className="bg-slate-900 p-6 flex justify-between items-center text-white">
              <div>
                <h2 className="text-sm font-black uppercase tracking-wider">➕ Registrar Acceso Operador</h2>
                <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Autorización y Límites de Cargo</p>
              </div>
              <button onClick={() => setModalCrear(false)} className="text-slate-400 hover:text-white transition-colors text-lg">✕</button>
            </div>
            
            <form onSubmit={handleCrearUsuarioSubmit} className="p-6 space-y-4">
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase">Nombre Completo del Operador</label>
                <input 
                  type="text" 
                  placeholder="Ej: Pedro Perez" 
                  value={fCrear.nombre_completo}
                  onChange={(e) => setFCrear({ ...fCrear, nombre_completo: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase">ID de Usuario (Username)</label>
                  <input 
                    type="text" 
                    placeholder="pedro_cajero" 
                    value={fCrear.usuario}
                    onChange={(e) => setFCrear({ ...fCrear, usuario: e.target.value.toLowerCase().replace(/\s/g, '_') })}
                    className="w-full text-xs font-bold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none font-mono text-sky-600"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase">Clave de Acceso</label>
                  <input 
                    type="password" 
                    placeholder="••••••••" 
                    value={fCrear.password}
                    onChange={(e) => setFCrear({ ...fCrear, password: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase">Rango / Rol asignado</label>
                  <select 
                    value={fCrear.rol}
                    onChange={(e) => setFCrear({ ...fCrear, rol: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none font-bold text-slate-800"
                  >
                    {ROLES_DISPONIBLES.map(r => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase">Centro Operativo</label>
                  <select 
                    value={fCrear.centro_costo}
                    onChange={(e) => setFCrear({ ...fCrear, centro_costo: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none font-bold text-slate-800"
                  >
                    {CENTROS_DISPONIBLES.map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex gap-2 justify-end pt-4 border-t border-slate-100">
                <button type="button" onClick={() => setModalCrear(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-5 py-2.5 rounded-xl text-xs font-bold transition-all">Cancelar</button>
                <button type="submit" className="bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md">Autorizar Acceso</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Reset Clave */}
      {modalClave && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-sm overflow-hidden shadow-2xl animate-scaleIn">
            <div className="bg-slate-900 p-6 flex justify-between items-center text-white">
              <div>
                <h2 className="text-sm font-black uppercase tracking-wider">🔑 Actualizar Contraseña</h2>
                <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Dueño de la Estación: @{userSeleccionado?.usuario}</p>
              </div>
              <button onClick={() => setModalClave(false)} className="text-slate-400 hover:text-white transition-colors text-lg">✕</button>
            </div>
            
            <form onSubmit={handleResetClaveSubmit} className="p-6 space-y-4">
              <div className="bg-slate-50 border border-slate-100 p-4 rounded-2xl text-xs">
                <div className="flex justify-between font-bold">
                  <span className="text-slate-400">Responsable:</span>
                  <span className="text-slate-900">{userSeleccionado?.nombre_completo}</span>
                </div>
                <div className="flex justify-between mt-1">
                  <span className="text-slate-400">Estación Centro:</span>
                  <span className="text-slate-950 font-bold">{userSeleccionado?.centro_costo}</span>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase">Nueva Clave de Seguridad</label>
                <input 
                  type="password" 
                  placeholder="Escriba la nueva contraseña..." 
                  value={nuevaClave}
                  onChange={(e) => setNuevaClave(e.target.value)}
                  className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none"
                  required
                  autoFocus
                />
              </div>

              <div className="flex gap-2 justify-end pt-4 border-t border-slate-100">
                <button type="button" onClick={() => { setModalClave(false); setUserSeleccionado(null); }} className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-5 py-2.5 rounded-xl text-xs font-bold transition-all">Cancelar</button>
                <button type="submit" className="bg-slate-950 hover:bg-sky-600 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md">Restablecer Clave</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
