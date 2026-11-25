import React, { useState, useEffect } from 'react';
import { useApp } from '../context/useApp';
import { api } from '../api';
import toast from 'react-hot-toast';

const VENEZUELA_ESTADOS = {
  'Distrito Capital': ['Libertador'],
  'Miranda': ['Chacao', 'Baruta', 'Sucre', 'El Hatillo', 'Plaza', 'Zamora'],
  'Zulia': ['Maracaibo', 'San Francisco', 'Cabimas', 'Lagunillas'],
  'Carabobo': ['Valencia', 'Naguanagua', 'San Diego', 'Guacara'],
  'Aragua': ['Girardot', 'Santiago Mariño', 'Ribas'],
  'Lara': ['Iribarren', 'Palavecino', 'Torres']
};

export default function Perfil() {
  const { usuario, inquilino, tasaBCV, fechaTasa } = useApp();
  
  // Estados de edición del Operador (Usuario)
  const [editandoOperador, setEditandoOperador] = useState(false);
  const [fOperador, setFOperador] = useState({
    nombre_completo: usuario?.nombre || '',
    password: ''
  });

  // Estados de edición del Inquilino (Empresa)
  const [editandoInquilino, setEditandoInquilino] = useState(false);
  const [datosPerfil, setDatosPerfil] = useState(null);
  const [fInquilino, setFInquilino] = useState({
    nombre_empresa: '',
    subdominio: '',
    estado: '',
    municipio: '',
    direccion: '',
    telefono_principal: '',
    email_fiscal: '',
    logo_url: '',
    tipo_contribuyente: 'Ordinario',
    porcentaje_retencion_iva: '0.00',
    numero_patente_municipal: '',
    rep_legal_nombre: '',
    rep_legal_cedula: '',
    rep_legal_cargo: ''
  });

  // Tasa cambiaria
  const [nuevaTasa, setNuevaTasa] = useState('');
  const [cargandoTasa, setCargandoTasa] = useState(false);
  const [cargandoOperador, setCargandoOperador] = useState(false);
  const [cargandoInquilino, setCargandoInquilino] = useState(false);

  // Cargar perfil completo de la empresa desde el servidor
  useEffect(() => {
    async function cargarPerfil() {
      try {
        const list = await api.admin.suscriptores();
        const cur = list.find(s => s.rif.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() ===
          inquilino.rif.replace(/[^a-zA-Z0-9]/g, '').toLowerCase());
        if (cur) {
          setDatosPerfil(cur);
          
          let estado = '';
          let municipio = '';
          let direccion = '';
          try {
            if (cur.direccion_fiscal) {
              const parsedDir = JSON.parse(cur.direccion_fiscal);
              estado = parsedDir.estado || '';
              municipio = parsedDir.municipio || '';
              direccion = parsedDir.direccion || '';
            }
          } catch {
            direccion = cur.direccion_fiscal || '';
          }

          setFInquilino({
            nombre_empresa: cur.nombre_empresa || '',
            subdominio: cur.subdominio || '',
            estado,
            municipio,
            direccion,
            telefono_principal: cur.telefono_principal || '',
            email_fiscal: cur.email_fiscal || '',
            logo_url: cur.logo_url || '',
            tipo_contribuyente: cur.tipo_contribuyente || 'Ordinario',
            porcentaje_retencion_iva: cur.porcentaje_retencion_iva || '0.00',
            numero_patente_municipal: cur.numero_patente_municipal || '',
            rep_legal_nombre: cur.rep_legal_nombre || '',
            rep_legal_cedula: cur.rep_legal_cedula || '',
            rep_legal_cargo: cur.rep_legal_cargo || ''
          });
        }
      } catch (err) {
        console.error('Error al cargar ficha del suscriptor:', err);
      }
    }
    if (inquilino?.rif) {
      cargarPerfil();
    }
  }, [inquilino]);

  // Si cambia el Estado en el desglose, resetear el Municipio
  const handleEstadoChange = (e) => {
    const nuevoEstado = e.target.value;
    setFInquilino(prev => ({
      ...prev,
      estado: nuevoEstado,
      municipio: ''
    }));
  };

  const handleOperadorSubmit = async (e) => {
    e.preventDefault();
    if (!fOperador.nombre_completo.trim()) {
      toast.error('El nombre completo no puede estar vacío.');
      return;
    }

    setCargandoOperador(true);
    try {
      const payload = { nombre_completo: fOperador.nombre_completo };
      if (fOperador.password.trim()) {
        payload.password = fOperador.password.trim();
      }

      await api.usuarios.actualizar(usuario.id, payload);
      toast.success('¡Perfil de operador actualizado exitosamente!');

      const uSesion = JSON.parse(sessionStorage.getItem('griskmon_usuario_interno') || '{}');
      uSesion.nombre_completo = fOperador.nombre_completo;
      sessionStorage.setItem('griskmon_usuario_interno', JSON.stringify(uSesion));

      setEditandoOperador(false);
      setFOperador(prev => ({ ...prev, password: '' }));

      setTimeout(() => window.location.reload(), 1000);
    } catch (err) {
      toast.error(err.message || 'Error al actualizar datos de operador.');
    } finally {
      setCargandoOperador(false);
    }
  };

  const handleInquilinoSubmit = async (e) => {
    e.preventDefault();
    if (!fInquilino.nombre_empresa.trim()) {
      toast.error('La razón social de la empresa no puede estar vacía.');
      return;
    }

    // Validación sintáctica del RIF
    const RIF_REGEX = /^[VJG]-?\d{8}-?\d$/i;
    if (datosPerfil?.rif && !RIF_REGEX.test(datosPerfil.rif)) {
      toast.error('La sintaxis del RIF del contribuyente es inválida.');
      return;
    }

    // Regla de control fiscal para Especiales
    if (fInquilino.tipo_contribuyente === 'Especial') {
      const ret = parseFloat(fInquilino.porcentaje_retencion_iva);
      if (ret !== 75.00 && ret !== 100.00) {
        toast.error('Para contribuyentes Especiales, el porcentaje de retención de IVA debe ser 75.00% o 100.00%.');
        return;
      }
    }

    setCargandoInquilino(true);
    try {
      const dirFiscalObj = {
        estado: fInquilino.estado,
        municipio: fInquilino.municipio,
        direccion: fInquilino.direccion
      };

      const payload = {
        nombre_empresa: fInquilino.nombre_empresa.trim(),
        subdominio: fInquilino.subdominio.trim() || null,
        direccion_fiscal: JSON.stringify(dirFiscalObj),
        telefono_principal: fInquilino.telefono_principal.trim() || null,
        email_fiscal: fInquilino.email_fiscal.trim() || null,
        logo_url: fInquilino.logo_url.trim() || null,
        tipo_contribuyente: fInquilino.tipo_contribuyente,
        porcentaje_retencion_iva: fInquilino.tipo_contribuyente === 'Especial' 
          ? parseFloat(fInquilino.porcentaje_retencion_iva) 
          : 0.00,
        numero_patente_municipal: fInquilino.numero_patente_municipal.trim() || null,
        rep_legal_nombre: fInquilino.rep_legal_nombre.trim() || null,
        rep_legal_cedula: fInquilino.rep_legal_cedula.trim() || null,
        rep_legal_cargo: fInquilino.rep_legal_cargo.trim() || null
      };

      const resultado = await api.admin.actualizarSuscriptor(inquilino.rif, payload);
      toast.success('¡Ficha fiscal del inquilino actualizada exitosamente!');

      // Actualizar SessionStorage para propagación inmediata
      const inqSesion = JSON.parse(sessionStorage.getItem('griskmon_inquilino') || '{}');
      inqSesion.nombre_empresa = resultado.nombre_empresa;
      inqSesion.subdominio = resultado.subdominio;
      inqSesion.tipo_contribuyente = resultado.tipo_contribuyente;
      sessionStorage.setItem('griskmon_inquilino', JSON.stringify(inqSesion));

      setEditandoInquilino(false);

      setTimeout(() => window.location.reload(), 1000);
    } catch (err) {
      toast.error(err.message || 'Error al actualizar ficha de la empresa.');
    } finally {
      setCargandoInquilino(false);
    }
  };

  const handleManualTasaSubmit = async (e) => {
    e.preventDefault();
    const tasa = parseFloat(nuevaTasa);
    if (isNaN(tasa) || tasa <= 0) {
      toast.error('Por favor ingrese un valor de tasa válido.');
      return;
    }
    setCargandoTasa(true);
    try {
      await api.tasas.registrar({
        codigo_divisa: 'VES',
        monto_tasa: tasa,
        fecha_vigencia: new Date().toISOString().split('T')[0],
        usuario_registro: usuario?.nombre || 'Dueño'
      });
      toast.success('Nueva tasa de cambio registrada con éxito.');
      setNuevaTasa('');
      setTimeout(() => window.location.reload(), 1000);
    } catch (err) {
      toast.error(err.message || 'Error al registrar tasa cambiaria.');
    } finally {
      setCargandoTasa(false);
    }
  };

  const isSuperAdmin = usuario?.rol === 'Admin';
  // Bloquear campos de RIF y Razón Social si ya han sido guardados
  const isRifLocked = true; // El RIF es la clave de tenant, siempre bloqueado en perfil
  const isRazonSocialLocked = !!datosPerfil?.nombre_empresa && !isSuperAdmin;

  return (
    <div className="space-y-8 animate-fadeIn">
      {/* Cabecera */}
      <div>
        <h1 className="text-3xl font-black text-slate-900 tracking-tight">👤 Configuración & Perfil</h1>
        <p className="text-xs text-slate-500 font-bold uppercase tracking-widest mt-1">
          Ficha fiscal, representantes legales, controles de retención y monitor BCV
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        
        {/* Lado Izquierdo: Operador y Tasa de Cambio */}
        <div className="lg:col-span-1 space-y-8">
          
          {/* Ficha de Operador */}
          <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm hover:scale-[1.01] transition-transform">
            <div className="flex justify-between items-center border-b border-slate-100 pb-2 mb-4">
              <h2 className="text-xs font-black text-slate-900 uppercase tracking-widest">
                👤 Ficha de Operador
              </h2>
              <button 
                onClick={() => setEditandoOperador(!editandoOperador)}
                className="text-[10px] font-black text-sky-600 uppercase hover:underline"
              >
                {editandoOperador ? '✕ Cancelar' : '✍️ Editar'}
              </button>
            </div>

            {!editandoOperador ? (
              <div className="space-y-4">
                <div className="text-center py-6 bg-slate-50 rounded-2xl border border-slate-100">
                  <span className="text-4xl">👨‍💻</span>
                  <h3 className="text-base font-black text-slate-900 mt-2">{usuario?.nombre || 'Usuario Administrativo'}</h3>
                  <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest font-mono">@{usuario?.usuario || 'admin'}</p>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="flex justify-between border-b border-slate-100 py-2">
                    <span className="font-bold text-slate-400 uppercase tracking-wider">Rol de Acceso:</span>
                    <span className="font-black text-emerald-600 uppercase bg-emerald-50 px-2 py-0.5 rounded border border-emerald-100">{usuario?.rol || 'DUEÑO'}</span>
                  </div>
                  <div className="flex justify-between border-b border-slate-100 py-2">
                    <span className="font-bold text-slate-400 uppercase tracking-wider">Centro Asignado:</span>
                    <span className="font-bold text-slate-700">{usuario?.centro_costo || 'Global'}</span>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="font-bold text-slate-400 uppercase tracking-wider">Estado de Sesión:</span>
                    <span className="text-emerald-500 font-black flex items-center gap-1">🟢 Activo</span>
                  </div>
                </div>
              </div>
            ) : (
              <form onSubmit={handleOperadorSubmit} className="space-y-4 pt-2">
                <div className="space-y-1">
                  <label className="text-[9px] font-black text-slate-500 uppercase">Nombre Completo del Responsable</label>
                  <input 
                    type="text"
                    value={fOperador.nombre_completo}
                    onChange={(e) => setFOperador({ ...fOperador, nombre_completo: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[9px] font-black text-slate-500 uppercase">Nueva Clave (Vacío para conservar actual)</label>
                  <input 
                    type="password"
                    placeholder="••••••••"
                    value={fOperador.password}
                    onChange={(e) => setFOperador({ ...fOperador, password: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400"
                  />
                </div>
                <button
                  type="submit"
                  disabled={cargandoOperador}
                  className="w-full bg-slate-900 hover:bg-slate-800 text-white font-black text-xs py-3 rounded-2xl uppercase transition-all shadow-md"
                >
                  {cargandoOperador ? '⏳ Guardando...' : '💾 Guardar Cambios'}
                </button>
              </form>
            )}
          </div>

          {/* Dólar BCV Scraper */}
          <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm hover:scale-[1.01] transition-transform">
            <h2 className="text-xs font-black text-slate-900 uppercase tracking-widest border-b border-slate-100 pb-2 mb-4 flex items-center gap-2">
              💱 Tasa de Cambio BCV Diaria
            </h2>

            <div className="bg-sky-50 border border-sky-100 rounded-2xl p-4 text-center mb-4">
              <span className="text-3xl">🇻🇪</span>
              <h3 className="text-2xl font-black text-sky-950 font-mono mt-1">{tasaBCV.toFixed(2)} Bs.</h3>
              <p className="text-[9px] text-sky-600 font-bold uppercase tracking-widest mt-0.5">Tasa Oficial de Hoy (BCV)</p>
              <p className="text-[9px] text-slate-400 font-bold mt-1 font-mono">Vigencia: {fechaTasa || new Date().toLocaleDateString('es-VE')}</p>
            </div>

            <p className="text-[10px] text-slate-500 font-semibold leading-relaxed mb-4">
              * El sistema ejecuta un proceso programado (cron) que realiza scraping diario a la página oficial del BCV. 
              Esta tasa se propaga automáticamente a todos los módulos de facturación, compras y balances.
            </p>

            <form onSubmit={handleManualTasaSubmit} className="space-y-2 pt-2 border-t border-slate-100">
              <label className="block text-[9px] font-black text-slate-500 uppercase tracking-wider">Ajuste Manual Tasa Cambiaria (USD/VES)</label>
              <div className="flex gap-2">
                <input 
                  type="number" 
                  step="0.01" 
                  placeholder="0.00 Bs." 
                  value={nuevaTasa}
                  onChange={(e) => setNuevaTasa(e.target.value)}
                  className="flex-1 text-xs font-bold px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400"
                  required
                />
                <button 
                  type="submit"
                  disabled={cargandoTasa}
                  className="bg-sky-600 hover:bg-sky-500 text-white font-black text-[10px] uppercase tracking-wider px-4 py-2 rounded-xl transition-all"
                >
                  {cargandoTasa ? 'Ajustando...' : 'Aplicar'}
                </button>
              </div>
            </form>
          </div>

        </div>

        {/* Lado Derecho (Columnas 2 y 3): Ficha Fiscal e Identificación Completa de la Empresa */}
        <div className="lg:col-span-2">
          
          <div className="bg-white border border-slate-200 rounded-3xl p-8 shadow-sm flex flex-col justify-between hover:scale-[1.005] transition-transform">
            
            <div className="flex justify-between items-center border-b border-slate-100 pb-3 mb-6">
              <div>
                <h2 className="text-sm font-black text-slate-900 uppercase tracking-widest flex items-center gap-2">
                  🏢 Ficha Fiscal del Inquilino (SaaS)
                </h2>
                <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider mt-0.5">Control de tributos, direcciones desglosadas y representantes</p>
              </div>
              <button 
                onClick={() => setEditandoInquilino(!editandoInquilino)}
                className="bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-black uppercase tracking-wider px-4 py-2 rounded-xl shadow transition-all"
              >
                {editandoInquilino ? '✕ Cancelar' : '✍️ Editar Ficha'}
              </button>
            </div>

            {!editandoInquilino ? (
              // VISTA LECTURA DETALLADA
              <div className="space-y-6">
                
                {/* Cabecera del Inquilino */}
                <div className="flex items-center gap-5 p-5 bg-slate-50 rounded-2xl border border-slate-100">
                  <div className="text-4xl bg-slate-200/80 p-3.5 rounded-2xl">
                    {fInquilino.logo_url ? (
                      <img src={fInquilino.logo_url} alt="Logo" className="w-12 h-12 object-contain rounded" onError={(e) => { e.target.style.display='none' }} />
                    ) : '🏢'}
                  </div>
                  <div>
                    <h3 className="text-lg font-black text-slate-950">{inquilino?.nombre_empresa || 'Empresa No Identificada'}</h3>
                    <div className="flex flex-wrap items-center gap-2.5 mt-1 text-[10px] font-bold">
                      <span className="font-mono text-sky-600 font-black">{inquilino?.rif || 'N/A'}</span>
                      <span className="text-slate-300">•</span>
                      <span className="text-indigo-600 uppercase tracking-wider">{inquilino?.industria || 'General'}</span>
                      <span className="text-slate-300">•</span>
                      <span className="text-slate-500 font-mono">{fInquilino.subdominio ? `${fInquilino.subdominio}.griskmon.com` : 'Subdominio no configurado'}</span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-8 text-xs">
                  
                  {/* Bloque 1: Identificación y Contacto */}
                  <div className="space-y-4 bg-slate-50/50 p-5 rounded-2xl border border-slate-100">
                    <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest border-b border-slate-200/60 pb-1.5">📌 Identificación & Dirección</h4>
                    
                    <div className="space-y-3">
                      <div>
                        <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider block">Dirección Fiscal Completa</span>
                        <p className="font-semibold text-slate-800 leading-relaxed mt-0.5">
                          {fInquilino.estado ? (
                            <span>
                              <b>Estado:</b> {fInquilino.estado} · <b>Municipio:</b> {fInquilino.municipio} <br/>
                              <b>Dirección:</b> {fInquilino.direccion || 'Sin dirección específica'}
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">No suministrada</span>
                          )}
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider block">Teléfono de Contacto</span>
                          <p className="font-bold text-slate-800 mt-0.5">{fInquilino.telefono_principal || 'No suministrado'}</p>
                        </div>
                        <div>
                          <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider block">Correo Electrónico Fiscal</span>
                          <p className="font-bold text-slate-800 mt-0.5 truncate">{fInquilino.email_fiscal || 'No suministrado'}</p>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Bloque 2: Atributos Fiscales y Control */}
                  <div className="space-y-4 bg-slate-50/50 p-5 rounded-2xl border border-slate-100">
                    <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest border-b border-slate-200/60 pb-1.5">⚖️ Control Fiscal (SENIAT)</h4>
                    
                    <div className="space-y-3">
                      <div className="flex justify-between items-center py-1 border-b border-slate-100">
                        <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider">Tipo Contribuyente</span>
                        <span className={`px-2 py-0.5 rounded-[4px] font-black text-[9px] uppercase border ${
                          fInquilino.tipo_contribuyente === 'Especial'
                            ? 'bg-rose-50 border-rose-100 text-rose-600'
                            : fInquilino.tipo_contribuyente === 'Exento'
                              ? 'bg-amber-50 border-amber-100 text-amber-600'
                              : 'bg-emerald-50 border-emerald-100 text-emerald-600'
                        }`}>
                          {fInquilino.tipo_contribuyente}
                        </span>
                      </div>

                      <div className="flex justify-between items-center py-1 border-b border-slate-100">
                        <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider">Retención de IVA</span>
                        <span className="font-black text-slate-800 font-mono">{parseFloat(fInquilino.porcentaje_retencion_iva).toFixed(2)}%</span>
                      </div>

                      <div>
                        <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider block">Número Patente Municipal</span>
                        <p className="font-bold text-slate-800 mt-0.5">{fInquilino.numero_patente_municipal || 'No suministrada'}</p>
                      </div>
                    </div>
                  </div>

                </div>

                {/* Bloque 3: Representación Legal */}
                <div className="bg-slate-50/50 p-5 rounded-2xl border border-slate-100 text-xs">
                  <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest border-b border-slate-200/60 pb-1.5 mb-3">💼 Propietario / Representante Legal</h4>
                  
                  {fInquilino.rep_legal_nombre ? (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider block">Nombre Completo</span>
                        <p className="font-bold text-slate-800 mt-0.5">{fInquilino.rep_legal_nombre}</p>
                      </div>
                      <div>
                        <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider block">Documento de Cédula</span>
                        <p className="font-bold text-slate-800 font-mono mt-0.5">{fInquilino.rep_legal_cedula}</p>
                      </div>
                      <div>
                        <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider block">Cargo / Relación</span>
                        <p className="font-bold text-slate-800 mt-0.5 uppercase text-[10px] tracking-wide">{fInquilino.rep_legal_cargo}</p>
                      </div>
                    </div>
                  ) : (
                    <p className="text-slate-400 italic">Datos de representación legal no registrados.</p>
                  )}
                </div>

                {/* Licencia y Módulos */}
                <div className="space-y-1.5 pt-4 border-t border-slate-100">
                  <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Módulos Habilitados en Licencia</span>
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {(Array.isArray(inquilino?.modulos) ? inquilino.modulos : ['General']).map(mod => (
                      <span key={mod} className="bg-slate-100 border border-slate-200 px-3 py-1 rounded-xl text-[9px] font-black text-slate-600 uppercase tracking-wider">
                        {mod}
                      </span>
                    ))}
                  </div>
                </div>

              </div>
            ) : (
              // FORMULARIO DE EDICIÓN FISCAL COMPLETO
              <form onSubmit={handleInquilinoSubmit} className="space-y-6 pt-2 text-xs">
                
                {/* SECCIÓN 1: Identificación y Contacto */}
                <div className="space-y-4 p-5 bg-slate-50 rounded-2xl border border-slate-200">
                  <h3 className="text-[10px] font-black text-indigo-600 uppercase tracking-widest">1. Atributos de Identificación</h3>
                  
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[9px] font-black text-slate-500 uppercase mb-1">Razón Social *</label>
                      <input 
                        type="text"
                        value={fInquilino.nombre_empresa}
                        onChange={(e) => setFInquilino({ ...fInquilino, nombre_empresa: e.target.value })}
                        disabled={isRazonSocialLocked}
                        className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:outline-none focus:border-slate-400 disabled:bg-slate-100 disabled:text-slate-400"
                        required
                      />
                      {isRazonSocialLocked && (
                        <p className="text-[8px] text-slate-400 font-bold uppercase mt-1">⚠️ Bloqueado. Solo SuperAdmin puede modificarlo en auditoría.</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-[9px] font-black text-slate-500 uppercase mb-1">RIF del Contribuyente</label>
                      <input 
                        type="text"
                        value={datosPerfil?.rif || ''}
                        disabled={isRifLocked}
                        className="w-full text-xs font-bold font-mono text-sky-600 px-4 py-2.5 rounded-xl bg-slate-100 border border-slate-200 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Dirección Fiscal en Cascada */}
                  <div className="space-y-3">
                    <label className="block text-[9px] font-black text-slate-500 uppercase">Dirección Fiscal Desglosada en Cascada *</label>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <select 
                          value={fInquilino.estado}
                          onChange={handleEstadoChange}
                          className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:outline-none"
                          required
                        >
                          <option value="">— Seleccionar Estado —</option>
                          {Object.keys(VENEZUELA_ESTADOS).map(est => (
                            <option key={est} value={est}>{est}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <select 
                          value={fInquilino.municipio}
                          onChange={(e) => setFInquilino({ ...fInquilino, municipio: e.target.value })}
                          className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:outline-none"
                          disabled={!fInquilino.estado}
                          required
                        >
                          <option value="">— Seleccionar Municipio —</option>
                          {fInquilino.estado && VENEZUELA_ESTADOS[fInquilino.estado].map(mun => (
                            <option key={mun} value={mun}>{mun}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <textarea 
                        rows="2"
                        placeholder="Avenida, calle, edificio, local, oficina..."
                        value={fInquilino.direccion}
                        onChange={(e) => setFInquilino({ ...fInquilino, direccion: e.target.value })}
                        className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:outline-none"
                        required
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-[9px] font-black text-slate-500 uppercase mb-1">Teléfono Principal</label>
                      <input 
                        type="text"
                        placeholder="Ej: 0212-1234567"
                        value={fInquilino.telefono_principal}
                        onChange={(e) => setFInquilino({ ...fInquilino, telefono_principal: e.target.value })}
                        className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:outline-none"
                      />
                    </div>

                    <div className="md:col-span-2">
                      <label className="block text-[9px] font-black text-slate-500 uppercase mb-1">Email Fiscal</label>
                      <input 
                        type="email"
                        placeholder="Ej: admin@negocio.com"
                        value={fInquilino.email_fiscal}
                        onChange={(e) => setFInquilino({ ...fInquilino, email_fiscal: e.target.value })}
                        className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[9px] font-black text-slate-500 uppercase mb-1">URL de Logo de Empresa (PNG / JPG)</label>
                    <input 
                      type="text"
                      placeholder="https://..."
                      value={fInquilino.logo_url}
                      onChange={(e) => setFInquilino({ ...fInquilino, logo_url: e.target.value })}
                      className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:outline-none"
                    />
                  </div>
                </div>

                {/* SECCIÓN 2: Control Fiscal */}
                <div className="space-y-4 p-5 bg-slate-50 rounded-2xl border border-slate-200">
                  <h3 className="text-[10px] font-black text-indigo-600 uppercase tracking-widest">2. Atributos de Control Fiscal (SENIAT / Alcaldía)</h3>
                  
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-[9px] font-black text-slate-500 uppercase mb-1">Tipo Contribuyente *</label>
                      <select 
                        value={fInquilino.tipo_contribuyente}
                        onChange={(e) => {
                          const val = e.target.value;
                          setFInquilino(prev => ({
                            ...prev,
                            tipo_contribuyente: val,
                            // Si deja de ser especial, el porcentaje vuelve a 0
                            porcentaje_retencion_iva: val === 'Especial' ? '75.00' : '0.00'
                          }));
                        }}
                        className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:outline-none"
                      >
                        <option value="Ordinario">Ordinario</option>
                        <option value="Especial">Especial</option>
                        <option value="Exento">Exento</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[9px] font-black text-slate-500 uppercase mb-1">Porcentaje de Retención IVA (%)</label>
                      <select 
                        value={fInquilino.porcentaje_retencion_iva}
                        onChange={(e) => setFInquilino({ ...fInquilino, porcentaje_retencion_iva: e.target.value })}
                        className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:outline-none"
                        disabled={fInquilino.tipo_contribuyente !== 'Especial'}
                      >
                        {fInquilino.tipo_contribuyente === 'Especial' ? (
                          <>
                            <option value="75.00">75.00 % (General)</option>
                            <option value="100.00">100.00 % (Total)</option>
                          </>
                        ) : (
                          <option value="0.00">0.00 %</option>
                        )}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[9px] font-black text-slate-500 uppercase mb-1">Patente Municipal / Licencia</label>
                      <input 
                        type="text"
                        placeholder="Ej: PM-12345-0"
                        value={fInquilino.numero_patente_municipal}
                        onChange={(e) => setFInquilino({ ...fInquilino, numero_patente_municipal: e.target.value.toUpperCase() })}
                        className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* SECCIÓN 3: Representación Legal */}
                <div className="space-y-4 p-5 bg-slate-50 rounded-2xl border border-slate-200">
                  <h3 className="text-[10px] font-black text-indigo-600 uppercase tracking-widest">3. Propietario / Responsable Legal</h3>
                  
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-[9px] font-black text-slate-500 uppercase mb-1">Nombre Representante</label>
                      <input 
                        type="text"
                        placeholder="Nombre completo"
                        value={fInquilino.rep_legal_nombre}
                        onChange={(e) => setFInquilino({ ...fInquilino, rep_legal_nombre: e.target.value })}
                        className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[9px] font-black text-slate-500 uppercase mb-1">Cédula Identidad</label>
                      <input 
                        type="text"
                        placeholder="Ej: V-12345678"
                        value={fInquilino.rep_legal_cedula}
                        onChange={(e) => setFInquilino({ ...fInquilino, rep_legal_cedula: e.target.value.toUpperCase() })}
                        className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[9px] font-black text-slate-500 uppercase mb-1">Cargo</label>
                      <input 
                        type="text"
                        placeholder="Ej: Presidente / Propietario"
                        value={fInquilino.rep_legal_cargo}
                        onChange={(e) => setFInquilino({ ...fInquilino, rep_legal_cargo: e.target.value })}
                        className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-white border border-slate-200 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex gap-4">
                  <button
                    type="submit"
                    disabled={cargandoInquilino}
                    className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs py-3.5 rounded-2xl uppercase transition-all shadow-md"
                  >
                    {cargandoInquilino ? '⏳ Guardando Ficha...' : '💾 Guardar Datos del Perfil'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditandoInquilino(false)}
                    className="bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-xs px-6 py-3.5 rounded-2xl uppercase transition-all border border-slate-200"
                  >
                    ✕ Cancelar
                  </button>
                </div>
              </form>
            )}

          </div>

        </div>

      </div>
    </div>
  );
}
