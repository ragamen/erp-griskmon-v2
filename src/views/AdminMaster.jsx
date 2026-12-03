import React, { useState, useEffect } from 'react';
import { api } from '../api';

const CATALOGO_INDUSTRIAS = [
  { id: 'General',     emoji: '🏪', label: 'Comercio General',       plantilla: 'Inventario, Facturación SENIAT, Quiosco Bot, Almacén' },
  { id: 'Tienda',      emoji: '🛒', label: 'Tienda',                 plantilla: 'Control Inventario, Facturación Rápida, Quiosco Bot, Almacén' },
  { id: 'Ferreteria',  emoji: '🔧', label: 'Ferretería',             plantilla: 'Inventario Técnico, Facturación, Despacho Almacén, Agente QR Ferretero' },
  { id: 'Panaderia',   emoji: '🥖', label: 'Panadería / Pastelería', plantilla: 'Horneado y Combos, Facturación, Almacén, Agente QR Panadería' },
  { id: 'Farmacia',    emoji: '💊', label: 'Farmacia',               plantilla: 'Control Inventario Lotes FIFO/FEFO, Facturación, Quiosco Bot, Almacén' },
  { id: 'Supermercado',emoji: '🛍️', label: 'Supermercado',           plantilla: 'POS Rápido, Inventario Alto Volumen, Facturación, Quiosco Bot, Almacén' },
  { id: 'Restaurante', emoji: '🍽️', label: 'Restaurante',            plantilla: 'Carta QR App Delivery c/ Extras, 4 Mesas Iniciales, Cocina KDS, Facturación' },
  { id: 'Bar',         emoji: '🍺', label: 'Bar / Lounge',           plantilla: 'Carta QR App Delivery, Mesas y Barra, Cocina/Barra KDS, Facturación' },
  { id: 'Hoteleria',   emoji: '🏨', label: 'Hotelería / Turismo',    plantilla: 'Habitaciones, Folios INATUR 1%, MINTUR, Facturación, Concierge QR' },
  { id: 'Servicios',   emoji: '⚙️', label: 'Servicios',              plantilla: 'Facturación de Servicios, Libros Fiscales, Tesorería y Agente QR' },
];

const ICONOS_INDUSTRIA = Object.fromEntries(CATALOGO_INDUSTRIAS.map(i => [i.id, i.emoji]));
const PLANTILLAS_INDUSTRIA = Object.fromEntries(CATALOGO_INDUSTRIAS.map(i => [i.id, i.plantilla]));

