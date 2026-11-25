import React, { useState } from 'react';
import { useApp } from '../context/useApp';

export default function Login() {
  const { login, loginAdmin, loginInterno, loginSeniat } = useApp();
  const [modo, setModo] = useState(() => {
    const path = window.location.pathname.toLowerCase();
    if (path === '/admin') return 'admin';
    if (path === '/seniat') return 'seniat';
    if (path === '/servicio' || path === '/pos') return 'servicio';
    return 'dueño';
  });
  const [rif, setRif] = useState('');
  const [usuario, setUsuario] = useState('');
  const [password, setPassword] = useState('');
  const [verClave, setVerClave] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (modo === 'admin') {
        await loginAdmin(password);
      } else if (modo === 'seniat') {
        await loginSeniat(rif, password);
      } else if (modo === 'servicio') {
        await loginInterno(rif, usuario, password);
      } else {
        await login(rif, password);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const TABS = [
    { id: 'dueño',    label: '🏢 Dueño / GG', colorActive: 'bg-sky-600 text-white shadow', colorInactive: 'text-slate-400 hover:text-slate-200' },
    { id: 'servicio', label: '🔑 Servicio / POS', colorActive: 'bg-indigo-600 text-white shadow', colorInactive: 'text-slate-400 hover:text-slate-200' },
    { id: 'seniat',   label: '🛡️ SENIAT', colorActive: 'bg-emerald-600 text-white shadow', colorInactive: 'text-slate-400 hover:text-slate-200' },
    { id: 'admin',    label: '⚡ SuperAdmin', colorActive: 'bg-amber-600 text-white shadow', colorInactive: 'text-slate-400 hover:text-slate-200' },
  ];

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-6 relative overflow-hidden">
      {/* Background gradients */}
      <div className="absolute inset-0 bg-gradient-to-br from-slate-950 via-slate-900 to-sky-950 opacity-90" />
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-sky-500/10 rounded-full blur-3xl" />
      <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl" />

      <div className="relative z-10 w-full max-w-md animate-fadeIn">
        {/* Logo */}
        <div className="text-center mb-10">
          <div className="inline-flex items-center gap-3 mb-4">
            <div className="bg-sky-500 w-12 h-12 rounded-2xl flex items-center justify-center font-black text-2xl italic text-white shadow-lg shadow-sky-500/30">G</div>
            <div className="text-left">
              <h1 className="text-2xl font-black text-white tracking-tight italic uppercase">
                Griskmon <span className="text-sky-400">V2</span>
              </h1>
              <p className="text-[10px] text-slate-400 font-bold tracking-widest uppercase">Facturador Universal SaaS</p>
            </div>
          </div>
        </div>

        {/* Login Card */}
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl backdrop-blur-md">

          {/* Selector de portal */}
          <div className="flex bg-slate-800 rounded-xl p-1 mb-8 gap-1">
            {TABS.map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => { setModo(tab.id); setError(''); }}
                className={`flex-1 py-2.5 text-[9px] font-bold uppercase tracking-wider rounded-lg transition-all ${
                  modo === tab.id 
                    ? tab.colorActive
                    : tab.colorInactive
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Portal details header */}
          <div className="mb-6 text-center">
            {modo === 'dueño' && (
              <p className="text-[10px] text-sky-400 font-bold uppercase tracking-widest">
                Portal del Dueño · Administración y Operaciones Globales
              </p>
            )}
            {modo === 'servicio' && (
              <p className="text-[10px] text-indigo-400 font-bold uppercase tracking-widest">
                Personal de Servicio · Estaciones POS y Áreas de Trabajo
              </p>
            )}
            {modo === 'seniat' && (
              <p className="text-[10px] text-emerald-400 font-bold uppercase tracking-widest">
                Acceso de Fiscalización · Auditor SENIAT Bloqueado
              </p>
            )}
            {modo === 'admin' && (
              <p className="text-[10px] text-amber-400 font-bold uppercase tracking-widest">
                Gestión del Núcleo SaaS · Superadministrador
              </p>
            )}
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            
            {/* RIF Input for non-admin modes */}
            {modo !== 'admin' && (
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">
                  RIF de la Empresa
                </label>
                <input
                  required
                  autoComplete="username"
                  value={rif}
                  onChange={e => setRif(e.target.value.toUpperCase())}
                  placeholder="J-123456789"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl p-3.5 text-white font-mono focus:outline-none focus:border-sky-500 transition-colors placeholder:text-slate-600"
                />
              </div>
            )}

            {/* Username Input for service/POS mode */}
            {modo === 'servicio' && (
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">
                  Usuario Interno
                </label>
                <input
                  required
                  autoComplete="username"
                  value={usuario}
                  onChange={e => setUsuario(e.target.value)}
                  placeholder="Ej: Jose, Cajero1"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl p-3.5 text-white focus:outline-none focus:border-indigo-500 transition-colors placeholder:text-slate-600"
                />
              </div>
            )}

            {/* Password Input */}
            <div>
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">
                Contraseña
              </label>
              <div className="relative">
                <input
                  type={verClave ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl p-3.5 text-white focus:outline-none focus:border-sky-500 transition-colors pr-12 placeholder:text-slate-600"
                />
                <button 
                  type="button" 
                  onClick={() => setVerClave(!verClave)}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-500 hover:text-sky-400 transition-colors text-xs"
                >
                  {verClave ? '🙈' : '👁️'}
                </button>
              </div>
            </div>

            {error && (
              <div className="bg-red-500/20 border border-red-500/30 rounded-xl p-3 text-red-400 text-xs font-semibold text-center">
                ⚠️ {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className={`w-full py-4 rounded-xl font-black uppercase tracking-widest text-xs transition-all shadow-lg disabled:opacity-50 ${
                modo === 'admin'
                  ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-amber-500/20'
                  : modo === 'seniat'
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-500/20'
                  : modo === 'servicio'
                  ? 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-indigo-500/20'
                  : 'bg-sky-600 hover:bg-sky-700 text-white shadow-sky-500/20'
              }`}
            >
              {loading ? '⏳ Autenticando...' : 
               modo === 'admin' ? '⚡ Entrar al SaaS' : 
               modo === 'seniat' ? '🛡️ Entrar a Auditoría' :
               modo === 'servicio' ? '🔑 Iniciar Sesión POS' :
               '🏢 Ingresar al Sistema'}
            </button>
          </form>

          <p className="text-center text-[10px] text-slate-500 mt-6 font-bold">
            ¿Ayuda? Contáctanos a <span className="text-sky-500 font-bold">soporte@griskmon.app</span>
          </p>
        </div>

        <p className="text-center text-[10px] text-slate-600 mt-6 font-bold uppercase tracking-widest">
          Sistema Fiscal Homologado · SENIAT · INATUR · MINTUR 🇻🇪
        </p>
      </div>
    </div>
  );
}
