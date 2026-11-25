import React, { useState, useEffect } from 'react';
import { api } from '../api';
import { useApp } from '../context/useApp';
import toast from 'react-hot-toast';

export default function Bancos() {
  const { tasaBCV } = useApp();
  const [cuentas, setCuentas] = useState([]);
  const [movimientos, setMovimientos] = useState([]);
  const [cartera, setCartera] = useState([]);
  const [cargando, setCargando] = useState(true);

  // Modales
  const [modalCuenta, setModalCuenta] = useState(false);
  const [modalMovimiento, setModalMovimiento] = useState(false);
  const [modalAbono, setModalAbono] = useState(false);

  // Formulario Cuenta
  const [fCuenta, setFCuenta] = useState({ banco_nombre: '', numero_cuenta: '', tipo_cuenta: 'Corriente', moneda_codigo: 'USD', saldo_actual: '' });
  
  // Formulario Movimiento Manual
  const [fMovimiento, setFMovimiento] = useState({ id_cuenta: '', descripcion: '', tipo_movimiento: 'Ingreso', monto: '', referencia: '' });

  // Formulario Abono
  const [deudaSeleccionada, setDeudaSeleccionada] = useState(null);
  const [fAbono, setFAbono] = useState({ monto_abonado_usd: '', id_cuenta_banco: '', referencia: '' });
  const [resultadoAbono, setResultadoAbono] = useState(null);

  useEffect(() => {
    cargarDatos();
  }, []);

  const cargarDatos = async () => {
    try {
      setCargando(true);
      const c = await api.bancos.cuentas().catch(() => []);
      const m = await api.bancos.movimientos().catch(() => []);
      const d = await api.cartera.listar().catch(() => []);
      setCuentas(c || []);
      setMovimientos(m || []);
      setCartera(d || []);
    } catch (err) {
      toast.error('Error al cargar datos de tesorería y cartera.');
    } finally {
      setCargando(false);
    }
  };

  const handleCrearCuenta = async (e) => {
    e.preventDefault();
    if (!fCuenta.banco_nombre || !fCuenta.numero_cuenta) {
      toast.error('Nombre del banco y número de cuenta obligatorios.');
      return;
    }
    try {
      await api.bancos.crearCuenta(fCuenta);
      toast.success('Cuenta bancaria agregada con éxito.');
      setModalCuenta(false);
      setFCuenta({ banco_nombre: '', numero_cuenta: '', tipo_cuenta: 'Corriente', moneda_codigo: 'USD', saldo_actual: '' });
      cargarDatos();
    } catch (err) {
      toast.error(err.message || 'Error al agregar la cuenta bancaria.');
    }
  };

  const handleCrearMovimiento = async (e) => {
    e.preventDefault();
    if (!fMovimiento.id_cuenta || !fMovimiento.monto || !fMovimiento.descripcion) {
      toast.error('Todos los campos son obligatorios.');
      return;
    }
    try {
      await api.bancos.crearMovimiento(fMovimiento);
      toast.success('Movimiento bancario manual asentado.');
      setModalMovimiento(false);
      setFMovimiento({ id_cuenta: '', descripcion: '', tipo_movimiento: 'Ingreso', monto: '', referencia: '' });
      cargarDatos();
    } catch (err) {
      toast.error(err.message || 'Error al registrar el movimiento.');
    }
  };

  const handleConciliar = async (id) => {
    try {
      await api.bancos.conciliar(id);
      toast.success('Movimiento conciliado con extracto.');
      cargarDatos();
    } catch (err) {
      toast.error(err.message || 'Error al conciliar.');
    }
  };

  const handleAbonoClick = (deuda) => {
    setDeudaSeleccionada(deuda);
    setFAbono({ monto_abonado_usd: deuda.monto_pendiente_usd, id_cuenta_banco: cuentas[0]?.id || '', referencia: `ABONO-${deuda.tipo_operacion === 'Cobrar' ? 'CXC' : 'CXP'}` });
    setResultadoAbono(null);
    setModalAbono(true);
  };

  const handleProcesarAbono = async (e) => {
    e.preventDefault();
    if (!fAbono.id_cuenta_banco || !fAbono.monto_abonado_usd) {
      toast.error('Debe rellenar todos los campos del abono.');
      return;
    }
    try {
      const res = await api.cartera.abono({
        id_cartera: deudaSeleccionada.id,
        monto_abonado_usd: parseFloat(fAbono.monto_abonado_usd),
        id_cuenta_banco: fAbono.id_cuenta_banco,
        referencia: fAbono.referencia
      });
      setResultadoAbono(res);
      toast.success('Abono procesado correctamente.');
      cargarDatos();
    } catch (err) {
      toast.error(err.message || 'Error al abonar la deuda.');
    }
  };

  if (cargando) {
    return (
      <div className="p-12 text-center text-slate-500 font-bold uppercase tracking-widest animate-pulse">
        Cargando libros contables de tesorería y balances...
      </div>
    );
  }

  // Filtrar cuentas por cobrar y pagar pendientes
  const cxc = cartera.filter(x => x.tipo_operacion === 'Cobrar' && x.estado === 'Pendiente');
  const cxp = cartera.filter(x => x.tipo_operacion === 'Pagar' && x.estado === 'Pendiente');

  return (
    <div className="space-y-8 animate-fadeIn">
      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">🏦 Tesorería & Conciliación Bancaria</h1>
          <p className="text-xs text-slate-500 font-bold uppercase tracking-widest mt-1">
            Gestión de Cuentas, Conciliación, Cuentas por Cobrar/Pagar y Diferenciales Cambiarios BCV
          </p>
        </div>
        <div className="flex gap-2">
          <button 
            onClick={() => setModalCuenta(true)}
            className="bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md"
          >
            ➕ Agregar Cuenta Bancaria
          </button>
          <button 
            onClick={() => setModalMovimiento(true)}
            className="bg-sky-600 hover:bg-sky-500 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md"
          >
            💸 Registrar Movimiento Manual
          </button>
        </div>
      </div>

      {/* Grid de Cuentas y Saldos */}
      <div className="space-y-4">
        <h2 className="text-xs font-black text-slate-400 uppercase tracking-widest">Cuentas Bancarias & Fondos</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {cuentas.map(cta => (
            <div key={cta.id} className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm flex flex-col justify-between hover:scale-[1.01] transition-transform">
              <div className="flex justify-between items-start">
                <div>
                  <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full">
                    {cta.tipo_cuenta}
                  </span>
                  <h3 className="text-lg font-black text-slate-900 mt-2">{cta.banco_nombre}</h3>
                  <p className="text-xs font-mono text-slate-500 font-medium">{cta.numero_cuenta}</p>
                </div>
                <span className="text-xs font-black text-slate-900 bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200 font-mono">
                  {cta.moneda_codigo}
                </span>
              </div>
              <div className="mt-6 pt-4 border-t border-slate-100 flex justify-between items-baseline">
                <span className="text-[9px] font-bold text-slate-400 uppercase">Saldo Neto</span>
                <div className="text-right">
                  <div className="text-2xl font-black text-slate-900 font-mono">
                    ${parseFloat(cta.saldo_actual).toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                  </div>
                  <div className="text-[10px] text-slate-500 font-bold font-mono">
                    {parseFloat(cta.saldo_actual * tasaBCV).toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs.
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Grid de Carteras de Deudas (CxC y CxP) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Cuentas Por Cobrar */}
        <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-4">
          <div className="flex justify-between items-center pb-2 border-b border-slate-100">
            <h2 className="font-black text-slate-900 uppercase text-xs tracking-wider">
              📥 Cuentas Por Cobrar (CxC)
            </h2>
            <span className="text-[10px] font-bold text-emerald-500 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-100 font-mono">
              {cxc.length} Pendientes
            </span>
          </div>

          <div className="divide-y divide-slate-100 overflow-y-auto max-h-72 custom-scrollbar">
            {cxc.length === 0 ? (
              <p className="text-xs text-slate-500 font-semibold py-8 text-center">✅ No hay deudas pendientes por cobrar.</p>
            ) : (
              cxc.map(deuda => (
                <div key={deuda.id} className="py-3 flex justify-between items-center text-xs">
                  <div>
                    <span className="font-bold text-slate-950">{deuda.razon_social}</span>
                    <div className="flex gap-2 items-center mt-1">
                      <span className="text-[9px] font-bold text-slate-400 uppercase">RIF: {deuda.rif}</span>
                      <span className="text-[9px] font-mono font-semibold text-slate-500">Tasa Emisión: {parseFloat(deuda.tasa_emision).toFixed(2)}</span>
                    </div>
                  </div>
                  <div className="text-right flex items-center gap-4">
                    <div>
                      <span className="font-black text-emerald-600 font-mono text-sm">${parseFloat(deuda.monto_pendiente_usd).toFixed(2)}</span>
                      <p className="text-[9px] text-slate-400 font-semibold">Vence: {new Date(deuda.fecha_vencimiento).toLocaleDateString('es-VE')}</p>
                    </div>
                    <button 
                      onClick={() => handleAbonoClick(deuda)}
                      className="bg-emerald-600 hover:bg-emerald-500 text-white font-black px-3 py-1.5 rounded-lg text-[10px] transition-colors"
                    >
                      Abonar / Cobrar
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Cuentas Por Pagar */}
        <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-4">
          <div className="flex justify-between items-center pb-2 border-b border-slate-100">
            <h2 className="font-black text-slate-900 uppercase text-xs tracking-wider">
              📤 Cuentas Por Pagar (CxP)
            </h2>
            <span className="text-[10px] font-bold text-rose-500 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-100 font-mono">
              {cxp.length} Pendientes
            </span>
          </div>

          <div className="divide-y divide-slate-100 overflow-y-auto max-h-72 custom-scrollbar">
            {cxp.length === 0 ? (
              <p className="text-xs text-slate-500 font-semibold py-8 text-center">✅ No hay deudas pendientes por pagar a proveedores.</p>
            ) : (
              cxp.map(deuda => (
                <div key={deuda.id} className="py-3 flex justify-between items-center text-xs">
                  <div>
                    <span className="font-bold text-slate-950">{deuda.razon_social}</span>
                    <div className="flex gap-2 items-center mt-1">
                      <span className="text-[9px] font-bold text-slate-400 uppercase">RIF: {deuda.rif}</span>
                      <span className="text-[9px] font-mono font-semibold text-slate-500">Tasa Emisión: {parseFloat(deuda.tasa_emision).toFixed(2)}</span>
                    </div>
                  </div>
                  <div className="text-right flex items-center gap-4">
                    <div>
                      <span className="font-black text-rose-600 font-mono text-sm">${parseFloat(deuda.monto_pendiente_usd).toFixed(2)}</span>
                      <p className="text-[9px] text-slate-400 font-semibold">Vence: {new Date(deuda.fecha_vencimiento).toLocaleDateString('es-VE')}</p>
                    </div>
                    <button 
                      onClick={() => handleAbonoClick(deuda)}
                      className="bg-rose-600 hover:bg-rose-500 text-white font-black px-3 py-1.5 rounded-lg text-[10px] transition-colors"
                    >
                      Abonar / Pagar
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Historial de Movimientos / Conciliación */}
      <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
        <div className="p-6 border-b border-slate-100">
          <h2 className="text-xs font-black text-slate-900 uppercase tracking-wider">Historial de Transacciones & Auditoría de Banco</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600">
            <thead className="bg-slate-50 text-slate-500 font-black uppercase tracking-wider border-b border-slate-200">
              <tr>
                <th className="px-6 py-4">Fecha</th>
                <th className="px-6 py-4">Cuenta / Banco</th>
                <th className="px-6 py-4">Descripción</th>
                <th className="px-6 py-4">Referencia</th>
                <th className="px-6 py-4 text-right">Monto (USD)</th>
                <th className="px-6 py-4 text-center">Estado Conciliado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {movimientos.length === 0 ? (
                <tr>
                  <td colSpan="6" className="px-6 py-12 text-center text-slate-400 italic">
                    No hay ningún movimiento bancario asentado en este tenant.
                  </td>
                </tr>
              ) : (
                movimientos.map((mov) => (
                  <tr key={mov.id} className="hover:bg-slate-50/50 transition-colors">
                    <td className="px-6 py-4 text-slate-500">
                      {new Date(mov.creado_el).toLocaleString('es-VE')}
                    </td>
                    <td className="px-6 py-4">
                      <div className="font-bold text-slate-950">{mov.banco_nombre}</div>
                      <div className="text-[10px] font-mono text-slate-400 mt-0.5">{mov.numero_cuenta}</div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="font-semibold text-slate-900">{mov.descripcion}</div>
                      <span className={`inline-block px-1.5 py-0.2 rounded text-[8px] font-black uppercase tracking-wider mt-1 border ${
                        mov.tipo_movimiento === 'Ingreso' 
                          ? 'bg-emerald-50 text-emerald-600 border-emerald-100' 
                          : 'bg-rose-50 text-rose-600 border-rose-100'
                      }`}>
                        {mov.tipo_movimiento === 'Ingreso' ? 'Ingreso 📥' : 'Egreso 📤'}
                      </span>
                    </td>
                    <td className="px-6 py-4 font-mono text-slate-500 font-bold">{mov.referencia || 'N/A'}</td>
                    <td className={`px-6 py-4 text-right font-black text-sm font-mono ${
                      mov.tipo_movimiento === 'Ingreso' ? 'text-emerald-600' : 'text-rose-600'
                    }`}>
                      {mov.tipo_movimiento === 'Ingreso' ? '+' : '-'}${parseFloat(mov.monto).toFixed(2)}
                    </td>
                    <td className="px-6 py-4 text-center">
                      {mov.conciliado ? (
                        <span className="bg-emerald-50 text-emerald-600 px-2.5 py-1 rounded-full text-[10px] font-bold border border-emerald-200">
                          ✓ CONCILIADO
                        </span>
                      ) : (
                        <button 
                          onClick={() => handleConciliar(mov.id)}
                          className="bg-slate-100 hover:bg-sky-50 hover:text-sky-600 hover:border-sky-200 text-slate-600 border border-slate-200 px-2.5 py-1 rounded-full text-[10px] font-bold transition-all"
                        >
                          Marcar Conciliado
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Cuenta Bancaria */}
      {modalCuenta && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl animate-scaleIn">
            <div className="bg-slate-900 p-6 flex justify-between items-center text-white">
              <div>
                <h2 className="text-sm font-black uppercase tracking-wider">➕ Agregar Nueva Cuenta Bancaria</h2>
                <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Instrumento Financiero del Inquilino</p>
              </div>
              <button onClick={() => setModalCuenta(false)} className="text-slate-400 hover:text-white transition-colors text-lg">✕</button>
            </div>
            <form onSubmit={handleCrearCuenta} className="p-6 space-y-4">
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Nombre del Banco / Caja</label>
                <input 
                  type="text" 
                  placeholder="Ej: Banesco, Banco de Venezuela, Zelle..." 
                  value={fCuenta.banco_nombre}
                  onChange={(e) => setFCuenta({ ...fCuenta, banco_nombre: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Número de Cuenta o Referencia</label>
                <input 
                  type="text" 
                  placeholder="0102-XXXX-XXXX-XXXX-XXXX" 
                  value={fCuenta.numero_cuenta}
                  onChange={(e) => setFCuenta({ ...fCuenta, numero_cuenta: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400"
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Tipo Cuenta</label>
                  <select 
                    value={fCuenta.tipo_cuenta}
                    onChange={(e) => setFCuenta({ ...fCuenta, tipo_cuenta: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400 font-bold"
                  >
                    <option value="Corriente">Corriente</option>
                    <option value="Ahorros">Ahorros</option>
                    <option value="Zelle">Zelle</option>
                    <option value="Caja Chica">Caja Chica</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Moneda Base</label>
                  <select 
                    value={fCuenta.moneda_codigo}
                    onChange={(e) => setFCuenta({ ...fCuenta, moneda_codigo: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400 font-bold"
                  >
                    <option value="USD">USD</option>
                    <option value="VES">VES</option>
                  </select>
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Saldo Inicial (USD)</label>
                <input 
                  type="number" 
                  step="0.01"
                  placeholder="0.00" 
                  value={fCuenta.saldo_actual}
                  onChange={(e) => setFCuenta({ ...fCuenta, saldo_actual: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400"
                />
              </div>
              <div className="flex gap-2 justify-end pt-4 border-t border-slate-100">
                <button type="button" onClick={() => setModalCuenta(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-5 py-2.5 rounded-xl text-xs font-bold transition-all">Cancelar</button>
                <button type="submit" className="bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md">Crear Cuenta</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Movimiento Manual */}
      {modalMovimiento && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl animate-scaleIn">
            <div className="bg-slate-900 p-6 flex justify-between items-center text-white">
              <div>
                <h2 className="text-sm font-black uppercase tracking-wider">💸 Asiento Manual Bancario</h2>
                <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Modificación directa de fondos con auditoría</p>
              </div>
              <button onClick={() => setModalMovimiento(false)} className="text-slate-400 hover:text-white transition-colors text-lg">✕</button>
            </div>
            <form onSubmit={handleCrearMovimiento} className="p-6 space-y-4">
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Cuenta / Banco Afectado</label>
                <select 
                  value={fMovimiento.id_cuenta}
                  onChange={(e) => setFMovimiento({ ...fMovimiento, id_cuenta: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400 font-bold"
                  required
                >
                  <option value="">-- Seleccione una cuenta --</option>
                  {cuentas.map(c => (
                    <option key={c.id} value={c.id}>{c.banco_nombre} ({c.numero_cuenta})</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Tipo Operación</label>
                  <select 
                    value={fMovimiento.tipo_movimiento}
                    onChange={(e) => setFMovimiento({ ...fMovimiento, tipo_movimiento: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400 font-bold"
                  >
                    <option value="Ingreso">Ingreso (Entrada)</option>
                    <option value="Egreso">Egreso (Salida)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Monto (USD)</label>
                  <input 
                    type="number" 
                    step="0.01" 
                    placeholder="0.00"
                    value={fMovimiento.monto}
                    onChange={(e) => setFMovimiento({ ...fMovimiento, monto: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400"
                    required
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Descripción del Asiento</label>
                <input 
                  type="text" 
                  placeholder="Ej: Pago de nómina mes, Reposición de caja chica..." 
                  value={fMovimiento.descripcion}
                  onChange={(e) => setFMovimiento({ ...fMovimiento, descripcion: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Número de Referencia (Opcional)</label>
                <input 
                  type="text" 
                  placeholder="Referencia bancaria o de recibo" 
                  value={fMovimiento.referencia}
                  onChange={(e) => setFMovimiento({ ...fMovimiento, referencia: e.target.value })}
                  className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400 font-mono"
                />
              </div>
              <div className="flex gap-2 justify-end pt-4 border-t border-slate-100">
                <button type="button" onClick={() => setModalMovimiento(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-5 py-2.5 rounded-xl text-xs font-bold transition-all">Cancelar</button>
                <button type="submit" className="bg-sky-600 hover:bg-sky-500 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md">Asentar Movimiento</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Abonar / Cobrar / Pagar Deuda */}
      {modalAbono && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-lg overflow-hidden shadow-2xl animate-scaleIn">
            <div className="bg-slate-900 p-6 flex justify-between items-center text-white">
              <div>
                <h2 className="text-sm font-black uppercase tracking-wider">
                  {deudaSeleccionada?.tipo_operacion === 'Cobrar' ? '📥 Registrar Cobro (Abono CxC)' : '📤 Registrar Pago (Abono CxP)'}
                </h2>
                <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Asentamiento contable con ajuste de fluctuación cambiaria</p>
              </div>
              <button onClick={() => setModalAbono(false)} className="text-slate-400 hover:text-white transition-colors text-lg">✕</button>
            </div>
            
            {!resultadoAbono ? (
              <form onSubmit={handleProcesarAbono} className="p-6 space-y-4">
                <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 text-xs space-y-2">
                  <div className="flex justify-between font-bold">
                    <span className="text-slate-500">Deudor / Proveedor:</span>
                    <span className="text-slate-900">{deudaSeleccionada?.razon_social}</span>
                  </div>
                  <div className="flex justify-between font-mono text-[11px]">
                    <span className="text-slate-500">Monto Pendiente USD:</span>
                    <span className="text-slate-900 font-bold">${parseFloat(deudaSeleccionada?.monto_pendiente_usd).toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between font-mono text-[11px]">
                    <span className="text-slate-500">Tasa de Emisión:</span>
                    <span className="text-slate-900">{parseFloat(deudaSeleccionada?.tasa_emision).toFixed(2)} Bs/$</span>
                  </div>
                  <div className="flex justify-between font-mono text-[11px]">
                    <span className="text-slate-500">Tasa BCV de Hoy:</span>
                    <span className="text-sky-600 font-bold">{tasaBCV.toFixed(2)} Bs/$</span>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Cuenta Bancaria Receptora/Pagadora</label>
                  <select 
                    value={fAbono.id_cuenta_banco}
                    onChange={(e) => setFAbono({ ...fAbono, id_cuenta_banco: e.target.value })}
                    className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400 font-bold"
                    required
                  >
                    <option value="">-- Seleccione una cuenta --</option>
                    {cuentas.map(c => (
                      <option key={c.id} value={c.id}>{c.banco_nombre} ({c.numero_cuenta})</option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Monto a Abonar (USD)</label>
                    <input 
                      type="number" 
                      step="0.01" 
                      max={deudaSeleccionada?.monto_pendiente_usd}
                      value={fAbono.monto_abonado_usd}
                      onChange={(e) => setFAbono({ ...fAbono, monto_abonado_usd: e.target.value })}
                      className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400"
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Referencia de Pago</label>
                    <input 
                      type="text" 
                      value={fAbono.referencia}
                      onChange={(e) => setFAbono({ ...fAbono, referencia: e.target.value })}
                      className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400 font-mono font-bold"
                      required
                    />
                  </div>
                </div>

                <div className="flex gap-2 justify-end pt-4 border-t border-slate-100">
                  <button type="button" onClick={() => setModalAbono(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-5 py-2.5 rounded-xl text-xs font-bold transition-all">Cancelar</button>
                  <button type="submit" className="bg-emerald-600 hover:bg-emerald-500 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md">Asentar Abono</button>
                </div>
              </form>
            ) : (
              // Vista de Resultado del Abono y Fluctuación
              <div className="p-6 space-y-6">
                <div className="text-center py-4 bg-emerald-50 border border-emerald-100 rounded-3xl">
                  <span className="text-3xl">🎉</span>
                  <h3 className="text-sm font-black text-emerald-800 uppercase tracking-wider mt-2">Abono Asentado Exitosamente</h3>
                  <p className="text-[10px] text-emerald-600 font-bold uppercase mt-1">Control fiscal de variación cambiaria</p>
                </div>

                <div className="bg-slate-50 rounded-2xl p-5 border border-slate-200 space-y-3 text-xs">
                  <div className="flex justify-between border-b border-slate-200 pb-2">
                    <span className="font-bold text-slate-500">Monto Restante Pendiente:</span>
                    <span className="font-bold text-slate-900 font-mono">${resultadoAbono.monto_pendiente_restante} USD</span>
                  </div>
                  
                  <div className="flex justify-between border-b border-slate-200 pb-2">
                    <span className="font-bold text-slate-500">Diferencial en Bolívares:</span>
                    <span className={`font-black font-mono ${resultadoAbono.diferencial_ves >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                      {resultadoAbono.diferencial_ves >= 0 ? '+' : ''}{resultadoAbono.diferencial_ves.toLocaleString('es-VE', { minimumFractionDigits: 2 })} VES
                    </span>
                  </div>

                  <div className="flex justify-between pt-1">
                    <span className="font-bold text-slate-500">Impacto en Resultados:</span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase border ${
                      resultadoAbono.impacto.includes('Ganancia') 
                        ? 'bg-emerald-50 text-emerald-600 border-emerald-200' 
                        : resultadoAbono.impacto.includes('Pérdida') 
                          ? 'bg-rose-50 text-rose-600 border-rose-200' 
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                    }`}>
                      {resultadoAbono.impacto}
                    </span>
                  </div>
                </div>

                <button 
                  onClick={() => setModalAbono(false)}
                  className="w-full bg-slate-900 hover:bg-slate-800 text-white py-3 rounded-2xl text-xs font-black uppercase transition-all shadow-md"
                >
                  Entendido / Cerrar
                </button>
              </div>
            )}

          </div>
        </div>
      )}
    </div>
  );
}
