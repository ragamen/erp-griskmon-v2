import { useState, useEffect } from 'react';
import { useApp } from '../context/useApp';
import { api } from '../api';
import ImpresoraFiscal from './ImpresoraFiscal';

const MODULOS_CATALOGO = {
  dashboard:  { icono: '📊', label: 'Dashboard Principal'    },
  ventas:     { icono: '📄', label: 'Ventas y Facturación'  },
  compras:    { icono: '🛍️', label: 'Compras' },
  bancos:     { icono: '🏦', label: 'Emisión de Pagos' },
  notas_credito: { icono: '🔄', label: 'Notas de Crédito / Débito' },
  cxc:        { icono: '📥', label: 'Cuentas x Cobrar' },
  cxp:        { icono: '📤', label: 'Cuentas x Pagar' },
  
  // Reportes y Fiscal
  reportes:   { icono: '📈', label: 'Ventas Diaria/Semana/Mes' },
  documentos_fiscales: { icono: '🧾', label: 'Crédito / Débito Fiscal' },
  auditoria:  { icono: '🔐', label: 'Declaración & Retenciones'  },
  seniat:     { icono: '🛡️', label: 'Libro de Compras / Ventas' },
  
  // Configuración
  perfil:     { icono: '👤', label: 'Perfil de Empresa' },
  usuarios:   { icono: '🔑', label: 'Usuarios Internos' },
  
  // Rubros específicos
  productos:  { icono: '🏷️', label: 'Catálogo Maestro'     },
  inventario: { icono: '📦', label: 'Inventario General'  },
  lotes:      { icono: '🏷️', label: 'Trazabilidad de Lotes' },
  hoteleria:  { icono: '🏨', label: 'Hotelería (Rack)'           },
  hoteleria_config: { icono: '🛌', label: 'Habitaciones & INATUR' },
  barrack:    { icono: '🍺', label: 'Barras & Mesas'      },
  puestos_config: { icono: '🪑', label: 'Config. Mesas'  },
  tienda:     { icono: '🛒', label: 'Tienda & POS'     },
  cocina:     { icono: '🍳', label: 'Cocina & Despacho' },
  simulador_hka: { icono: '🖨', label: 'Simulador Fiscal HKA' },
  lector_remoto: { icono: '📱', label: 'Modo Lector Remoto' },
  quiosco:       { icono: '🤖', label: 'Quiosco Bot AIDA' },
  almacen:       { icono: '📦', label: 'Despacho Almacén' },
};

const ADMIN_ITEMS = [
  { id: 'admin', icono: '⚡', label: 'Admin Master (SaaS)' },
  { id: 'tasas', icono: '💱', label: 'Config. Divisas'     },
];

const MODULOS_POR_INDUSTRIA = {
  General:     ['dashboard', 'quiosco', 'ventas', 'reportes', 'compras', 'bancos', 'usuarios', 'perfil'],
  Farmacia:    ['dashboard', 'quiosco', 'ventas', 'reportes', 'compras', 'inventario', 'lotes', 'bancos', 'usuarios', 'perfil'],
  Restaurante: ['dashboard', 'barrack', 'ventas', 'reportes', 'puestos_config', 'cocina', 'bancos', 'usuarios', 'perfil'],
  Bar:         ['dashboard', 'barrack', 'ventas', 'reportes', 'puestos_config', 'bancos', 'usuarios', 'perfil'],
  Ferreteria:  ['dashboard', 'quiosco', 'ventas', 'reportes', 'inventario', 'bancos', 'usuarios', 'perfil'],
  Supermercado:['dashboard', 'quiosco', 'tienda', 'ventas', 'reportes', 'inventario', 'bancos', 'usuarios', 'perfil'],
  Hoteleria:   ['dashboard', 'hoteleria', 'hoteleria_config', 'ventas', 'reportes', 'bancos', 'usuarios', 'perfil'],
  Servicios:   ['dashboard', 'ventas', 'reportes', 'bancos', 'usuarios', 'perfil'],
  Tienda:      ['dashboard', 'quiosco', 'tienda', 'ventas', 'reportes', 'inventario', 'bancos', 'usuarios', 'perfil'],
};

