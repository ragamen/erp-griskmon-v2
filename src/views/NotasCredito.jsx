import React, { useState, useEffect } from 'react';
import { api } from '../api';
import toast from 'react-hot-toast';

export default function NotasCredito() {
  const [documentos, setDocumentos] = useState([]);
  const [facturas, setFacturas] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [busqueda, setBusqueda] = useState('');
  const [modalAbierto, setModalAbierto] = useState(false);
  const [modalTipo, setModalTipo] = useState('Credito'); // 'Credito' o 'Debito'
  const [facturaSeleccionada, setFacturaSeleccionada] = useState(null);
  
  // Campos del formulario
  const [motivo, setMotivo] = useState('');
  const [montoExtraUsd, setMontoExtraUsd] = useState('');
  const [itemsDevueltos, setItemsDevueltos] = useState([]); // Array de { id_producto, cantidad, maxCantidad, nombre }

  useEffect(() => {
    cargarDatos();
  }, []);

  const cargarDatos = async () => {
    try {
      setCargando(true);
      const docs = await api.notasCredito.listar().catch(() => []);
      const facts = await api.notasCredito.facturas().catch(() => []);
      setDocumentos(docs || []);
      setFacturas(facts || []);
    } catch (err) {
      toast.error('Error al cargar documentos fiscales correctivos.');
    } finally {
      setCargando(false);
    }
  };

  const handleSeleccionarFactura = async (factId) => {
    try {
      const fact = facturas.find(f => f.id === factId);
      if (!fact) return;

      // Obtener detalle completo de la factura para la anulación parcial
      const detalle = await api.ventas.documento(fact.id).catch(() => null);
      if (detalle && Array.isArray(detalle.renglones)) {
        const items = detalle.renglones.map(det => ({
          id_producto: det.id_producto,
          nombre: det.nombre_producto,
          cantidad: det.cantidad,
          maxCantidad: det.cantidad,
        }));
        setItemsDevueltos(items);
      } else {
        setItemsDevueltos([]);
      }
      setFacturaSeleccionada(fact);
    } catch (err) {
      toast.error('Error al obtener los detalles de la factura.');
    }
  };

  const handleEmitirNota = async (e) => {
    e.preventDefault();
    if (!facturaSeleccionada) {
      toast.error('Debe seleccionar una factura de origen.');
      return;
    }
    if (!motivo.trim()) {
      toast.error('Debe ingresar el motivo de la corrección.');
      return;
    }

    try {
      if (modalTipo === 'Credito') {
        const payload = {
          id_documento_origen: facturaSeleccionada.documento_fiscal_id,
          motivo,
          // Si el total de items devueltos coincide con el original, o si se prefiere completo, pasar array vacío para 100% de devolución
          lista_items_devueltos: itemsDevueltos.map(i => ({
            id_producto: i.id_producto,
            cantidad: i.cantidad
          }))
        };
        const res = await api.notasCredito.crearNC(payload);
        toast.success(`Nota de Crédito emitida: ${res.numero_nota_credito}`);
      } else {
        const extra = parseFloat(montoExtraUsd);
        if (isNaN(extra) || extra <= 0) {
          toast.error('Debe ingresar un monto adicional válido en USD.');
          return;
        }
        const payload = {
          id_documento_origen: facturaSeleccionada.documento_fiscal_id,
          motivo,
          monto_extra_usd: extra
        };
        const res = await api.notasCredito.crearND(payload);
        toast.success(`Nota de Débito emitida: ${res.numero_nota_debito}`);
      }

      setModalAbierto(false);
      setFacturaSeleccionada(null);
      setMotivo('');
      setMontoExtraUsd('');
      setItemsDevueltos([]);
      cargarDatos();
    } catch (err) {
      toast.error(err.message || 'Error al emitir el documento correctivo.');
    }
  };

  const handleCantidadChange = (index, valor) => {
    const list = [...itemsDevueltos];
    const nVal = Math.min(list[index].maxCantidad, Math.max(0, parseInt(valor || 0)));
    list[index].cantidad = nVal;
    setItemsDevueltos(list);
  };

  const filtrados = documentos.filter(doc => 
    doc.numero_factura?.toLowerCase().includes(busqueda.toLowerCase()) ||
    doc.factura_afectada?.toLowerCase().includes(busqueda.toLowerCase()) ||
    doc.motivo?.toLowerCase().includes(busqueda.toLowerCase())
  );

  if (cargando) {
    return (
      <div className="p-12 text-center text-slate-500 font-bold uppercase tracking-widest animate-pulse">
        Cargando libro de ajustes fiscales...
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">📝 Notas de Crédito & Débito</h1>
          <p className="text-xs text-slate-500 font-bold uppercase tracking-widest mt-1">
            Reversión de transacciones, devoluciones de inventario y ajustes de facturación (Providencia 0071)
          </p>
        </div>
        <div className="flex gap-2">
          <button 
            onClick={() => { setModalTipo('Credito'); setModalAbierto(true); }}
            className="bg-rose-600 hover:bg-rose-500 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md flex items-center gap-2"
          >
            ➖ Emitir Nota de Crédito
          </button>
          <button 
            onClick={() => { setModalTipo('Debito'); setModalAbierto(true); }}
            className="bg-indigo-600 hover:bg-indigo-500 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md flex items-center gap-2"
          >
            ➕ Emitir Nota de Débito
          </button>
        </div>
      </div>

      {/* Caja de búsqueda */}
      <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm flex items-center">
        <input 
          type="text" 
          placeholder="Buscar por número de nota, factura afectada o motivo..." 
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400"
        />
      </div>

      {/* Listado de Documentos Fiscales Correctivos */}
      <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600">
            <thead className="bg-slate-50 text-slate-500 font-black uppercase tracking-wider border-b border-slate-200">
              <tr>
                <th className="px-6 py-4">Tipo</th>
                <th className="px-6 py-4">Nro. Ajuste</th>
                <th className="px-6 py-4">Factura Afectada</th>
                <th className="px-6 py-4">Fecha Emisión</th>
                <th className="px-6 py-4">Motivo</th>
                <th className="px-6 py-4 text-right">Monto (USD)</th>
                <th className="px-6 py-4 text-right">Monto (VES)</th>
                <th className="px-6 py-4 text-center">Estatus</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtrados.length === 0 ? (
                <tr>
                  <td colSpan="8" className="px-6 py-12 text-center text-slate-400 italic">
                    No se han encontrado notas de crédito o débito registradas.
                  </td>
                </tr>
              ) : (
                filtrados.map((doc) => (
                  <tr key={doc.id} className="hover:bg-slate-50/50 transition-colors">
                    <td className="px-6 py-4">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border ${
                        doc.tipo_documento === 'Nota de Credito' 
                          ? 'bg-rose-50 text-rose-600 border-rose-200' 
                          : 'bg-indigo-50 text-indigo-600 border-indigo-200'
                      }`}>
                        {doc.tipo_documento === 'Nota de Credito' ? 'CRÉDITO (➖)' : 'DÉBITO (➕)'}
                      </span>
                    </td>
                    <td className="px-6 py-4 font-mono font-bold text-slate-900">{doc.numero_factura}</td>
                    <td className="px-6 py-4 font-mono font-semibold text-sky-600">{doc.factura_afectada}</td>
                    <td className="px-6 py-4 text-slate-500">
                      {new Date(doc.fecha_emision).toLocaleString('es-VE')}
                    </td>
                    <td className="px-6 py-4 font-medium text-slate-700">{doc.motivo}</td>
                    <td className={`px-6 py-4 text-right font-bold text-sm ${
                      doc.tipo_documento === 'Nota de Credito' ? 'text-rose-600' : 'text-indigo-600'
                    }`}>
                      {doc.tipo_documento === 'Nota de Credito' ? '-' : '+'}${Math.abs(parseFloat(doc.total_final_usd)).toFixed(2)}
                    </td>
                    <td className={`px-6 py-4 text-right font-mono font-semibold text-xs ${
                      doc.tipo_documento === 'Nota de Credito' ? 'text-rose-600' : 'text-indigo-600'
                    }`}>
                      {doc.tipo_documento === 'Nota de Credito' ? '-' : '+'}{Math.abs(parseFloat(doc.total_final_ves)).toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                    </td>
                    <td className="px-6 py-4 text-center">
                      <span className="bg-emerald-50 text-emerald-600 px-2 py-0.5 rounded-full text-[10px] font-bold border border-emerald-200">
                        {doc.estatus}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal de Emisión */}
      {modalAbierto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-2xl overflow-hidden shadow-2xl animate-scaleIn">
            <div className="bg-slate-900 p-6 flex justify-between items-center text-white">
              <div>
                <h2 className="text-sm font-black uppercase tracking-wider">
                  {modalTipo === 'Credito' ? '➖ Emitir Nota de Crédito' : '➕ Emitir Nota de Débito'}
                </h2>
                <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Corrección contable inalterable</p>
              </div>
              <button 
                onClick={() => setModalAbierto(false)}
                className="text-slate-400 hover:text-white transition-colors text-lg"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleEmitirNota} className="p-6 space-y-6">
              {/* Seleccionar Factura */}
              <div className="space-y-2">
                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider block">Seleccionar Factura Afectada</label>
                <select 
                  onChange={(e) => handleSeleccionarFactura(e.target.value)}
                  className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400"
                  required
                >
                  <option value="">-- Seleccione una factura --</option>
                  {facturas.map(fact => (
                    <option key={fact.id} value={fact.id}>
                      {fact.numero_factura} ({fact.razon_social || 'Consumidor Final'}) - USD {parseFloat(fact.total_final_usd).toFixed(2)}
                    </option>
                  ))}
                </select>
              </div>

              {/* Si se selecciona factura, mostrar información y montos */}
              {facturaSeleccionada && (
                <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 text-xs grid grid-cols-2 gap-4">
                  <div>
                    <span className="text-[9px] font-bold text-slate-400 uppercase">Factura de Origen</span>
                    <p className="font-mono font-bold text-slate-900">{facturaSeleccionada.numero_factura}</p>
                  </div>
                  <div>
                    <span className="text-[9px] font-bold text-slate-400 uppercase">Cliente</span>
                    <p className="font-bold text-slate-900">{facturaSeleccionada.razon_social || 'Consumidor Final'}</p>
                  </div>
                  <div>
                    <span className="text-[9px] font-bold text-slate-400 uppercase">Total USD</span>
                    <p className="font-bold text-slate-900">${parseFloat(facturaSeleccionada.total_final_usd).toFixed(2)}</p>
                  </div>
                  <div>
                    <span className="text-[9px] font-bold text-slate-400 uppercase">Total Bolívares (VES)</span>
                    <p className="font-mono font-bold text-slate-900">{parseFloat(facturaSeleccionada.total_final_ves).toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs</p>
                  </div>
                </div>
              )}

              {/* Si es Nota de Crédito: Permitir Devolución Parcial por Items */}
              {modalTipo === 'Credito' && itemsDevueltos.length > 0 && (
                <div className="space-y-3">
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider block">Devolución Detallada por Artículos</label>
                  <div className="border border-slate-200 rounded-2xl overflow-hidden max-h-48 overflow-y-auto">
                    <table className="w-full text-left text-xs text-slate-600">
                      <thead className="bg-slate-100 font-bold text-slate-500 uppercase border-b border-slate-200">
                        <tr>
                          <th className="px-4 py-2">Artículo</th>
                          <th className="px-4 py-2 text-right">Cant. Vendida</th>
                          <th className="px-4 py-2 text-center w-24">Cant. Devuelta</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {itemsDevueltos.map((item, idx) => (
                          <tr key={item.id_producto}>
                            <td className="px-4 py-2 font-bold text-slate-800">{item.nombre}</td>
                            <td className="px-4 py-2 text-right font-mono font-semibold">{item.maxCantidad}</td>
                            <td className="px-4 py-2 text-center">
                              <input 
                                type="number" 
                                min="0" 
                                max={item.maxCantidad}
                                value={item.cantidad}
                                onChange={(e) => handleCantidadChange(idx, e.target.value)}
                                className="w-16 text-center text-xs font-bold px-2 py-1 rounded bg-slate-50 border border-slate-200"
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <span className="text-[10px] text-slate-400 italic block">El stock de los artículos devueltos será restituido automáticamente a los almacenes y lotes FIFO/FEFO correspondientes.</span>
                </div>
              )}

              {/* Si es Nota de Débito: Monto Extra */}
              {modalTipo === 'Debito' && (
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider block">Monto Adicional a Cargar (USD)</label>
                  <input 
                    type="number" 
                    step="0.01" 
                    min="0.01"
                    placeholder="0.00"
                    value={montoExtraUsd}
                    onChange={(e) => setMontoExtraUsd(e.target.value)}
                    className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400"
                    required
                  />
                  <span className="text-[10px] text-slate-400 italic block">Se le agregará el 16% de IVA sobre este monto base y el 3% de IGTF si corresponde al método original.</span>
                </div>
              )}

              {/* Motivo de la corrección */}
              <div className="space-y-2">
                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider block">Motivo o Justificación Contable</label>
                <textarea 
                  rows="3"
                  placeholder="Describa el motivo de la corrección (devolución de mercancía dañada, error de facturación, ajuste de precios)..."
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  className="w-full text-xs font-semibold px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-slate-400"
                  required
                ></textarea>
              </div>

              {/* Botón Acción */}
              <div className="flex gap-3 justify-end pt-4 border-t border-slate-100">
                <button 
                  type="button"
                  onClick={() => setModalAbierto(false)}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-5 py-2.5 rounded-xl text-xs font-bold transition-all"
                >
                  Cancelar
                </button>
                <button 
                  type="submit"
                  className={`text-white px-6 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md ${
                    modalTipo === 'Credito' ? 'bg-rose-600 hover:bg-rose-500' : 'bg-indigo-600 hover:bg-indigo-500'
                  }`}
                >
                  {modalTipo === 'Credito' ? 'Emitir Reversión (Nota Crédito)' : 'Emitir Ajuste (Nota Débito)'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
