import { useState, useEffect } from 'react';
import { useApp } from '../context/useApp';
import { api } from '../api';
import ImpresoraFiscal from './ImpresoraFiscal';

const ITEMS_CATALOGO = {
  ventas:        { icono: '📄', label: 'Ventas' },
  compras:       { icono: '🛍️', label: 'Compras' },
  libros:        { icono: '📚', label: 'Libros' },
  hoteleria:     { icono: '🏨', label: 'Hotelería' },
  barrack:       { icono: '🍽️', label: 'Mesas' },
  cocina:        { icono: '🍳', label: 'Cocina' },
  quiosco:       { icono: '🤖', label: 'Quiosco Bot' },
  almacen:       { icono: '📦', label: 'Almacén' },
  dashboard:     { icono: '📊', label: 'Dashboard' },
  productos:     { icono: '🏷️', label: 'Productos' },
  notas_credito: { icono: '🔄', label: 'Notas de Crédito' },
  bancos:        { icono: '🏦', label: 'Bancos y Pagos' },
  perfil:        { icono: '🏢', label: 'Empresa' },
  usuarios:      { icono: '🔑', label: 'Usuarios' },
  contabilidad:  { icono: '🔌', label: 'Contabilidad' },
  seniat:        { icono: '🛡️', label: 'Panel SENIAT' },
};

const ADMIN_ITEMS = [
  { id: 'admin', icono: '⚡', label: 'Admin Master (SaaS)' },
  { id: 'tasas', icono: '💱', label: 'Config. Divisas' },
];

const AJUSTES_IDS = ['dashboard', 'productos', 'notas_credito', 'bancos', 'perfil', 'usuarios', 'contabilidad'];