export default function AdminMaster() {
  const [listaEmpresas, setListaEmpresas] = useState([]);
  const [estaCargando, setEstaCargando] = useState(true);
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [estaGuardando, setEstaGuardando] = useState(false);
  const [notificacion, setNotificacion] = useState(null);
  const [credencialesProvision, setCredencialesProvision] = useState(null);

  const [datosFormulario, setDatosFormulario] = useState({
    rif: '', nombre_empresa: '', industria: 'General', passwordDueño: ''
  });

  // Estado para probar Handshake de Periféricos
  const [handshakeForm, setHandshakeForm] = useState({
    rif: '', tipo_emision: 'DIGITAL', token: '', serial_maquina: ''
  });
  const [handshakeResultado, setHandshakeResultado] = useState(null);
  const [handshakeCargando, setHandshakeCargando] = useState(false);

  // Estado para Onboarding API
  const [onboardingRif, setOnboardingRif] = useState('');
  const [onboardingJson, setOnboardingJson] = useState('');
  const [onboardingResultado, setOnboardingResultado] = useState(null);
  const [onboardingCargando, setOnboardingCargando] = useState(false);

  const obtenerEmpresas = async () => {
    try {
      const data = await api.admin.suscriptores();
      setListaEmpresas(data || []);
    } catch (error) {
      setNotificacion({ tipo: 'error', texto: 'No se pudo conectar con el servidor central.' });
    } finally {
      setEstaCargando(false);
    }
  };

  useEffect(() => { obtenerEmpresas(); }, []);

  const procesarRegistro = async (evento) => {
    evento.preventDefault();
    setEstaGuardando(true);
    setNotificacion(null);
    setCredencialesProvision(null);
    try {
      const resultado = await api.admin.crearSuscriptor(datosFormulario);
      setNotificacion({ tipo: 'ok', texto: `✅ Empresa aprovisionada con éxito en esquema físico emp_${datosFormulario.rif.replace(/[^a-zA-Z0-9]/g,'').toLowerCase()}.` });
      setCredencialesProvision(resultado.credenciales || null);
      setMostrarFormulario(false);
      setDatosFormulario({ rif: '', nombre_empresa: '', industria: 'General', passwordDueño: '' });
      obtenerEmpresas();
    } catch (error) {
      setNotificacion({ tipo: 'error', texto: `❌ ${error.message}` });
    } finally {
      setEstaGuardando(false);
    }
  };

  const alternarEstadoEmpresa = async (rifEmpresa, activoActual) => {
    try {
      await fetch(`/api/admin/suscriptores/${rifEmpresa}/estado`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activo: !activoActual })
      });
      obtenerEmpresas();
    } catch (error) {
      console.error('Error al cambiar estado:', error);
    }
  };

  // Enviar Handshake de Periféricos
  const probarHandshake = async (e) => {
    e.preventDefault();
    setHandshakeCargando(true);
    setHandshakeResultado(null);
    try {
      const payload = {
        rif: handshakeForm.rif,
        tipo_emision: handshakeForm.tipo_emision,
        credenciales_api: { token: handshakeForm.token, endpoint: 'https://api.novus.tfhka.com/v1/status' },
        serial_maquina_fiscal: handshakeForm.serial_maquina
      };
      const result = await api.admin.handshake(payload);
      setHandshakeResultado({ tipo: 'ok', msg: result.mensaje || 'Handshake exitoso.' });
    } catch (err) {
      setHandshakeResultado({ tipo: 'error', msg: err.message });
    } finally {
      setHandshakeCargando(false);
    }
  };

  // Enviar Onboarding API masivo
  const procesarOnboarding = async (e) => {
    e.preventDefault();
    setOnboardingCargando(true);
    setOnboardingResultado(null);
    try {
      let parsed = {};
      try {
        parsed = JSON.parse(onboardingJson);
      } catch (err) {
        throw new Error('El JSON introducido es inválido. Por favor revisa la sintaxis.');
      }

      const result = await api.admin.onboarding({
        rif: onboardingRif,
        inventarios: parsed.inventarios || [],
        contribuyentes: parsed.contribuyentes || [],
        bancos: parsed.bancos || [],
        cartera_financiera: parsed.cartera_financiera || []
      });

      setOnboardingResultado({
        tipo: 'ok',
        msg: 'Importación Masiva Completada.',
        stats: result.importados
      });
    } catch (err) {
      setOnboardingResultado({ tipo: 'error', msg: err.message });
    } finally {
      setOnboardingCargando(false);
    }
  };

  const CARGAR_JSON_DEMO = () => {
    const demo = {
      inventarios: [
        { codigo_barras: "7591234567890", nombre_producto: "ATAMEL FORTE 650MG", categoria: "Farmacia", unidad_medida: "UNIDAD", costo_base_usd: 1.2, precio_venta_usd: 2.5, alicuota_iva: "EXENTO", porcentaje_iva: 0, stock_actual: 100, es_servicio: false, atributos_rubro: { principio_activo: "Acetaminofen", requiere_receta: false } },
        { codigo_barras: "7590001112223", nombre_producto: "SHAMPOO GENERICO 400ML", categoria: "Cuidado Personal", unidad_medida: "UNIDAD", costo_base_usd: 2.0, precio_venta_usd: 4.5, alicuota_iva: "GENERAL", porcentaje_iva: 16, stock_actual: 50, es_servicio: false }
      ],
      contribuyentes: [
        { rif: "J-31234567-8", razon_social: "DROGUERIA CENTRAL VENEZUELA C.A.", direccion_fiscal: "Caracas, Av. Francisco de Miranda", tipo_contribuyente: "Especial", es_proveedor: true, es_cliente: false },
        { rif: "V-12345678-9", razon_social: "JUAN PEREZ", tipo_contribuyente: "Consumidor Final", es_proveedor: false, es_cliente: true }
      ],
      bancos: [
        { banco_nombre: "BANESCO", numero_cuenta: "01340001020304050607", tipo_cuenta: "Corriente", moneda_codigo: "VES", saldo_actual: 250000.00 },
        { banco_nombre: "BOFA ZELLE", numero_cuenta: "pagos@griskmon.com", tipo_cuenta: "Zelle", moneda_codigo: "USD", saldo_actual: 1500.00 }
      ],
      cartera_financiera: [
        { rif_contribuyente: "V-12345678-9", tipo_operacion: "Cobrar", monto_original_usd: 150.00 }
      ]
    };
    setOnboardingJson(JSON.stringify(demo, null, 2));
  };

  return (
    <div className="bg-slate-950 text-white p-8 min-h-screen rounded-3xl animate-fadeIn">
      {/* Header */}
      <div className="flex items-center justify-between mb-8 pb-6 border-b border-slate-800">
        <div>
          <h1 className="text-3xl font-black tracking-tight">⚡ Panel del SuperAdministrador (SaaS)</h1>
          <p className="text-slate-400 mt-1 uppercase text-[10px] font-black tracking-[0.2em]">Aprovisionamiento, Handshake de Periféricos y Onboarding de Inquilinos</p>
        </div>
        <button
          onClick={() => setMostrarFormulario(!mostrarFormulario)}
          className="bg-indigo-600 hover:bg-indigo-700 px-6 py-3 rounded-xl font-bold transition-all shadow-lg shadow-indigo-500/20 hover:scale-[1.02] uppercase text-xs tracking-wider"
        >
          {mostrarFormulario ? '✕ Cancelar' : '🏢 Registrar Nuevo Inquilino'}
        </button>
      </div>

      {/* Alertas */}
      {notificacion && (
        <div className={`mb-6 p-4 rounded-xl font-bold text-xs ${notificacion.tipo === 'ok' ? 'bg-emerald-500/20 border border-emerald-500/30 text-emerald-300' : 'bg-red-500/20 border border-red-500/30 text-red-300'}`}>
          {notificacion.texto}
        </div>
      )}

      {credencialesProvision && (
        <div className="mb-6 p-5 rounded-2xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-100 animate-fadeIn">
          <div className="text-[10px] uppercase tracking-widest font-black text-indigo-400 mb-2">Credenciales de Acceso Creadas</div>
          <div className="text-sm font-semibold">Username / RIF: <span className="font-mono text-white bg-slate-800 px-2 py-0.5 rounded border border-slate-700">{credencialesProvision.usuario}</span></div>
          <div className="text-sm font-semibold mt-1.5">Contraseña del Dueño: <span className="font-mono text-emerald-400 font-bold">{credencialesProvision.clave}</span></div>
          <div className="text-xs mt-2 text-indigo-300/80">Rol asignado: {credencialesProvision.rol} · Centro de Costo Inicial: {credencialesProvision.centro}</div>
        </div>
      )}

      {/* Formulario de Aprovisionamiento */}
      {mostrarFormulario && (
        <form onSubmit={procesarRegistro} className="bg-slate-900 border border-slate-800 rounded-3xl p-8 mb-8 shadow-2xl animate-fadeIn space-y-6">
          <h2 className="text-xl font-black text-indigo-400 uppercase tracking-tight">🏢 Registrar e Instalar Empresa</h2>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div>
              <label className="block text-[10px] font-bold text-slate-500 mb-2 uppercase">RIF del Contribuyente *</label>
              <input
                required
                className="w-full bg-slate-800 border border-slate-700 rounded-xl p-3 focus:outline-none focus:border-indigo-500 font-mono font-bold text-white placeholder:text-slate-600"
                placeholder="J-123456789"
                value={datosFormulario.rif}
                onChange={e => setDatosFormulario({ ...datosFormulario, rif: e.target.value.toUpperCase() })}
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 mb-2 uppercase">Razón Social *</label>
              <input
                required
                className="w-full bg-slate-800 border border-slate-700 rounded-xl p-3 focus:outline-none focus:border-indigo-500 font-bold text-white"
                placeholder="Inversiones Comercializadoras C.A."
                value={datosFormulario.nombre_empresa}
                onChange={e => setDatosFormulario({ ...datosFormulario, nombre_empresa: e.target.value })}
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 mb-2 uppercase">Categoría Comercial / Industria *</label>
              <select
                required
                className="w-full bg-slate-800 border border-slate-700 rounded-xl p-3 focus:outline-none focus:border-indigo-500 font-bold text-white"
                value={datosFormulario.industria}
                onChange={e => setDatosFormulario({ ...datosFormulario, industria: e.target.value })}
              >
                {CATALOGO_INDUSTRIAS.map(ind => (
                  <option key={ind.id} value={ind.id}>{ind.emoji} {ind.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-indigo-500/10 border border-indigo-500/25 flex items-center justify-between gap-4">
            <div>
              <div className="text-[10px] font-black uppercase tracking-widest text-indigo-300">
                Plantilla aislada que se instalará para {datosFormulario.industria}
              </div>
              <div className="text-xs text-slate-200 font-semibold mt-1">
                {ICONOS_INDUSTRIA[datosFormulario.industria] || '🏪'} {PLANTILLAS_INDUSTRIA[datosFormulario.industria] || 'Plantilla estándar'}
              </div>
            </div>
            <span className="shrink-0 text-[10px] font-mono text-indigo-300 bg-slate-950 px-3 py-1.5 rounded-xl border border-indigo-500/20">
              Esquema físico propio emp_...
            </span>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-500 mb-2 uppercase">Contraseña para el Dueño (Opcional - Vacío para generar aleatorio)</label>
            <input
              type="password"
              className="w-full max-w-md bg-slate-800 border border-slate-700 rounded-xl p-3 focus:outline-none focus:border-indigo-500 text-white placeholder:text-slate-600"
              placeholder="••••••••"
              value={datosFormulario.passwordDueño}
              onChange={e => setDatosFormulario({ ...datosFormulario, passwordDueño: e.target.value })}
            />
          </div>

          <button
            type="submit"
            disabled={estaGuardando}
            className="w-full bg-indigo-600 hover:bg-indigo-700 py-4 rounded-xl font-black text-xs transition-all disabled:opacity-50 shadow-lg shadow-indigo-500/20 uppercase tracking-widest"
          >
            {estaGuardando ? '⏳ Creando base de datos y esquema físico aislado...' : '🚀 Crear Entorno y Aprovisionar Licencias'}
          </button>
        </form>
      )}

      {/* Grid del SuperAdmin */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 mb-8">
        
        {/* Sección de Handshake de Impresoras y Facturación Digital */}
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-xl space-y-5">
          <div>
            <h2 className="text-lg font-black text-sky-400 uppercase tracking-tight">📠 Inicialización y Handshake de Periféricos</h2>
            <p className="text-[9px] text-slate-500 uppercase tracking-widest mt-1">Valida comunicaciones HTTPS con el proveedor digital o envía tramas al agente fiscal</p>
          </div>

          <form onSubmit={probarHandshake} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-[9px] font-bold text-slate-500 mb-1 uppercase">RIF del Inquilino</label>
                <input
                  required
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl p-2.5 text-xs text-white font-mono placeholder:text-slate-600"
                  placeholder="J-123456789"
                  value={handshakeForm.rif}
                  onChange={e => setHandshakeForm({ ...handshakeForm, rif: e.target.value.toUpperCase() })}
                />
              </div>
              <div>
                <label className="block text-[9px] font-bold text-slate-500 mb-1 uppercase">Tipo de Emisión</label>
                <select
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl p-2.5 text-xs font-bold text-white"
                  value={handshakeForm.tipo_emision}
                  onChange={e => setHandshakeForm({ ...handshakeForm, tipo_emision: e.target.value })}
                >
                  <option value="DIGITAL">DIGITAL (HTTPS API - Novus/TFHKA)</option>
                  <option value="FISCAL">FISCAL (Dispositivo Físico Local)</option>
                </select>
              </div>
            </div>

            {handshakeForm.tipo_emision === 'DIGITAL' ? (
              <div>
                <label className="block text-[9px] font-bold text-slate-500 mb-1 uppercase">Token API de Facturación Digital</label>
                <input
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl p-2.5 text-xs text-white font-mono placeholder:text-slate-600"
                  placeholder="Insertar token de autenticación"
                  value={handshakeForm.token}
                  onChange={e => setHandshakeForm({ ...handshakeForm, token: e.target.value })}
                />
              </div>
            ) : (
              <div>
                <label className="block text-[9px] font-bold text-slate-500 mb-1 uppercase">Serial de la Máquina Fiscal Registrada</label>
                <input
                  required
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl p-2.5 text-xs text-white font-mono placeholder:text-slate-600"
                  placeholder="Ej: HKA12345678"
                  value={handshakeForm.serial_maquina}
                  onChange={e => setHandshakeForm({ ...handshakeForm, serial_maquina: e.target.value.toUpperCase() })}
                />
              </div>
            )}

            <button
              type="submit"
              disabled={handshakeCargando}
              className="w-full bg-sky-600 hover:bg-sky-700 py-3 rounded-xl font-bold text-xs transition-all shadow-md uppercase tracking-wider disabled:opacity-50"
            >
              {handshakeCargando ? '⏳ Ejecutando Handshake...' : '🔗 Enviar Apretón de Manos (Ping)'}
            </button>
          </form>

          {handshakeResultado && (
            <div className={`p-4 rounded-xl text-xs font-semibold ${handshakeResultado.tipo === 'ok' ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-400' : 'bg-red-500/10 border border-red-500/20 text-red-400'}`}>
              {handshakeResultado.tipo === 'ok' ? '✅' : '❌'} {handshakeResultado.msg}
            </div>
          )}
        </div>

        {/* Módulo de Carga de Datos Iniciales (Onboarding API) */}
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-xl space-y-5">
          <div className="flex justify-between items-start">
            <div>
              <h2 className="text-lg font-black text-amber-400 uppercase tracking-tight">📥 Onboarding API (Carga de Datos)</h2>
              <p className="text-[9px] text-slate-500 uppercase tracking-widest mt-1">Importa masivamente catálogos, contribuyentes y balances contables vía JSON</p>
            </div>
            <button
              type="button"
              onClick={CARGAR_JSON_DEMO}
              className="text-[9px] font-black uppercase text-indigo-400 border border-indigo-500/20 hover:border-indigo-400 px-3 py-1 rounded transition-colors"
            >
              Cargar Ejemplo
            </button>
          </div>

          <form onSubmit={procesarOnboarding} className="space-y-4">
            <div>
              <label className="block text-[9px] font-bold text-slate-500 mb-1 uppercase">RIF del Inquilino Destinatario</label>
              <input
                required
                className="w-full bg-slate-800 border border-slate-700 rounded-xl p-2.5 text-xs text-white font-mono placeholder:text-slate-600"
                placeholder="J-123456789"
                value={onboardingRif}
                onChange={e => setOnboardingRif(e.target.value.toUpperCase())}
              />
            </div>

            <div>
              <label className="block text-[9px] font-bold text-slate-500 mb-1 uppercase">Estructura JSON de Onboarding</label>
              <textarea
                required
                rows="6"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl p-3 text-xs text-white font-mono focus:outline-none focus:border-indigo-500 focus:ring-0 custom-scrollbar placeholder:text-slate-600"
                placeholder='{ "inventarios": [], "contribuyentes": [], "bancos": [], "cartera_financiera": [] }'
                value={onboardingJson}
                onChange={e => setOnboardingJson(e.target.value)}
              />
            </div>

            <button
              type="submit"
              disabled={onboardingCargando}
              className="w-full bg-amber-600 hover:bg-amber-700 py-3 rounded-xl font-bold text-xs transition-all shadow-md uppercase tracking-wider disabled:opacity-50"
            >
              {onboardingCargando ? '⏳ Importando base de datos...' : '📥 Ejecutar Carga Contable y de Inventario'}
            </button>
          </form>

          {onboardingResultado && (
            <div className={`p-4 rounded-xl text-xs font-semibold ${onboardingResultado.tipo === 'ok' ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-400' : 'bg-red-500/10 border border-red-500/20 text-red-400'}`}>
              {onboardingResultado.tipo === 'ok' ? (
                <div className="space-y-1">
                  <div className="font-bold text-emerald-300">✅ {onboardingResultado.msg}</div>
                  <div className="font-mono text-[10px] grid grid-cols-2 gap-2 mt-2">
                    <div>🏷️ Productos: {onboardingResultado.stats.productos}</div>
                    <div>👥 Contribuyentes: {onboardingResultado.stats.contribuyentes}</div>
                    <div>🏦 Cuentas de Banco: {onboardingResultado.stats.bancos}</div>
                    <div>⚖️ Saldos en Deuda: {onboardingResultado.stats.cartera}</div>
                  </div>
                </div>
              ) : (
                <span>❌ {onboardingResultado.msg}</span>
              )}
            </div>
          )}
        </div>

      </div>

      {/* Lista de Clientes SaaS */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl overflow-hidden shadow-2xl">
        <div className="p-6 border-b border-slate-800 flex justify-between items-center">
          <h2 className="text-lg font-black uppercase tracking-tight">🏢 Empresas Multi-Tenant Registradas</h2>
          <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider bg-slate-800 px-3 py-1 rounded-full border border-slate-700">Total: {listaEmpresas.length}</span>
        </div>
        {estaCargando ? (
          <div className="p-12 text-center text-slate-500 font-bold uppercase tracking-widest animate-pulse">Cargando base central...</div>
        ) : listaEmpresas.length === 0 ? (
          <div className="p-12 text-center">
            <div className="text-6xl mb-4">🏪</div>
            <p className="text-slate-400 font-bold uppercase tracking-wider">No hay suscriptores creados en el sistema.</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800">
            {listaEmpresas.map(empresa => (
              <div key={empresa.id} className="p-6 flex items-center justify-between hover:bg-slate-800/20 transition-colors group">
                <div className="flex items-center gap-4">
                  <div className="text-3xl filter grayscale group-hover:grayscale-0 transition-all">{ICONOS_INDUSTRIA[empresa.industria] || '🏪'}</div>
                  <div>
                    <div className="font-black text-base text-slate-100">{empresa.nombre_empresa}</div>
                    <div className="flex items-center gap-3 mt-1.5">
                      <span className="text-[10px] font-mono font-bold text-slate-500 bg-slate-800 px-2 py-0.5 rounded border border-slate-700">{empresa.rif}</span>
                      <span className="text-[9px] font-black text-indigo-400 uppercase tracking-widest">
                        {empresa.industria}
                      </span>
                      <span className="text-[9px] font-black text-slate-500 bg-slate-950 px-2 py-0.5 rounded border border-slate-800">
                        LICENCIA: {(Array.isArray(empresa.modulos) ? empresa.modulos : (typeof empresa.modulos === 'string' ? JSON.parse(empresa.modulos) : ['General'])).join(' + ')}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-4">
                  <span className="text-[10px] font-bold text-slate-600 uppercase">
                    Aprovisionada: {new Date(empresa.creado_el).toLocaleDateString('es-VE')}
                  </span>
                  <button
                    onClick={() => alternarEstadoEmpresa(empresa.rif, empresa.activo)}
                    className={`px-5 py-2 rounded-xl text-[10px] font-black transition-all uppercase tracking-widest ${
                      empresa.activo
                        ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 hover:bg-red-500 hover:text-white'
                        : 'bg-red-500/10 text-red-400 border border-red-500/20 hover:bg-emerald-500 hover:text-white'
                    }`}
                  >
                    {empresa.activo ? 'Activa' : 'Suspendida'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
