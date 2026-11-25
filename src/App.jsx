import React, { useState } from 'react';
import { Toaster } from 'react-hot-toast';
import { AppProvider } from './context/AppContext';
import { useApp } from './context/useApp';
import Sidebar from './components/Sidebar';
import Login from './views/Login';
import Dashboard from './views/Dashboard';
import Facturador from './views/Facturador';
import Tienda from './views/Tienda';
import Compras from './views/Compras';
import Lotes from './views/Lotes';
import Productos from './views/Productos';
import NotasCredito from './views/NotasCredito';
import Bancos from './views/Bancos';
import SeniatAuditor from './views/SeniatAuditor';
import AdminMaster from './views/AdminMaster';
import Hoteleria from './views/Hoteleria';
import BarRack from './views/BarRack';
import PuestosConfig from './views/PuestosConfig';
import CocinaPanel from './views/CocinaPanel';
import Perfil from './views/Perfil';
import SimuladorHKA from './views/SimuladorHKA';
import LectorRemoto from './views/LectorRemoto';
import Quiosco from './views/Quiosco';
import AlmacenPanel from './views/AlmacenPanel';

const VISTAS = {
  dashboard:           Dashboard,
  ventas:              Facturador,
  tienda:              Tienda,
  compras:             Compras,
  lotes:               Lotes,
  productos:           Productos,
  notas_credito:       NotasCredito,
  bancos:              Bancos,
  seniat:              SeniatAuditor,
  admin:               AdminMaster,
  hoteleria:           Hoteleria,
  barrack:             BarRack,
  puestos_config:      PuestosConfig,
  cocina:              CocinaPanel,
  perfil:              Perfil,
  // Fallbacks for other roles
  inventario:          Lotes,
  inventario_centro:   Lotes,
  documentos_fiscales: NotasCredito,
  auditoria:           SeniatAuditor,
  usuarios:            AdminMaster,
  caja:                Bancos,
  cxc:                 Bancos,
  cxp:                 Bancos,
  simulador_hka:       SimuladorHKA,
  lector_remoto:       LectorRemoto,
  quiosco:             Quiosco,
  almacen:             AlmacenPanel,
};

function vistaPrincipalPorModulo(inquilino) {
  const modulos = Array.isArray(inquilino?.modulos) ? inquilino.modulos : [];
  if (modulos.length === 0) return 'dashboard';

  const modulo = String(modulos[0] || '').toLowerCase();
  if (modulo === 'hoteleria') return 'hoteleria';
  if (modulo === 'supermercado' || modulo === 'tienda') return 'tienda';
  if (modulo === 'bar' || modulo === 'restaurante') return 'barrack';
  return 'dashboard';
}

function AppInterna() {
  const { inquilino, usuario } = useApp();
  const [vistaActiva, setVistaActiva] = useState(null);
  const [sidebarAbierto, setSidebarAbierto] = useState(false);

  if (!inquilino) {
    return <Login />;
  }

  const vistaDefault = (() => {
    if (usuario?.rol === 'SENIAT') return 'seniat';
    if (inquilino?.esAdmin) return 'admin';
    if (inquilino?.portal === 'servicio') {
      const rol = usuario?.rol;
      if (rol === 'Cocina') return 'cocina';
      if (rol === 'Barman' || rol === 'Mesonero') return 'barrack';
      if (rol === 'Recepcionista') return 'hoteleria';
      if (rol === 'Cajero') return 'tienda';
      if (rol === 'Auditor') return 'seniat';
    }
    return vistaPrincipalPorModulo(inquilino);
  })();

  const vista = vistaActiva || vistaDefault;
  const VistaActual = VISTAS[vista] ?? Dashboard;

  return (
    <div className="flex h-screen overflow-hidden bg-slate-50 font-sans relative">
      
      {/* Overlay para móvil cuando el sidebar está abierto */}
      {sidebarAbierto && (
        <div 
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-40 md:hidden" 
          onClick={() => setSidebarAbierto(false)}
        />
      )}

      {/* Wrapper del Sidebar con transición off-canvas en móvil */}
      <div className={`fixed inset-y-0 left-0 z-50 transform ${sidebarAbierto ? 'translate-x-0' : '-translate-x-full'} md:relative md:translate-x-0 transition-transform duration-300 ease-in-out`}>
        <Sidebar
          vistaActiva={vista}
          onCambioVista={(v) => {
            setVistaActiva(v);
            setSidebarAbierto(false); // Auto-cerrar en móvil al seleccionar
          }}
        />
      </div>

      <main className="flex-1 h-full flex flex-col overflow-hidden bg-slate-50 relative">
        {/* Cabecera Móvil (solo visible en dispositivos pequeños) */}
        <div className="md:hidden flex items-center justify-between p-4 bg-slate-900 text-white shadow-xl z-30 shrink-0">
          <h1 className="text-sm font-extrabold flex items-center gap-2 uppercase tracking-tighter">
            <span className="bg-sky-500 text-white px-2 py-0.5 rounded text-[10px]">G</span>
            Griskmon <span className="text-sky-400">V2</span>
          </h1>
          <button 
            onClick={() => setSidebarAbierto(true)} 
            className="w-8 h-8 flex items-center justify-center bg-slate-800 hover:bg-slate-700 rounded-lg text-lg transition-colors"
          >
            ☰
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 md:p-8">
          <VistaActual onIrA={setVistaActiva} />
        </div>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <AppInterna />
      <Toaster position="bottom-right" />
    </AppProvider>
  );
}