export default function Sidebar({ vistaActiva, onCambioVista }) {
  const { tasaBCV, fechaTasa, usuario, inquilino, logout } = useApp();
  const [turnoActivo, setTurnoActivo] = useState(null);
  const [ajustesAbierto, setAjustesAbierto] = useState(() => AJUSTES_IDS.includes(vistaActiva));

  const esServicio = inquilino?.portal === 'servicio';
  const esAdmin = inquilino?.esAdmin ?? false;

  useEffect(() => {
    if (esServicio && usuario?.id) {
      api.turnos.actual().then(data => {
        if (data.turno) setTurnoActivo(data);
      }).catch(() => {});
    }
  }, [esServicio, usuario?.id]);

  // 1. Portal SENIAT (solo lectura)
  if (usuario?.rol === 'SENIAT') {
    return (
      <aside className="w-64 bg-slate-900 text-slate-400 flex flex-col shrink-0 h-screen border-r border-slate-800">
        <div className="p-6 border-b border-slate-800">
          <h1 className="text-lg font-extrabold text-white tracking-tight italic uppercase flex items-center gap-2">
            <span className="bg-emerald-500 text-white px-1.5 py-0.5 rounded text-xs not-italic">S</span>
            SENIAT <span className="text-emerald-400">AUDITOR</span>
          </h1>
          <p className="text-[10px] text-slate-500 mt-1 font-bold uppercase tracking-widest">Solo lectura</p>
        </div>
        <nav className="flex-1 p-4 space-y-1">
          {['libros', 'seniat'].map(id => (
            <button
              key={id}
              onClick={() => onCambioVista(id)}
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all ${
                vistaActiva === id ? 'bg-emerald-600 text-white shadow-lg' : 'hover:bg-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              <span>{ITEMS_CATALOGO[id].icono}</span>
              <span>{ITEMS_CATALOGO[id].label}</span>
            </button>
          ))}
        </nav>
        <div className="p-4 bg-slate-950 border-t border-slate-800">
          <button onClick={logout} className="w-full py-2 text-[10px] font-black uppercase tracking-widest text-slate-500 hover:text-red-400 border border-slate-800 rounded-lg">
            ← Cerrar Sesión
          </button>
        </div>
      </aside>
    );
  }

  // 2. Portal SuperAdmin SaaS
  if (esAdmin) {
    return (
      <aside className="w-64 bg-slate-900 text-slate-400 flex flex-col shrink-0 h-screen border-r border-slate-800">
        <div className="p-6 border-b border-slate-800">
          <h1 className="text-lg font-extrabold text-white tracking-tight italic uppercase flex items-center gap-2">
            <span className="bg-indigo-500 text-white px-1.5 py-0.5 rounded text-xs not-italic">G</span>
            Griskmon <span className="text-indigo-400">SaaS</span>
          </h1>
        </div>
        <nav className="flex-1 p-4 space-y-1">
          {ADMIN_ITEMS.map(item => (
            <button
              key={item.id}
              onClick={() => onCambioVista(item.id)}
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all ${
                vistaActiva === item.id ? 'bg-indigo-600 text-white shadow-lg' : 'hover:bg-slate-800 text-slate-300'
              }`}
            >
              <span>{item.icono}</span>
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
        <div className="p-4 bg-slate-950 border-t border-slate-800 space-y-2">
          <div className="flex justify-between text-[10px]">
            <span className="text-slate-600 font-bold uppercase">Tasa BCV:</span>
            <span className="text-sky-400 font-black font-mono">{(tasaBCV ?? 0).toFixed(2)} Bs/$</span>
          </div>
          <button onClick={logout} className="w-full py-2 text-[10px] font-black uppercase tracking-widest text-slate-500 hover:text-red-400 border border-slate-800 rounded-lg">
            ← Cerrar Sesión
          </button>
        </div>
      </aside>
    );
  }

  // 3. Construcción del menú minimalista estrictamente aislado por industria / plantilla asignada por SuperAdmin
  const industria = String(inquilino?.industria || 'General');
  const modulosContrato = Array.isArray(inquilino?.modulos) ? inquilino.modulos : [];
  const esRestaurante = ['Restaurante', 'Bar'].includes(industria) || modulosContrato.some(m => ['Restaurante', 'Bar'].includes(m));
  const esHotel = industria === 'Hoteleria' || modulosContrato.includes('Hoteleria');

  let principalIds = ['ventas', 'compras', 'libros'];
  if (esHotel) {
    principalIds.push('hoteleria');
  }
  if (esRestaurante) {
    principalIds.push('barrack', 'cocina');
  }

  let mostradorIds = esRestaurante
    ? []
    : esHotel
    ? ['quiosco']
    : ['quiosco', 'almacen'];
  let ajustesIds = [...AJUSTES_IDS];

  if (esServicio && usuario) {
    const rol = usuario.rol;
    if (rol === 'Cajero') {
      principalIds = ['ventas'];
      mostradorIds = ['quiosco', 'almacen'];
      ajustesIds = [];
    } else if (rol === 'Recepcionista') {
      principalIds = ['hoteleria', 'ventas'];
      mostradorIds = [];
      ajustesIds = [];
    } else if (rol === 'Mesonero') {
      principalIds = ['barrack'];
      mostradorIds = [];
      ajustesIds = [];
    } else if (rol === 'Cocina') {
      principalIds = ['cocina'];
      mostradorIds = [];
      ajustesIds = [];
    } else if (rol === 'Barman') {
      principalIds = ['barrack', 'cocina'];
      mostradorIds = [];
      ajustesIds = [];
    } else if (rol === 'Auditor') {
      principalIds = ['libros'];
      mostradorIds = [];
      ajustesIds = ['contabilidad'];
    } else if (rol !== 'Gerente') {
      principalIds = ['ventas'];
      mostradorIds = ['almacen'];
      ajustesIds = [];
    }
  }

  const renderBoton = (id) => {
    const info = ITEMS_CATALOGO[id];
    if (!info) return null;
    const activo = vistaActiva === id;
    return (
      <button
        key={id}
        onClick={() => onCambioVista(id)}
        className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all ${
          activo
            ? 'bg-sky-600 text-white shadow-lg shadow-sky-900/30'
            : 'hover:bg-slate-800 text-slate-300 hover:text-white'
        }`}
      >
        <span className="text-sm">{info.icono}</span>
        <span className="truncate">{info.label}</span>
      </button>
    );
  };

  return (
    <aside className="w-64 bg-slate-900 text-slate-400 flex flex-col shrink-0 h-screen border-r border-slate-800">
      {/* Cabecera compacta */}
      <div className="p-6 border-b border-slate-800">
        <h1 className="text-lg font-extrabold text-white tracking-tight italic uppercase flex items-center gap-2">
          <span className="bg-sky-500 text-white px-1.5 py-0.5 rounded text-xs not-italic">G</span>
          Griskmon <span className="text-sky-400">V2</span>
        </h1>
        {inquilino && (
          <div className="mt-1.5 space-y-1">
            <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider truncate">
              {inquilino.nombre_empresa}
            </p>
            <span className="inline-block px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-[9px] font-black uppercase tracking-widest text-sky-400">
              {inquilino.industria || 'General'}
            </span>
          </div>
        )}
      </div>

      {/* Navegación minimalista */}
      <nav className="flex-1 overflow-y-auto p-4 space-y-5">
        <div className="space-y-1">
          <h3 className="px-3.5 pb-1 text-[9px] font-black text-slate-500 uppercase tracking-[0.2em]">
            Principal
          </h3>
          {principalIds.map(renderBoton)}
        </div>

        {mostradorIds.length > 0 && (
          <div className="space-y-1">
            <h3 className="px-3.5 pb-1 text-[9px] font-black text-slate-500 uppercase tracking-[0.2em]">
              Mostrador
            </h3>
            {mostradorIds.map(renderBoton)}
          </div>
        )}

        {ajustesIds.length > 0 && (
          <div className="space-y-1 pt-2 border-t border-slate-800/80">
            <button
              type="button"
              onClick={() => setAjustesAbierto(v => !v)}
              className="w-full flex items-center justify-between px-3.5 py-2 rounded-xl text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 hover:text-white hover:bg-slate-800/60 transition-colors"
            >
              <span>⚙️ Ajustes</span>
              <span>{ajustesAbierto ? '▾' : '▸'}</span>
            </button>
            {ajustesAbierto && (
              <div className="space-y-1 pt-1">
                {ajustesIds.map(renderBoton)}
              </div>
            )}
          </div>
        )}
      </nav>

      {/* Pie compacto */}
      <div className="p-4 bg-slate-950 border-t border-slate-800 space-y-2.5">
        <div className="space-y-1 text-[10px]">
          <div className="flex justify-between">
            <span className="text-slate-600 font-bold uppercase">Tasa BCV:</span>
            <span className="text-sky-400 font-black font-mono">{(tasaBCV ?? 0).toFixed(2)} Bs/$</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-600 font-bold uppercase">Vigencia:</span>
            <span className="text-slate-500 font-mono">{fechaTasa || 'Hoy'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-600 font-bold uppercase">Rol:</span>
            <span className="text-emerald-500 font-bold uppercase truncate max-w-[110px]">
              {usuario?.rol || inquilino?.industria || 'Invitado'}
            </span>
          </div>
          {esServicio && (
            <div className="flex justify-between">
              <span className="text-slate-600 font-bold uppercase">Turno:</span>
              <span className={turnoActivo ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                {turnoActivo ? `#${turnoActivo.turno?.numero_turno || 'Activo'}` : 'Sin Turno'}
              </span>
            </div>
          )}
        </div>

        {inquilino && <ImpresoraFiscal />}

        <button
          onClick={logout}
          className="w-full py-2 text-[10px] font-black uppercase tracking-widest text-slate-500 hover:text-red-400 transition-colors border border-slate-800 rounded-lg hover:border-red-900/50"
        >
          ← Cerrar Sesión
        </button>
      </div>
    </aside>
  );
}
