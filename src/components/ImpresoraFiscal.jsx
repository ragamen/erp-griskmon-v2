import React, { useState, useEffect } from 'react';
import { useApp } from '../context/useApp';

export default function ImpresoraFiscal() {
  const { tasaBCV, inquilino } = useApp();
  const [modalAbierto, setModalAbierto] = useState(false);
  const [rawComandos, setRawComandos] = useState('');

  // Cargar comandos de César Carpio por defecto
  const cesarSample = `iR*V263532112
iS*CI OPERATIVA DE ALIM
i01AV. PRINCIPAL LOCAL 1
---
 000000030000001000PRODUCTO EXENTO
!000000050000001000PRODUCTO TASA GRAL
"000000070000001000PRODUCTO TASA REDU
#000000090000001000PRODUCTO TASA ADIC
101
3`;

  useEffect(() => {
    // Al iniciar, intentar cargar la última factura generada del POS
    const ultimaVenta = localStorage.getItem('griskmon_latest_tfhka_commands');
    if (ultimaVenta) {
      setRawComandos(ultimaVenta);
    } else {
      setRawComandos(cesarSample);
    }
  }, [modalAbierto]);

  // Parser en caliente del protocolo fiscal TFHKA / Factory HKA de Venezuela
  const interpretarProtocolo = (texto) => {
    const lines = texto.split('\n');
    let rif = 'N/A';
    let nombre = 'CONSUMIDOR FINAL';
    let direccion = 'N/A';
    let items = [];
    let paymentMethod = '';
    let isClosed = false;

    lines.forEach(line => {
      const cleanLine = line.trim();
      if (!cleanLine) return;

      if (cleanLine.startsWith('iR*')) {
        rif = cleanLine.substring(3).trim();
      } else if (cleanLine.startsWith('iS*')) {
        nombre = cleanLine.substring(3).trim();
      } else if (cleanLine.startsWith('i01')) {
        direccion = cleanLine.substring(3).trim();
      } else if (cleanLine === '3') {
        isClosed = true;
      } else if (cleanLine === '101') {
        paymentMethod = 'EFECTIVO / DIVISAS';
      } else if (cleanLine === '202') {
        paymentMethod = 'PAGO MÓVIL / BANCO';
      } else if ([' ', '!', '"', '#'].includes(cleanLine[0]) && cleanLine.length > 21) {
        // Formato: [TasaChar][Precio:10][Cantidad:10][Nombre]
        const rateChar = cleanLine[0];
        const priceStr = cleanLine.substring(1, 11);
        const qtyStr = cleanLine.substring(11, 21);
        const nameStr = cleanLine.substring(21);

        const price = parseFloat(priceStr) / 100.0;
        const qty = parseFloat(qtyStr) / 1000.0;
        
        let alicuotaPct = 0;
        let alicuotaTag = 'E'; // E = Exento
        if (rateChar === '!') { alicuotaPct = 16.00; alicuotaTag = 'G'; } // G = General (16%)
        else if (rateChar === '"') { alicuotaPct = 8.00; alicuotaTag = 'R'; } // R = Reducido (8%)
        else if (rateChar === '#') { alicuotaPct = 22.00; alicuotaTag = 'A'; } // A = Adicional/Lujo (22%)

        items.push({
          tag: alicuotaTag,
          pct: alicuotaPct,
          price,
          qty,
          name: nameStr.toUpperCase(),
          total: price * qty
        });
      }
    });

    // Matemática Fiscal Blindada
    let subtotal = 0;
    let baseE = 0; // Exento
    let baseG = 0; // 16%
    let baseR = 0; // 8%
    let baseA = 0; // 22%
    
    let ivaG = 0;
    let ivaR = 0;
    let ivaA = 0;

    items.forEach(item => {
      subtotal += item.total;
      if (item.tag === 'E') {
        baseE += item.total;
      } else if (item.tag === 'G') {
        baseG += item.total;
        ivaG += item.total * 0.16;
      } else if (item.tag === 'R') {
        baseR += item.total;
        ivaR += item.total * 0.08;
      } else if (item.tag === 'A') {
        baseA += item.total;
        ivaA += item.total * 0.22;
      }
    });

    const totalIva = ivaG + ivaR + ivaA;
    
    // Si se pagó en Divisas (Efectivo) activar IGTF del 3%
    let igtf = 0;
    if (paymentMethod === 'EFECTIVO / DIVISAS') {
      igtf = (subtotal + totalIva) * 0.03;
    }

    const totalUsd = subtotal + totalIva + igtf;
    const totalVes = totalUsd * (tasaBCV || 40.00);

    return {
      rif,
      nombre,
      direccion,
      items,
      paymentMethod,
      isClosed,
      subtotal,
      baseE,
      baseG,
      baseR,
      baseA,
      ivaG,
      ivaR,
      ivaA,
      totalIva,
      igtf,
      totalUsd,
      totalVes
    };
  };

  const dataFiscal = interpretarProtocolo(rawComandos);

  const insertarComando = (cmd) => {
    setRawComandos(prev => prev + '\n' + cmd);
  };

  return (
    <>
      {/* Mini Widget Status Clickable */}
      <div 
        onClick={() => setModalAbierto(true)}
        className="flex items-center justify-between p-3 bg-slate-800 hover:bg-slate-750 rounded-xl border border-slate-700 text-xs mt-3 cursor-pointer transition-all animate-fadeIn select-none shadow"
      >
        <div className="flex items-center gap-2">
          <span className="text-sm">📠</span>
          <div>
            <div className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">Simulador Fiscal</div>
            <div className="text-[8px] text-emerald-400 font-bold font-mono">TFHKA INTERPRETER</div>
          </div>
        </div>
        <span className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />
      </div>

      {/* Modal Emulador Impresora Fiscal */}
      {modalAbierto && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-850 rounded-3xl p-8 max-w-5xl w-full shadow-2xl animate-scaleUp text-xs font-semibold flex flex-col h-[90vh]">
            
            {/* Header del Modal */}
            <div className="flex justify-between items-center border-b border-slate-800 pb-4 mb-6">
              <div>
                <h2 className="text-base font-black text-sky-400 uppercase tracking-tight flex items-center gap-2">
                  <span>📠 Emulador de Impresora Fiscal Homologada</span>
                  <span className="text-[8px] font-bold bg-slate-850 text-slate-400 px-2 py-0.5 rounded border border-slate-800">PROTOCOLO VENEZUELA</span>
                </h2>
                <p className="text-[9px] text-slate-500 uppercase tracking-widest mt-1">Interpreta tramas de datos seriales en caliente según las normativas del SENIAT</p>
              </div>
              <button 
                onClick={() => setModalAbierto(false)}
                className="bg-slate-850 hover:bg-slate-800 text-slate-400 hover:text-white px-4 py-2 rounded-xl text-[10px] font-black uppercase border border-slate-800 transition-colors"
              >
                Cerrar Consola
              </button>
            </div>

            {/* Layout de Consola */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8 flex-1 overflow-hidden min-h-0">
              
              {/* Lado Izquierdo: Consola Sandbox de Entrada */}
              <div className="flex flex-col space-y-4 h-full min-h-0">
                <div className="flex justify-between items-center">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Trama del Conector Fiscal (RAW)</span>
                  <button 
                    onClick={() => setRawComandos(cesarSample)}
                    className="text-[9px] text-sky-500 hover:underline uppercase font-bold"
                  >
                    Cargar César's Sample
                  </button>
                </div>
                
                <textarea
                  className="w-full flex-1 p-4 bg-slate-950 border border-slate-800 rounded-2xl text-xs font-mono text-emerald-400 outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500 resize-none custom-scrollbar shadow-inner"
                  value={rawComandos}
                  onChange={e => setRawComandos(e.target.value)}
                  placeholder="Insertar tramas de protocolo..."
                />

                {/* Botones Rápidos de Inserción */}
                <div className="space-y-2.5">
                  <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider block">Inserción Rápida de Comandos (TFHKA)</span>
                  <div className="grid grid-cols-3 gap-2 text-[8px] font-black tracking-wider">
                    <button onClick={() => insertarComando('iR*V263532112')} className="bg-slate-850 hover:bg-slate-800 text-slate-300 p-2 rounded-lg border border-slate-800 uppercase">iR* RIF</button>
                    <button onClick={() => insertarComando('iS*CI OPERATIVA DE ALIM')} className="bg-slate-850 hover:bg-slate-800 text-slate-300 p-2 rounded-lg border border-slate-800 uppercase">iS* Nombre</button>
                    <button onClick={() => insertarComando('i01AV. PRINCIPAL LOCAL 1')} className="bg-slate-850 hover:bg-slate-800 text-slate-300 p-2 rounded-lg border border-slate-800 uppercase">i01 Dir</button>
                    
                    <button onClick={() => insertarComando(' 000000030000001000PRODUCTO EXENTO')} className="bg-slate-850 hover:bg-slate-800 text-slate-300 p-2 rounded-lg border border-slate-800 uppercase">[ ] Exento</button>
                    <button onClick={() => insertarComando('!000000050000001000PRODUCTO TASA GRAL')} className="bg-slate-850 hover:bg-slate-800 text-slate-300 p-2 rounded-lg border border-slate-800 uppercase">[!] Gral 16%</button>
                    <button onClick={() => insertarComando('#000000090000001000PRODUCTO TASA ADIC')} className="bg-slate-850 hover:bg-slate-800 text-slate-300 p-2 rounded-lg border border-slate-800 uppercase">[#] Lujo 22%</button>
                    
                    <button onClick={() => insertarComando('101')} className="bg-emerald-950/40 hover:bg-emerald-950 text-emerald-400 p-2 rounded-lg border border-emerald-900/60 uppercase">101 Cash</button>
                    <button onClick={() => insertarComando('202')} className="bg-indigo-950/40 hover:bg-indigo-950 text-indigo-400 p-2 rounded-lg border border-indigo-900/60 uppercase">202 Banco</button>
                    <button onClick={() => insertarComando('3')} className="bg-rose-950/40 hover:bg-rose-950 text-rose-400 p-2 rounded-lg border border-rose-900/60 uppercase">3 Cerrar</button>
                  </div>
                </div>
              </div>

              {/* Lado Derecho: Rollo de Papel Térmico Simulado */}
              <div className="flex flex-col items-center justify-start h-full min-h-0 bg-slate-950 rounded-3xl p-4 border border-slate-850 overflow-hidden relative">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-3 block self-start">Salida Física del Dispositivo</span>
                
                {/* Papel Térmico */}
                <div className="bg-[#fefefa] text-slate-800 border border-slate-300 shadow-2xl p-6 font-mono text-[9px] w-72 leading-tight flex flex-col flex-1 overflow-y-auto custom-scrollbar select-none text-left rounded">
                  
                  {/* Encabezado del Comercio */}
                  <div className="text-center space-y-1 pb-2 border-b border-dashed border-slate-400">
                    <p className="font-bold text-xs uppercase tracking-tight">{inquilino?.nombre_empresa || 'LUIS GARCIA FP'}</p>
                    <p className="font-bold">RIF: {inquilino?.rif || 'V-08055784-8'}</p>
                    <p className="text-[8px] uppercase">{inquilino?.direccion_fiscal || 'AV. PRINCIPAL, LOCAL 1'}</p>
                    <p className="text-[8px]">TELÉFONO: {inquilino?.telefono_principal || '0212-0000000'}</p>
                  </div>

                  {/* Datos del Cliente */}
                  <div className="py-2 border-b border-dashed border-slate-400 space-y-0.5 text-[8px] uppercase">
                    <div className="flex justify-between"><span className="font-bold">CLIENTE:</span><span>{dataFiscal.nombre}</span></div>
                    <div className="flex justify-between"><span className="font-bold">RIF/CI:</span><span>{dataFiscal.rif}</span></div>
                    <div className="flex justify-between"><span className="font-bold">DIR:</span><span>{dataFiscal.direccion}</span></div>
                  </div>

                  {/* Detalle de Artículos */}
                  <div className="py-3 flex-1 space-y-2">
                    <div className="flex justify-between font-bold border-b border-slate-200 pb-1 text-[8px]">
                      <span>DESCRIPCIÓN</span>
                      <span className="w-16 text-right">TOTAL</span>
                    </div>

                    {dataFiscal.items.map((item, index) => (
                      <div key={index} className="space-y-0.5">
                        <div className="flex justify-between font-black uppercase text-[8px]">
                          <span>{item.name}</span>
                          <span className="font-bold">${item.total.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between text-slate-500 text-[8px]">
                          <span>{item.qty.toFixed(3)} X ${item.price.toFixed(2)}</span>
                          <span className="font-bold text-slate-800">({item.tag})</span>
                        </div>
                      </div>
                    ))}

                    {dataFiscal.items.length === 0 && (
                      <p className="text-center text-slate-400 italic py-8 text-[8px]">Esperando comandos de impresión...</p>
                    )}
                  </div>

                  {/* Base e Impuestos desglosados */}
                  {dataFiscal.isClosed && (
                    <div className="border-t border-slate-300 pt-2 space-y-1 text-[8px]">
                      
                      {dataFiscal.baseE > 0 && (
                        <div className="flex justify-between text-slate-600">
                          <span>BASE EXENTA (0%):</span>
                          <span>${dataFiscal.baseE.toFixed(2)}</span>
                        </div>
                      )}
                      
                      {dataFiscal.baseG > 0 && (
                        <div className="flex justify-between text-slate-600">
                          <span>BASE GRAL (16.00%):</span>
                          <span>${dataFiscal.baseG.toFixed(2)}</span>
                        </div>
                      )}
                      {dataFiscal.ivaG > 0 && (
                        <div className="flex justify-between text-slate-700">
                          <span>IVA GENERAL (16.00%):</span>
                          <span>${dataFiscal.ivaG.toFixed(2)}</span>
                        </div>
                      )}

                      {dataFiscal.baseR > 0 && (
                        <div className="flex justify-between text-slate-600">
                          <span>BASE REDUCIDA (8.00%):</span>
                          <span>${dataFiscal.baseR.toFixed(2)}</span>
                        </div>
                      )}
                      {dataFiscal.ivaR > 0 && (
                        <div className="flex justify-between text-slate-700">
                          <span>IVA REDUCIDA (8.00%):</span>
                          <span>${dataFiscal.ivaR.toFixed(2)}</span>
                        </div>
                      )}

                      {dataFiscal.baseA > 0 && (
                        <div className="flex justify-between text-slate-600">
                          <span>BASE ADICIONAL (22.00%):</span>
                          <span>${dataFiscal.baseA.toFixed(2)}</span>
                        </div>
                      )}
                      {dataFiscal.ivaA > 0 && (
                        <div className="flex justify-between text-slate-700">
                          <span>IVA ADICIONAL (22.00%):</span>
                          <span>${dataFiscal.ivaA.toFixed(2)}</span>
                        </div>
                      )}

                      {dataFiscal.igtf > 0 && (
                        <div className="flex justify-between font-bold text-orange-600 border-t border-slate-100 pt-1">
                          <span>RECARGO IGTF (3.00%):</span>
                          <span>${dataFiscal.igtf.toFixed(2)}</span>
                        </div>
                      )}

                      {/* Totales */}
                      <div className="border-t border-dashed border-slate-400 pt-2 space-y-1 text-slate-900 font-bold">
                        <div className="flex justify-between text-[10px]">
                          <span>TOTAL USD:</span>
                          <span>${dataFiscal.totalUsd.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between text-[11px] font-black border-t border-slate-200 pt-1">
                          <span>TOTAL BS:</span>
                          <span>Bs. {dataFiscal.totalVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })}</span>
                        </div>
                      </div>

                      {/* Método de pago */}
                      {dataFiscal.paymentMethod && (
                        <div className="flex justify-between text-slate-500 font-bold border-t border-slate-100 pt-1 text-[7px]">
                          <span>FORMA DE PAGO:</span>
                          <span>{dataFiscal.paymentMethod}</span>
                        </div>
                      )}

                      {/* Datos de control fiscal SENIAT */}
                      <div className="pt-4 text-center space-y-1 text-[7px] text-slate-500 border-t border-slate-200 mt-3 uppercase">
                        <p className="font-black text-slate-800">*** FACTURA FISCAL ***</p>
                        <p>NRO FACTURA: FAC-20260527-0000028</p>
                        <p>SERIAL FISCAL: HKA80557848-SIM</p>
                        <p>HORA: {new Date().toLocaleTimeString('es-VE')}</p>
                        <p>FECHA: {new Date().toLocaleDateString('es-VE')}</p>
                        <div className="pt-2 flex flex-col items-center">
                          <span className="text-xl">📱</span>
                          <span className="text-[6px] text-slate-400">LECTURA QR FISCAL PROV. 0012</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {!dataFiscal.isClosed && dataFiscal.items.length > 0 && (
                    <div className="border-t border-dashed border-slate-400 pt-2 text-center text-slate-400 text-[8px] animate-pulse">
                      <span>*** DOCUMENTO ABIERTO ***</span>
                    </div>
                  )}

                </div>
              </div>

            </div>
          </div>
        </div>
      )}
    </>
  );
}