export default function Sidebar({ vistaActiva, onCambioVista }) {
  const { tasaBCV, fechaTasa, usuario, inquilino, logout } = useApp();
  const [turnoActivo, setTurnoActivo] = useState(null);

  const esServicio = inquilino?.portal === 'servicio';
  const esAdmin = inquilino?.esAdmin ?? false;

  useEffect(() => {
    if (esServicio && usuario?.id) {
      api.turnos.actual().then(data => {
        if (data.turno) setTurnoActivo(data);
      }).catch(() => {});
    }
  }, [esServicio, usuario?.id]);

  if (usuario?.rol === 'SENIAT') {
    return (
      <aside className="w-72 bg-slate-900 text-slate-400 flex flex-col shrink-0 h-screen shadow-2xl border-r border-slate-800 animate-fadeIn">
        <div className="p-8 border-b border-slate-800 bg-slate-900">
          <h1 className="text-xl font-extrabold text-white tracking-tighter italic uppercase flex items-center gap-2">
            <span className="bg-emerald-500 text-white p-1 rounded-md text-xs not-italic">S</span>
            SENIAT <span className="text-emerald-400">AUDITOR</span>
          </h1>
          <p className="text-[10px] text-slate-500 mt-2 font-black uppercase tracking-[0.1em] truncate">
            Acceso de solo lectura
          </p>
        </div>
        <nav className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-900">
          <button
            onClick={() => onCambioVista('seniat')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold transition-all ${
              vistaActiva === 'seniat' ? 'bg-emerald-600 text-white shadow-lg' : 'hover:bg-slate-800 text-slate-400'
            }`}
          >
            <span className="text-lg">🛡️</span>
            Panel SENIAT
          </button>
        </nav>
        <div className="p-5 bg-slate-950 border-t border-slate-800">
          <button onClick={logout} className="w-full py-2 text-[10px] font-black uppercase tracking-widest text-slate-500 hover:text-red-400 transition-colors border border-slate-800 rounded-lg hover:border-red-900/50">
            ← Cerrar Sesión
          </button>
        </div>
      </aside>
    );
  }

  // 1. Obtener módulos contratados por licencia
  let modulosVisibles = Object.keys(MODULOS_CATALOGO);

  if (esAdmin) {
    modulosVisibles = ['dashboard'];
  } else if (inquilino) {
    const modulosContrato = Array.isArray(inquilino.modulos) ? inquilino.modulos : [];
    
    // Si no es el portal de servicio, el Dueño ve todo lo habilitado en su industria
    const base = MODULOS_POR_INDUSTRIA[inquilino.industria] ?? MODULOS_POR_INDUSTRIA.General;
    
    const MAPEO_MODULOS = {
      'Hoteleria':   ['hoteleria', 'hoteleria_config'],
      'Restaurante': ['barrack', 'puestos_config', 'cocina'],
      'Bar':         ['barrack', 'puestos_config'],
      'Tienda':      ['tienda'],
      'Supermercado':['tienda'],
      'Farmacia':    ['inventario', 'lotes'],
      'Ferreteria':  ['inventario'],
    };

    const extras = modulosContrato.flatMap(m => MAPEO_MODULOS[m] ?? []);
    modulosVisibles = [...new Set([...base, ...extras])];

    // Forzar siempre las vistas de facturación y bancos para gerentes
    if (inquilino?.portal !== 'servicio') {
      modulosVisibles = [...new Set([
        ...modulosVisibles,
        'ventas',
        'reportes',
        'documentos_fiscales',
        'notas_credito',
        'productos',
        'compras',
        'bancos',
        'usuarios',
        'auditoria',
        'seniat',
        'perfil',
        'cxc',
        'cxp',
        'simulador_hka',
        'lector_remoto',
        'quiosco',
        'almacen',
      ])];
    } else if (usuario) {
      // Filtrado estricto por rol para el portal de servicio
      const rol = usuario.rol;
      const centro = usuario.centro_costo;

      let permitidos = [];
      if (rol === 'Cajero') permitidos = ['tienda', 'caja', 'ventas', 'quiosco'];
      else if (rol === 'Recepcionista') permitidos = ['hoteleria', 'caja', 'ventas'];
      else if (rol === 'Mesonero') permitidos = ['barrack'];
      else if (rol === 'Cocina') permitidos = ['cocina'];
      else if (rol === 'Barman') permitidos = ['barrack', 'cocina'];
      else if (rol === 'Gerente') permitidos = ['dashboard', 'ventas', 'reportes', 'documentos_fiscales', 'notas_credito', 'productos', 'inventario', 'lotes', 'compras', 'bancos', 'caja', 'perfil', 'usuarios', 'quiosco'];
      else permitidos = ['dashboard', 'ventas'];

      modulosVisibles = modulosVisibles.filter(id => permitidos.includes(id));
    }
  }

  const GRUPOS = [];

  const tieneHotel = modulosVisibles.some(id => ['hoteleria', 'hoteleria_config'].includes(id));
  const tieneBar = modulosVisibles.some(id => ['barrack', 'puestos_config', 'cocina'].includes(id));
  const tieneTienda = modulosVisibles.includes('tienda');

  // Grupo 1: MÓDULO PRINCIPAL
  const itemsPrincipal = ['compras', 'bancos', 'ventas', 'notas_credito', 'cxc', 'cxp'].filter(id => modulosVisibles.includes(id));
  GRUPOS.push({ titulo: '📋 MÓDULO PRINCIPAL', items: itemsPrincipal });

  // Grupo 2: OPERACIONES DE RUBRO (Opcional)
  const itemsRubro = [];
  if (tieneHotel) itemsRubro.push('hoteleria', 'hoteleria_config');
  if (tieneBar) itemsRubro.push('barrack', 'puestos_config', 'cocina');
  if (tieneTienda) itemsRubro.push('tienda');
  const itemsProd = ['productos', 'inventario', 'lotes'].filter(id => modulosVisibles.includes(id));
  
  const itemsOperaciones = [...itemsRubro, ...itemsProd, 'lector_remoto', 'quiosco', 'almacen'];
  if (itemsOperaciones.length > 0) {
    GRUPOS.push({ titulo: '⚙️ OPERACIONES DE RUBRO', items: itemsOperaciones });
  }

  // Grupo 3: REPORTES
  const itemsReportes = ['reportes', 'documentos_fiscales', 'auditoria', 'seniat'].filter(id => modulosVisibles.includes(id));
  if (itemsReportes.length > 0) {
    GRUPOS.push({ titulo: '📊 REPORTES Y FISCAL', items: itemsReportes });
  }

  // Grupo 4: CONFIGURACIÓN
  const itemsConfig = ['perfil', 'usuarios', 'simulador_hka'].filter(id => modulosVisibles.includes(id));
  if (itemsConfig.length > 0) {
    GRUPOS.push({ titulo: '🛠️ CONFIGURACIÓN', items: itemsConfig });
  }

  return (
    <aside className="w-72 bg-slate-900 text-slate-400 flex flex-col shrink-0 h-screen shadow-2xl border-r border-slate-800 animate-fadeIn">
      {/* Brand logo header */}
      <div className="p-8 border-b border-slate-800 bg-slate-900">
        <h1 className="text-xl font-extrabold text-white tracking-tighter italic uppercase flex items-center gap-2">
          <span className="bg-sky-500 text-white p-1 rounded-md text-xs not-italic">G</span>
          Griskmon <span className="text-sky-400">V2</span>
        </h1>
        {inquilino && (
          <p className="text-[10px] text-slate-500 mt-2 font-black uppercase tracking-[0.1em] truncate">
            {esAdmin ? '⚡ SaaS Master' : `🏢 ${inquilino.nombre_empresa}`}
          </p>
        )}
      </div>

      {/* Navigation menus */}
      <nav className="flex-1 overflow-y-auto p-4 space-y-6 bg-slate-900 custom-scrollbar">
        {modulosVisibles.includes('dashboard') && (
          <button
            onClick={() => onCambioVista('dashboard')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold transition-all ${
              vistaActiva === 'dashboard'
                ? 'bg-sky-600 text-white shadow-lg shadow-sky-900/40'
                : 'hover:bg-slate-800 text-slate-400 hover:text-slate-100'
            }`}
          >
            <span>📊</span> Dashboard Principal
          </button>
        )}

        {GRUPOS.map(grupo => {
          const itemsGrupo = grupo.items.filter(id => modulosVisibles.includes(id));
          if (itemsGrupo.length === 0) return null;

          return (
            <div key={grupo.titulo} className="space-y-2">
              <h3 className="px-4 text-[9px] font-black text-slate-600 uppercase tracking-[0.2em]">{grupo.titulo}</h3>
              <div className="space-y-1">
                {itemsGrupo.map(id => {
                  const info = MODULOS_CATALOGO[id];
                  const activo = vistaActiva === id;
                  return (
                    <button
                      key={id}
                      onClick={() => onCambioVista(id)}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs font-bold transition-all ${
                        activo 
                          ? 'bg-sky-600 text-white shadow-lg' 
                          : 'hover:bg-slate-800 text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      <span className="text-base">{info.icono}</span>
                      <span className="truncate">{info.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}

        {esAdmin && (
          <div className="space-y-2">
            <h3 className="px-4 text-[9px] font-black text-indigo-500 uppercase tracking-[0.2em]">⚡ NÚCLEO SaaS</h3>
            <div className="space-y-1">
              {ADMIN_ITEMS.map(item => (
                <button
                  key={item.id}
                  onClick={() => onCambioVista(item.id)}
                  className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs font-bold transition-all ${
                    vistaActiva === item.id
                      ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-900/40'
                      : 'hover:bg-slate-800 text-slate-400'
                  }`}
                >
                  <span className="text-base">{item.icono}</span>
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </nav>

      {/* Sidebar legal metadata footer */}
      <div className="p-5 bg-slate-950 border-t border-slate-800 space-y-3">
        <div className="space-y-1">
          <div className="flex justify-between text-[10px]">
            <span className="text-slate-600 font-bold uppercase tracking-widest">Tasa BCV:</span>
            <span className="text-sky-400 font-black font-mono">{(tasaBCV ?? 0).toFixed(2)} Bs/$</span>
          </div>
          <div className="flex justify-between text-[10px]">
            <span className="text-slate-600 font-bold uppercase tracking-widest">Vigencia:</span>
            <span className="text-slate-500 font-mono">{fechaTasa || 'Hoy'}</span>
          </div>
          <div className="flex justify-between text-[10px]">
            <span className="text-slate-600 font-bold uppercase tracking-widest">Rol:</span>
            <span className="text-emerald-500 font-bold truncate max-w-[120px] uppercase">
              {usuario?.rol || inquilino?.industria || 'Invitado'}
            </span>
          </div>
          {esServicio && (
            <div className="flex justify-between text-[10px]">
              <span className="text-slate-600 font-bold uppercase tracking-widest">Turno:</span>
              <span className={turnoActivo ? "text-emerald-400 font-bold" : "text-amber-400 font-bold"}>
                {turnoActivo ? `#${turnoActivo.turno?.numero_turno || 'Activo'}` : 'Sin Turno'}
              </span>
            </div>
          )}
        </div>
        
        {/* Conector/Simulador Impresora Fiscal */}
        {inquilino && usuario?.rol !== 'SENIAT' && <ImpresoraFiscal />}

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
