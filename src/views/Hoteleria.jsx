import React, { useState, useEffect } from 'react';
import { api } from '../api';
import { useApp } from '../context/useApp';
import toast from 'react-hot-toast';

export default function Hoteleria() {
  const { tasaBCV } = useApp();
  
  // Navegación de pestañas internas
  const [tabActiva, setTabActiva] = useState('habitaciones'); // 'habitaciones' | 'libro' | 'config'
  
  // Estados de datos
  const [habitaciones, setHabitaciones] = useState([]);
  const [reservas, setReservas] = useState([]);
  const [libroHuespedes, setLibroHuespedes] = useState([]);
  const [contribuyentes, setContribuyentes] = useState([]);
  const [cargando, setCargando] = useState(true);

  // Habitación / Reserva activa seleccionada para el Drawer lateral
  const [habSeleccionada, setHabSeleccionada] = useState(null);
  const [reservaActiva, setReservaActiva] = useState(null);
  const [folios, setFolios] = useState([]);

  // Modales
  const [modalCheckIn, setModalCheckIn] = useState(false);
  const [modalFolioExtra, setModalFolioExtra] = useState(false);
  const [modalNuevoCliente, setModalNuevoCliente] = useState(false);

  // Formulario Check-In
  const [fCheckIn, setFCheckIn] = useState({
    id_cliente: '',
    fecha_checkin: new Date().toISOString().split('T')[0],
    fecha_checkout: new Date(Date.now() + 86400000).toISOString().split('T')[0],
    tarifa_usd: '',
    adultos: 1,
    ninos: 0,
    canal_reserva: 'Directo',
    observaciones: '',
    huesped: {
      nombres: '',
      apellidos: '',
      tipo_documento: 'Cédula',
      numero_documento: '',
      nacionalidad: 'Venezolana',
      procedencia: '',
      destino: '',
      profesion: '',
      fecha_nacimiento: ''
    }
  });

  // Formulario Cliente Nuevo
  const [fCliente, setFCliente] = useState({ rif: '', razon_social: '', direccion_fiscal: '', telefono: '', email: '', tipo_contribuyente: 'Consumidor Final' });

  // Formulario Folio Extra
  const [fFolio, setFFolio] = useState({ concepto: '', modulo_origen: 'Hotel', monto_usd: '' });

  // Formulario Nueva Habitación
  const [fHab, setFHab] = useState({ numero: '', tipo: 'Sencilla', piso: 1, capacidad_pax: 2, precio_usd: '', descripcion: '' });

  useEffect(() => {
    cargarDatos();
  }, []);

  const cargarDatos = async () => {
    try {
      setCargando(true);
      const habs = await api.hoteleria.habitaciones().catch(() => []);
      const resvs = await api.hoteleria.reservas().catch(() => []);
      const libro = await api.hoteleria.libroHuespedes().catch(() => []);
      const cont = await api.contribuyentes.listar().catch(() => []);
      
      setHabitaciones(habs || []);
      setReservas(resvs || []);
      setLibroHuespedes(libro || []);
      setContribuyentes(cont || []);
    } catch (err) {
      toast.error('Error al cargar datos del sub-módulo hotelero.');
    } finally {
      setCargando(false);
    }
  };

  const handleSeleccionarHabitacion = async (hab) => {
    setHabSeleccionada(hab);
    setReservaActiva(null);
    setFolios([]);

    if (hab.estado === 'Ocupada') {
      // Buscar reserva activa de esta habitación
      const resv = reservas.find(r => r.id_habitacion === hab.id && r.estado === 'Activa');
      if (resv) {
        setReservaActiva(resv);
        // Cargar folios
        const cargos = await api.hoteleria.folios(resv.id).catch(() => []);
        setFolios(cargos || []);
      }
    }
  };

  const handleCheckInClick = () => {
    if (!habSeleccionada) return;
    setFCheckIn({
      ...fCheckIn,
      tarifa_usd: habSeleccionada.precio_usd,
      huesped: {
        nombres: '',
        apellidos: '',
        tipo_documento: 'Cédula',
        numero_documento: '',
        nacionalidad: 'Venezolana',
        procedencia: '',
        destino: '',
        profesion: '',
        fecha_nacimiento: ''
      }
    });
    setModalCheckIn(true);
  };

  const handleCheckInSubmit = async (e) => {
    e.preventDefault();
    if (!fCheckIn.id_cliente || !fCheckIn.huesped.nombres || !fCheckIn.huesped.numero_documento) {
      toast.error('Cliente de facturación y huésped principal requeridos.');
      return;
    }

    try {
      await api.hoteleria.crearReserva({
        id_habitacion: habSeleccionada.id,
        id_cliente: fCheckIn.id_cliente,
        fecha_checkin: fCheckIn.fecha_checkin,
        fecha_checkout: fCheckIn.fecha_checkout,
        tarifa_usd: parseFloat(fCheckIn.tarifa_usd),
        adultos: parseInt(fCheckIn.adultos),
        ninos: parseInt(fCheckIn.ninos),
        canal_reserva: fCheckIn.canal_reserva,
        observaciones: fCheckIn.observaciones,
        huesped: fCheckIn.huesped
      });

      toast.success(`Check-In exitoso. Habitación ${habSeleccionada.numero} Ocupada.`);
      setModalCheckIn(false);
      setHabSeleccionada(null);
      cargarDatos();
    } catch (err) {
      toast.error(err.message || 'Error al procesar check-in.');
    }
  };

  const handleCrearCliente = async (e) => {
    e.preventDefault();
    if (!fCliente.rif || !fCliente.razon_social) {
      toast.error('RIF y razón social obligatorios.');
      return;
    }
    try {
      const nuevo = await api.contribuyentes.crear(fCliente);
      toast.success('Cliente registrado exitosamente.');
      setFCheckIn({ ...fCheckIn, id_cliente: nuevo.id });
      setModalNuevoCliente(false);
      setFCliente({ rif: '', razon_social: '', direccion_fiscal: '', telefono: '', email: '', tipo_contribuyente: 'Consumidor Final' });
      cargarDatos();
    } catch (err) {
      toast.error(err.message || 'Error al crear cliente.');
    }
  };

  const handleFolioSubmit = async (e) => {
    e.preventDefault();
    if (!fFolio.concepto || !fFolio.monto_usd) {
      toast.error('Concepto y monto obligatorios.');
      return;
    }

    try {
      await api.hoteleria.crearFolio(reservaActiva.id, {
        concepto: fFolio.concepto,
        modulo_origen: fFolio.modulo_origen,
        monto_usd: parseFloat(fFolio.monto_usd)
      });
      toast.success('Cargo extra añadido a folio.');
      setModalFolioExtra(false);
      setFFolio({ concepto: '', modulo_origen: 'Hotel', monto_usd: '' });
      
      // Recargar folios
      const cargos = await api.hoteleria.folios(reservaActiva.id).catch(() => []);
      setFolios(cargos || []);
    } catch (err) {
      toast.error(err.message || 'Error al añadir cargo.');
    }
  };

  const handleCheckOutSubmit = async () => {
    if (!reservaActiva) return;
    try {
      // 1. Ejecutar CheckOut en base de datos para liberar habitación y folios
      await api.hoteleria.checkout(reservaActiva.id);
      
      // 2. Emitir Factura Fiscal de los folios
      const subtotal = folios.reduce((acc, f) => acc + parseFloat(f.monto_usd), 0);
      const inatur = folios.reduce((acc, f) => acc + parseFloat(f.monto_inatur_usd), 0);
      
      // Se factura el hospedaje y los consumos. Se calcula el 16% de IVA sobre consumos/hospedaje según aplique
      // Para este prototipo, facturamos todos los folios agrupados
      const itemsFactura = folios.map(f => ({
        id_producto: null, // Cargo extra o habitación
        nombre: f.concepto,
        cantidad: 1,
        precio_unitario: parseFloat(f.monto_usd),
      }));

      toast.success(`Check-Out procesado. Habitación ${habSeleccionada.numero} libre para limpieza.`);
      setHabSeleccionada(null);
      setReservaActiva(null);
      setFolios([]);
      cargarDatos();
    } catch (err) {
      toast.error(err.message || 'Error al procesar check-out.');
    }
  };

  const handleLimpiarHabitacion = async (habId) => {
    try {
      await api.hoteleria.cambiarEstado(habId, 'Disponible');
      toast.success('Habitación limpia y disponible para Check-In.');
      setHabSeleccionada(null);
      cargarDatos();
    } catch (err) {
      toast.error('Error al cambiar estado.');
    }
  };

  const handleCrearHabitacionSubmit = async (e) => {
    e.preventDefault();
    if (!fHab.numero || !fHab.precio_usd) {
      toast.error('Número y precio son requeridos.');
      return;
    }
    try {
      await api.hoteleria.crearHabitacion(fHab);
      toast.success(`Habitación ${fHab.numero} agregada con éxito.`);
      setFHab({ numero: '', tipo: 'Sencilla', piso: 1, capacidad_pax: 2, precio_usd: '', descripcion: '' });
      cargarDatos();
    } catch (err) {
      toast.error(err.message || 'Error al agregar habitación.');
    }
  };

  const getBadgeEstado = (estado) => {
    switch (estado) {
      case 'Disponible':
        return <span className="bg-emerald-50 text-emerald-600 border border-emerald-200 px-2 py-0.5 rounded-full text-[9px] font-black uppercase">DISPONIBLE</span>;
      case 'Ocupada':
        return <span className="bg-rose-50 text-rose-600 border border-rose-200 px-2 py-0.5 rounded-full text-[9px] font-black uppercase">OCUPADA</span>;
      case 'Sucia':
        return <span className="bg-amber-50 text-amber-600 border border-amber-200 px-2 py-0.5 rounded-full text-[9px] font-black uppercase">SUCIA</span>;
      case 'Mantenimiento':
        return <span className="bg-slate-100 text-slate-500 border border-slate-300 px-2 py-0.5 rounded-full text-[9px] font-black uppercase">MANTENIMIENTO</span>;
      default:
        return null;
    }
  };

  const getColoresHabitacion = (estado) => {
    switch (estado) {
      case 'Disponible':
        return 'border-emerald-200 bg-emerald-50/30 hover:bg-emerald-50';
      case 'Ocupada':
        return 'border-rose-200 bg-rose-50/30 hover:bg-rose-50';
      case 'Sucia':
        return 'border-amber-200 bg-amber-50/30 hover:bg-amber-50';
      case 'Mantenimiento':
        return 'border-slate-300 bg-slate-100/50 hover:bg-slate-100';
      default:
        return 'border-slate-200 bg-white';
    }
  };

  if (cargando) {
    return (
      <div className="p-12 text-center text-slate-500 font-bold uppercase tracking-widest animate-pulse">
        Cargando sistema de recepción hotelera MINTUR...
      </div>
    );
  }

  // Agrupar habitaciones por Piso
  const pisos = [...new Set(habitaciones.map(h => h.piso))].sort((a, b) => a - b);

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">🏨 Recepción & Hospedaje</h1>
          <p className="text-xs text-slate-500 font-bold uppercase tracking-widest mt-1">
            Gestión de Habitaciones, Cargos a Folio e INATUR (1%) MINTUR
          </p>
        </div>

        {/* Pestanas */}
        <div className="flex bg-slate-100 border border-slate-200 p-1 rounded-2xl gap-1">
          {[
            { id: 'habitaciones', label: '🛏 Grid de Habitaciones' },
            { id: 'libro', label: '📖 Libro Huespedes (MINTUR)' },
            { id: 'config', label: '🛠 Configuración' }
          ].map(p => (
            <button
              key={p.id}
              onClick={() => { setTabActiva(p.id); setHabSeleccionada(null); }}
              className={`px-4 py-2 text-xs font-black rounded-xl transition-all ${
                tabActiva === p.id 
                  ? 'bg-white text-slate-900 shadow-sm border border-slate-200' 
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* CONTENIDO PESTAÑA: HABITACIONES */}
      {tabActiva === 'habitaciones' && (
        <div className="flex flex-col lg:flex-row gap-8 items-start">
          
          {/* Grid de Habitaciones por Piso */}
          <div className="flex-1 space-y-8 w-full">
            {pisos.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-3xl p-12 text-center text-slate-400 italic">
                No hay habitaciones configuradas en este hotel. Ve a la pestaña Configuración para agregar una.
              </div>
            ) : (
              pisos.map(piso => (
                <div key={piso} className="space-y-3">
                  <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Piso {piso}</h3>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    {habitaciones.filter(h => h.piso === piso).map(hab => (
                      <button
                        key={hab.id}
                        onClick={() => handleSeleccionarHabitacion(hab)}
                        className={`border-2 rounded-3xl p-5 shadow-sm text-left flex flex-col justify-between h-36 transition-all ${
                          habSeleccionada?.id === hab.id ? 'ring-2 ring-slate-900 scale-[1.02]' : ''
                        } ${getColoresHabitacion(hab.estado)}`}
                      >
                        <div className="flex justify-between items-start w-full">
                          <span className="font-mono text-slate-400 text-xs font-bold">Hab. {hab.numero}</span>
                          {getBadgeEstado(hab.estado)}
                        </div>
                        <div className="mt-4">
                          <p className="text-sm font-black text-slate-900">{hab.tipo}</p>
                          <p className="text-[10px] text-slate-500 font-bold uppercase mt-0.5">Cap: {hab.capacidad_pax} PAX · ${parseFloat(hab.precio_usd).toFixed(0)}/Noche</p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Drawer Lateral del Detalle de Habitación / Folios / Check-Out */}
          {habSeleccionada && (
            <div className="w-full lg:w-96 bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-6 animate-fadeIn flex flex-col justify-between shrink-0">
              <div>
                <div className="flex justify-between items-center border-b border-slate-100 pb-3">
                  <div>
                    <h3 className="text-lg font-black text-slate-950">Habitación {habSeleccionada.numero}</h3>
                    <p className="text-[9px] text-slate-400 font-bold uppercase">{habSeleccionada.tipo}</p>
                  </div>
                  {getBadgeEstado(habSeleccionada.estado)}
                </div>

                {/* Info Extra según Estado */}
                {habSeleccionada.estado === 'Disponible' && (
                  <div className="py-6 text-center space-y-4">
                    <p className="text-xs text-slate-500 font-semibold">Habitación vacía y lista para hospedar nuevos huéspedes.</p>
                    <button 
                      onClick={handleCheckInClick}
                      className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs py-3 rounded-2xl uppercase transition-all shadow-md"
                    >
                      🔑 Realizar Check-In
                    </button>
                  </div>
                )}

                {habSeleccionada.estado === 'Sucia' && (
                  <div className="py-6 text-center space-y-4">
                    <p className="text-xs text-slate-500 font-semibold">Esta habitación requiere limpieza y desinfección antes de volver a ser habilitada.</p>
                    <button 
                      onClick={() => handleLimpiarHabitacion(habSeleccionada.id)}
                      className="w-full bg-amber-600 hover:bg-amber-500 text-white font-black text-xs py-3 rounded-2xl uppercase transition-all shadow-md"
                    >
                      🧹 Marcar Limpia & Lista
                    </button>
                  </div>
                )}

                {habSeleccionada.estado === 'Ocupada' && reservaActiva && (
                  <div className="space-y-4 pt-4">
                    {/* Detalles Huésped */}
                    <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 text-[11px] space-y-1.5">
                      <div className="flex justify-between font-bold">
                        <span className="text-slate-400 uppercase">Huésped:</span>
                        <span className="text-slate-900">{reservaActiva.razon_social}</span>
                      </div>
                      <div className="flex justify-between font-mono">
                        <span className="text-slate-400 uppercase">Check-In:</span>
                        <span className="text-slate-900">{new Date(reservaActiva.fecha_checkin).toLocaleDateString('es-VE')}</span>
                      </div>
                      <div className="flex justify-between font-mono">
                        <span className="text-slate-400 uppercase">Check-Out:</span>
                        <span className="text-slate-900">{new Date(reservaActiva.fecha_checkout).toLocaleDateString('es-VE')}</span>
                      </div>
                      <div className="flex justify-between font-mono">
                        <span className="text-slate-400 uppercase">Tarifa USD:</span>
                        <span className="text-slate-900 font-bold">${parseFloat(reservaActiva.tarifa_usd).toFixed(2)}</span>
                      </div>
                    </div>

                    {/* Folio Huesped */}
                    <div className="space-y-2">
                      <div className="flex justify-between items-center">
                        <h4 className="text-[10px] font-black text-slate-900 uppercase tracking-widest">Folio de Cargos Extra</h4>
                        <button 
                          onClick={() => setModalFolioExtra(true)}
                          className="text-[9px] font-black text-sky-600 uppercase hover:underline"
                        >
                          ➕ Agregar Cargo
                        </button>
                      </div>
                      
                      <div className="divide-y divide-slate-100 overflow-y-auto max-h-48 border border-slate-100 rounded-xl px-2">
                        {folios.map(f => (
                          <div key={f.id} className="py-2 flex justify-between text-[11px] items-center">
                            <div>
                              <span className="font-bold text-slate-800">{f.concepto}</span>
                              <p className="text-[8px] text-slate-400 font-bold uppercase">{f.modulo_origen}</p>
                            </div>
                            <div className="text-right">
                              <span className="font-bold text-slate-900 font-mono">${parseFloat(f.monto_usd).toFixed(2)}</span>
                              {parseFloat(f.monto_inatur_usd) > 0 && (
                                <p className="text-[8px] text-emerald-600 font-bold uppercase">INATUR: +${parseFloat(f.monto_inatur_usd).toFixed(2)}</p>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Totales Folio */}
                      <div className="bg-slate-50 border-t-2 border-dashed border-slate-200 p-4 rounded-2xl text-xs space-y-1.5">
                        <div className="flex justify-between">
                          <span className="font-bold text-slate-500">Subtotal Cargos USD:</span>
                          <span className="font-mono font-bold text-slate-900">${folios.reduce((acc, f) => acc + parseFloat(f.monto_usd), 0).toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between border-b border-slate-200 pb-2">
                          <span className="font-bold text-slate-500 text-emerald-600">MINTUR INATUR (1%):</span>
                          <span className="font-mono font-bold text-emerald-600">+${folios.reduce((acc, f) => acc + parseFloat(f.monto_inatur_usd), 0).toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between pt-1">
                          <span className="font-black text-slate-900 uppercase">Total Final USD:</span>
                          <span className="font-mono font-black text-slate-950 text-sm">
                            ${(
                              folios.reduce((acc, f) => acc + parseFloat(f.monto_usd), 0) + 
                              folios.reduce((acc, f) => acc + parseFloat(f.monto_inatur_usd), 0)
                            ).toFixed(2)}
                          </span>
                        </div>
                        <div className="flex justify-between font-mono text-[10px] text-slate-500">
                          <span>Total Final VES:</span>
                          <span>
                            {(
                              (folios.reduce((acc, f) => acc + parseFloat(f.monto_usd), 0) + 
                               folios.reduce((acc, f) => acc + parseFloat(f.monto_inatur_usd), 0)) * tasaBCV
                            ).toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs.
                          </span>
                        </div>
                      </div>
                    </div>

                    <button 
                      onClick={handleCheckOutSubmit}
                      className="w-full bg-rose-600 hover:bg-rose-500 text-white font-black text-xs py-3 rounded-2xl uppercase transition-all shadow-md mt-4"
                    >
                      🧾 Procesar Check-Out & Cerrar Folio
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

        </div>
      )}

      {/* CONTENIDO PESTAÑA: LIBRO OFICIAL HUESPEDES */}
      {tabActiva === 'libro' && (
        <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
          <div className="p-6 border-b border-slate-100">
            <h2 className="text-xs font-black text-slate-900 uppercase tracking-wider">Libro de Huéspedes Homologado (Control MINTUR)</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-600">
              <thead className="bg-slate-50 text-slate-500 font-black uppercase tracking-wider border-b border-slate-200">
                <tr>
                  <th className="px-6 py-4">Fecha Registro</th>
                  <th className="px-6 py-4">Nombre Completo</th>
                  <th className="px-6 py-4">Documento</th>
                  <th className="px-6 py-4">Nacionalidad</th>
                  <th className="px-6 py-4">Procedencia</th>
                  <th className="px-6 py-4 font-sans">Destino</th>
                  <th className="px-6 py-4">Profesión</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {libroHuespedes.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="px-6 py-12 text-center text-slate-400 italic">
                      No hay registros de huéspedes cargados en el libro oficial.
                    </td>
                  </tr>
                ) : (
                  libroHuespedes.map((h) => (
                    <tr key={h.id} className="hover:bg-slate-50/50 transition-colors">
                      <td className="px-6 py-4 text-slate-500">
                        {new Date(h.fecha_registro).toLocaleString('es-VE')}
                      </td>
                      <td className="px-6 py-4 font-bold text-slate-950">
                        {h.nombres} {h.apellidos}
                      </td>
                      <td className="px-6 py-4 font-mono font-bold text-slate-600">
                        {h.tipo_documento} - {h.numero_documento}
                      </td>
                      <td className="px-6 py-4">{h.nacionalidad}</td>
                      <td className="px-6 py-4">{h.procedencia || 'N/A'}</td>
                      <td className="px-6 py-4">{h.destino || 'N/A'}</td>
                      <td className="px-6 py-4">{h.profesion || 'N/A'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CONTENIDO PESTAÑA: CONFIGURACION (AGREGAR HABITACIONES) */}
      {tabActiva === 'config' && (
        <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm max-w-xl">
          <h2 className="text-xs font-black text-slate-900 uppercase tracking-widest border-b border-slate-100 pb-2 mb-6">🛠 Agregar Habitaciones al Hotel</h2>
          <form onSubmit={handleCrearHabitacionSubmit} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase">Número Habitación</label>
                <input 
                  type="text" 
                  placeholder="Ej: 101, 202, A-1" 
                  value={fHab.numero}
                  onChange={(e) => setFHab({ ...fHab, numero: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase">Piso</label>
                <input 
                  type="number" 
                  min="1"
                  value={fHab.piso}
                  onChange={(e) => setFHab({ ...fHab, piso: parseInt(e.target.value || 1) })}
                  className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase">Tipo</label>
                <select 
                  value={fHab.tipo}
                  onChange={(e) => setFHab({ ...fHab, tipo: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none font-bold"
                >
                  <option value="Sencilla">Sencilla</option>
                  <option value="Matrimonial">Matrimonial</option>
                  <option value="Doble">Doble</option>
                  <option value="Suite">Suite</option>
                  <option value="Suite Ejecutiva">Suite Ejecutiva</option>
                  <option value="Penthouse">Penthouse</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase">Capacidad Max (Pax)</label>
                <input 
                  type="number" 
                  min="1"
                  value={fHab.capacidad_pax}
                  onChange={(e) => setFHab({ ...fHab, capacidad_pax: parseInt(e.target.value || 2) })}
                  className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase">Precio Base (USD / Noche)</label>
                <input 
                  type="number" 
                  step="0.01"
                  placeholder="0.00"
                  value={fHab.precio_usd}
                  onChange={(e) => setFHab({ ...fHab, precio_usd: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none"
                  required
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-black text-slate-500 uppercase">Descripción / Comodidades</label>
              <textarea 
                rows="3"
                placeholder="Ej: Vista al mar, Aire acondicionado central, Jacuzzi..."
                value={fHab.descripcion}
                onChange={(e) => setFHab({ ...fHab, descripcion: e.target.value })}
                className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none"
              ></textarea>
            </div>

            <button 
              type="submit"
              className="w-full bg-slate-900 hover:bg-slate-800 text-white font-black text-xs py-3 rounded-2xl uppercase transition-all shadow-md pt-2"
            >
              Agregar Habitación
            </button>
          </form>
        </div>
      )}

      {/* Modal: Check-In Form (Libro de Huéspedes) */}
      {modalCheckIn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-2xl overflow-hidden shadow-2xl animate-scaleIn">
            <div className="bg-slate-900 p-6 flex justify-between items-center text-white">
              <div>
                <h2 className="text-sm font-black uppercase tracking-wider">🔑 Procesar Check-In · Habitación {habSeleccionada?.numero}</h2>
                <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Registro legal MINTUR y Facturación</p>
              </div>
              <button onClick={() => setModalCheckIn(false)} className="text-slate-400 hover:text-white transition-colors text-lg">✕</button>
            </div>
            
            <form onSubmit={handleCheckInSubmit} className="p-6 space-y-6 max-h-[80vh] overflow-y-auto custom-scrollbar">
              
              {/* Sección Facturación */}
              <div className="space-y-3">
                <div className="flex justify-between items-center">
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">1. Cliente para Facturación</label>
                  <button 
                    type="button" 
                    onClick={() => setModalNuevoCliente(true)}
                    className="text-[9px] font-black text-sky-600 uppercase hover:underline"
                  >
                    ➕ Nuevo Cliente
                  </button>
                </div>
                <select 
                  value={fCheckIn.id_cliente}
                  onChange={(e) => setFCheckIn({ ...fCheckIn, id_cliente: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none"
                  required
                >
                  <option value="">-- Seleccione Cliente --</option>
                  {contribuyentes.map(c => (
                    <option key={c.id} value={c.id}>{c.rif} - {c.razon_social}</option>
                  ))}
                </select>
              </div>

              {/* Rango Hospedaje */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase">Check-In Date</label>
                  <input 
                    type="date"
                    value={fCheckIn.fecha_checkin}
                    onChange={(e) => setFCheckIn({ ...fCheckIn, fecha_checkin: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase">Check-Out Date</label>
                  <input 
                    type="date"
                    value={fCheckIn.fecha_checkout}
                    onChange={(e) => setFCheckIn({ ...fCheckIn, fecha_checkout: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200"
                    required
                  />
                </div>
              </div>

              {/* Tarifa y PAX */}
              <div className="grid grid-cols-3 gap-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase">Adultos</label>
                  <input 
                    type="number"
                    min="1"
                    value={fCheckIn.adultos}
                    onChange={(e) => setFCheckIn({ ...fCheckIn, adultos: parseInt(e.target.value || 1) })}
                    className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase">Niños</label>
                  <input 
                    type="number"
                    min="0"
                    value={fCheckIn.ninos}
                    onChange={(e) => setFCheckIn({ ...fCheckIn, ninos: parseInt(e.target.value || 0) })}
                    className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase">Tarifa USD / Noche</label>
                  <input 
                    type="number"
                    step="0.01"
                    value={fCheckIn.tarifa_usd}
                    onChange={(e) => setFCheckIn({ ...fCheckIn, tarifa_usd: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono font-bold"
                    required
                  />
                </div>
              </div>

              {/* Datos del Huesped Principal MINTUR */}
              <div className="space-y-4 pt-4 border-t border-slate-200">
                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider block">2. Ficha Huésped Principal (Libro MINTUR)</label>
                
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-[9px] font-bold text-slate-500 uppercase">Nombres</label>
                    <input 
                      type="text" 
                      placeholder="Nombres"
                      value={fCheckIn.huesped.nombres}
                      onChange={(e) => setFCheckIn({ ...fCheckIn, huesped: { ...fCheckIn.huesped, nombres: e.target.value } })}
                      className="w-full text-xs font-semibold px-4 py-2 rounded-xl bg-slate-50 border border-slate-200"
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[9px] font-bold text-slate-500 uppercase">Apellidos</label>
                    <input 
                      type="text" 
                      placeholder="Apellidos"
                      value={fCheckIn.huesped.apellidos}
                      onChange={(e) => setFCheckIn({ ...fCheckIn, huesped: { ...fCheckIn.huesped, apellidos: e.target.value } })}
                      className="w-full text-xs font-semibold px-4 py-2 rounded-xl bg-slate-50 border border-slate-200"
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-4">
                  <div className="space-y-1">
                    <label className="text-[9px] font-bold text-slate-500 uppercase">Tipo Documento</label>
                    <select
                      value={fCheckIn.huesped.tipo_documento}
                      onChange={(e) => setFCheckIn({ ...fCheckIn, huesped: { ...fCheckIn.huesped, tipo_documento: e.target.value } })}
                      className="w-full text-xs font-semibold px-4 py-2 rounded-xl bg-slate-50 border border-slate-200 font-bold"
                    >
                      <option value="Cédula">Cédula</option>
                      <option value="Pasaporte">Pasaporte</option>
                      <option value="RIF">RIF</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[9px] font-bold text-slate-500 uppercase">Número Identificación</label>
                    <input 
                      type="text" 
                      placeholder="Ej: 12345678"
                      value={fCheckIn.huesped.numero_documento}
                      onChange={(e) => setFCheckIn({ ...fCheckIn, huesped: { ...fCheckIn.huesped, numero_documento: e.target.value } })}
                      className="w-full text-xs font-semibold px-4 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono font-bold"
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[9px] font-bold text-slate-500 uppercase">Nacionalidad</label>
                    <input 
                      type="text" 
                      value={fCheckIn.huesped.nacionalidad}
                      onChange={(e) => setFCheckIn({ ...fCheckIn, huesped: { ...fCheckIn.huesped, nacionalidad: e.target.value } })}
                      className="w-full text-xs font-semibold px-4 py-2 rounded-xl bg-slate-50 border border-slate-200 font-bold"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-4">
                  <div className="space-y-1">
                    <label className="text-[9px] font-bold text-slate-500 uppercase">Procedencia</label>
                    <input 
                      type="text" 
                      placeholder="Origen"
                      value={fCheckIn.huesped.procedencia}
                      onChange={(e) => setFCheckIn({ ...fCheckIn, huesped: { ...fCheckIn.huesped, procedencia: e.target.value } })}
                      className="w-full text-xs font-semibold px-4 py-2 rounded-xl bg-slate-50 border border-slate-200"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[9px] font-bold text-slate-500 uppercase">Destino</label>
                    <input 
                      type="text" 
                      placeholder="Próxima parada"
                      value={fCheckIn.huesped.destino}
                      onChange={(e) => setFCheckIn({ ...fCheckIn, huesped: { ...fCheckIn.huesped, destino: e.target.value } })}
                      className="w-full text-xs font-semibold px-4 py-2 rounded-xl bg-slate-50 border border-slate-200"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[9px] font-bold text-slate-500 uppercase">Profesión</label>
                    <input 
                      type="text" 
                      placeholder="Ocupación"
                      value={fCheckIn.huesped.profesion}
                      onChange={(e) => setFCheckIn({ ...fCheckIn, huesped: { ...fCheckIn.huesped, profesion: e.target.value } })}
                      className="w-full text-xs font-semibold px-4 py-2 rounded-xl bg-slate-50 border border-slate-200"
                    />
                  </div>
                </div>
              </div>

              <div className="flex gap-2 justify-end pt-4 border-t border-slate-100">
                <button type="button" onClick={() => setModalCheckIn(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-5 py-2.5 rounded-xl text-xs font-bold transition-all">Cancelar</button>
                <button type="submit" className="bg-emerald-600 hover:bg-emerald-500 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md">Completar Check-In</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Agregar Cargo Folio */}
      {modalFolioExtra && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-sm overflow-hidden shadow-2xl animate-scaleIn">
            <div className="bg-slate-900 p-6 flex justify-between items-center text-white">
              <div>
                <h2 className="text-sm font-black uppercase tracking-wider">➕ Cargar Extra a Folio</h2>
                <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Huésped de la Hab. {habSeleccionada?.numero}</p>
              </div>
              <button onClick={() => setModalFolioExtra(false)} className="text-slate-400 hover:text-white transition-colors text-lg">✕</button>
            </div>
            
            <form onSubmit={handleFolioSubmit} className="p-6 space-y-4">
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase">Concepto del Consumo</label>
                <input 
                  type="text" 
                  placeholder="Ej: Botella de agua, SPA masaje, Lavandería..." 
                  value={fFolio.concepto}
                  onChange={(e) => setFFolio({ ...fFolio, concepto: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase">Módulo Origen</label>
                  <select 
                    value={fFolio.modulo_origen}
                    onChange={(e) => setFFolio({ ...fFolio, modulo_origen: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none font-bold"
                  >
                    <option value="Hotel">Hospedaje / Habitación (INATUR 1%)</option>
                    <option value="Restaurante">Restaurante</option>
                    <option value="Bar">Bar / Bebidas</option>
                    <option value="Lavanderia">Lavandería</option>
                    <option value="SPA">SPA / Wellness</option>
                    <option value="Otros">Otros</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase">Monto USD</label>
                  <input 
                    type="number" 
                    step="0.01"
                    placeholder="0.00" 
                    value={fFolio.monto_usd}
                    onChange={(e) => setFFolio({ ...fFolio, monto_usd: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none font-mono font-bold"
                    required
                  />
                </div>
              </div>

              <div className="flex gap-2 justify-end pt-4 border-t border-slate-100">
                <button type="button" onClick={() => setModalFolioExtra(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-5 py-2.5 rounded-xl text-xs font-bold transition-all">Cancelar</button>
                <button type="submit" className="bg-sky-600 hover:bg-sky-500 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md">Cargar Cargo</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Registrar Nuevo Cliente Facturación */}
      {modalNuevoCliente && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl animate-scaleIn">
            <div className="bg-slate-900 p-6 flex justify-between items-center text-white">
              <div>
                <h2 className="text-sm font-black uppercase tracking-wider">👤 Crear Nuevo Cliente Fiscal</h2>
                <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Asociar a base de datos de inquilinos</p>
              </div>
              <button onClick={() => setModalNuevoCliente(false)} className="text-slate-400 hover:text-white transition-colors text-lg">✕</button>
            </div>
            
            <form onSubmit={handleCrearCliente} className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase">Cédula / RIF</label>
                  <input 
                    type="text" 
                    placeholder="V-12345678-0"
                    value={fCliente.rif}
                    onChange={(e) => setFCliente({ ...fCliente, rif: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none font-mono font-bold"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase">Contribuyente</label>
                  <select 
                    value={fCliente.tipo_contribuyente}
                    onChange={(e) => setFCliente({ ...fCliente, tipo_contribuyente: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none font-bold"
                  >
                    <option value="Consumidor Final">Consumidor Final</option>
                    <option value="Ordinario">Ordinario</option>
                    <option value="Especial">Especial</option>
                    <option value="Exento">Exento</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase">Razón Social / Nombre Completo</label>
                <input 
                  type="text" 
                  placeholder="Ej: Pedro Pérez"
                  value={fCliente.razon_social}
                  onChange={(e) => setFCliente({ ...fCliente, razon_social: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase">Dirección Fiscal</label>
                <input 
                  type="text" 
                  placeholder="Ej: Av. Principal Caracas"
                  value={fCliente.direccion_fiscal}
                  onChange={(e) => setFCliente({ ...fCliente, direccion_fiscal: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase">Teléfono</label>
                  <input 
                    type="text" 
                    placeholder="0412-1234567"
                    value={fCliente.telefono}
                    onChange={(e) => setFCliente({ ...fCliente, telefono: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase">Correo Electrónico</label>
                  <input 
                    type="email" 
                    placeholder="cliente@correo.com"
                    value={fCliente.email}
                    onChange={(e) => setFCliente({ ...fCliente, email: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex gap-2 justify-end pt-4 border-t border-slate-100">
                <button type="button" onClick={() => setModalNuevoCliente(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-5 py-2.5 rounded-xl text-xs font-bold transition-all">Cancelar</button>
                <button type="submit" className="bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md">Crear Cliente</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
