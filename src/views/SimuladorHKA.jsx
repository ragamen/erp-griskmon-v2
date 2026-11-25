import React, { useState, useCallback, useEffect } from 'react';

/* ═══════════════════════════════════════════════════════════════
   Parser de Trama TFHKA
   Protocolo The Factory HKA — Venezuela
   ═══════════════════════════════════════════════════════════════ */
function parsearTrama(raw) {
  const resultado = {
    empresa: {},
    cliente: {},
    items: [],
    pago: null,
    cerrado: false,
    errores: [],
  };

  const lineas = raw.split('\n').map(l => l.trimEnd());

  lineas.forEach((linea, idx) => {
    if (!linea.trim()) return;
    const cmd = linea.charAt(0);

    // ── Headers con prefijo 'i' ────────────────────────────────────────
    if (cmd === 'i') {
      if (linea.startsWith('iR*')) { resultado.empresa.rif     = linea.substring(3); return; }
      if (linea.startsWith('iS*')) { resultado.empresa.nombre  = linea.substring(3); return; }
      if (linea.startsWith('i01')) { resultado.empresa.dir1    = linea.substring(3); return; }
      if (linea.startsWith('i02')) { resultado.cliente.rif     = linea.substring(3); return; }
      if (linea.startsWith('i03')) { resultado.cliente.nombre  = linea.substring(3); return; }
      if (linea.startsWith('i99')) { resultado.igtf            = linea.substring(3); return; }
      return;
    }

    // ── Separador ─────────────────────────────────────────────────────
    if (linea.trim() === '---') return;

    // ── Cierre de ticket ──────────────────────────────────────────────
    if (linea.trim() === '3') { resultado.cerrado = true; return; }

    // ── Reportes Z / X ────────────────────────────────────────────────
    if (linea === 'I0Z') { resultado.reporteZ = true; return; }
    if (linea === 'I0X') { resultado.reporteX = true; return; }

    // ── Códigos de pago (3 dígitos) ───────────────────────────────────
    const PAGOS = {
      '101': 'Efectivo',
      '102': 'Pago Móvil',
      '103': 'Transferencia',
      '116': 'Tarjeta de Débito/Crédito',
      '120': 'Divisas / Zelle',
      '202': 'Banco / Transf. Bancaria',
    };
    if (PAGOS[linea.trim()]) {
      resultado.pago = PAGOS[linea.trim()];
      return;
    }

    // ── Ítems: prefijo de 1 carácter ──────────────────────────────────
    const ITEM_CMDS = { ' ': 'EXENTO', '!': 'GENERAL 16%', '"': 'REDUCIDO 8%', '#': 'LUJO 22%' };
    if (ITEM_CMDS[cmd] !== undefined) {
      if (linea.length < 19) {
        resultado.errores.push(`Línea ${idx + 1}: ítem demasiado corto ("${linea}")`);
        return;
      }
      const precioStr = linea.substring(1, 11);
      const cantStr   = linea.substring(11, 19);
      const desc      = linea.substring(19);
      const precio    = parseInt(precioStr, 10) / 100;
      const cant      = parseInt(cantStr,   10) / 1000;

      if (isNaN(precio) || isNaN(cant)) {
        resultado.errores.push(`Línea ${idx + 1}: precio o cantidad inválidos`);
        return;
      }

      resultado.items.push({
        alicuota: ITEM_CMDS[cmd],
        cmd,
        precio,
        cant,
        total: parseFloat((precio * cant).toFixed(2)),
        desc: desc.trim(),
      });
      return;
    }

    resultado.errores.push(`Línea ${idx + 1}: comando desconocido ("${linea.substring(0, 4)}...")`);
  });

  return resultado;
}

/* Calcula los totales fiscales del ticket */
function calcularTotales(items) {
  let base_exenta = 0, base_general = 0, base_reducida = 0, base_lujo = 0;
  let iva = 0, subtotal = 0;

  items.forEach(i => {
    subtotal += i.total;
    if (i.cmd === ' ')  { base_exenta   += i.total; }
    if (i.cmd === '!') { base_general  += i.total / 1.16; iva += i.total - i.total / 1.16; }
    if (i.cmd === '"') { base_reducida += i.total / 1.08; iva += i.total - i.total / 1.08; }
    if (i.cmd === '#') { base_lujo     += i.total / 1.22; iva += i.total - i.total / 1.22; }
  });

  return {
    base_exenta:   parseFloat(base_exenta.toFixed(2)),
    base_general:  parseFloat(base_general.toFixed(2)),
    base_reducida: parseFloat(base_reducida.toFixed(2)),
    base_lujo:     parseFloat(base_lujo.toFixed(2)),
    iva:           parseFloat(iva.toFixed(2)),
    subtotal:      parseFloat(subtotal.toFixed(2)),
    total:         parseFloat(subtotal.toFixed(2)),
  };
}

/* ═══════════════════════════════════════════════════════════════
   Colores por alícuota
   ═══════════════════════════════════════════════════════════════ */
const COLOR_ALICUOTA = {
  'EXENTO':       'text-slate-400',
  'GENERAL 16%':  'text-emerald-400',
  'REDUCIDO 8%':  'text-sky-400',
  'LUJO 22%':     'text-rose-400',
};

/* Referencia rápida del protocolo */
const REFERENCIA = [
  { cmd: 'iR*',  desc: 'RIF del establecimiento',  ejemplo: 'iR*J123456789' },
  { cmd: 'iS*',  desc: 'Nombre / Razón Social',     ejemplo: 'iS*MI EMPRESA C.A.' },
  { cmd: 'i01',  desc: 'Dirección fiscal',           ejemplo: 'i01AV. PRINCIPAL LOCAL 1' },
  { cmd: 'i02',  desc: 'RIF del cliente',            ejemplo: 'i02V12345678' },
  { cmd: 'i03',  desc: 'Nombre del cliente',         ejemplo: 'i03CONSUMIDOR FINAL' },
  { cmd: '---',  desc: 'Separador de sección',       ejemplo: '---' },
  { cmd: ' ',    desc: 'Ítem EXENTO',                ejemplo: ' 0000002500000001000LECHE COMPLETA' },
  { cmd: '!',    desc: 'Ítem GENERAL 16%',           ejemplo: '!0000005000000001000REFRESCO' },
  { cmd: '"',    desc: 'Ítem REDUCIDO 8%',           ejemplo: '"0000003000000001000POLLO' },
  { cmd: '#',    desc: 'Ítem LUJO 22%',              ejemplo: '#0000009000000001000WHISKY 750ML' },
  { cmd: '3',    desc: 'Cierre de ticket',            ejemplo: '3' },
  { cmd: '101',  desc: 'Pago: Efectivo',             ejemplo: '101' },
  { cmd: '102',  desc: 'Pago: Pago Móvil',           ejemplo: '102' },
  { cmd: '116',  desc: 'Pago: Tarjeta',              ejemplo: '116' },
  { cmd: '120',  desc: 'Pago: Divisas / Zelle',      ejemplo: '120' },
  { cmd: '202',  desc: 'Pago: Banco / Transferencia',ejemplo: '202' },
  { cmd: 'I0Z',  desc: 'Reporte Z (Cierre día)',     ejemplo: 'I0Z' },
  { cmd: 'I0X',  desc: 'Reporte X (Parcial)',        ejemplo: 'I0X' },
];

const TRAMA_EJEMPLO = `iR*J263532112
iS*CI OPERATIVA DE ALIMENTOS C.A.
i01AV. PRINCIPAL LOCAL 1, CARACAS
---
i02V12345678
i03JUAN PEREZ RODRIGUEZ
 000000030000001000LECHE COMPLETA 1L
!000000050000001000REFRESCO COLA 2L
"000000070000001000POLLO ENTERO KG
#000000090000001000WHISKY 750ML
3
202`;

/* ═══════════════════════════════════════════════════════════════
   Componente Principal
   ═══════════════════════════════════════════════════════════════ */
export default function SimuladorHKA() {
  const [trama, setTrama] = useState('');
  const [parsed, setParsed] = useState(null);
  const [totales, setTotales] = useState(null);

  const procesar = useCallback((texto) => {
    if (!texto.trim()) { setParsed(null); setTotales(null); return; }
    const p = parsearTrama(texto);
    setParsed(p);
    setTotales(calcularTotales(p.items));
  }, []);

  const handleChange = (e) => {
    setTrama(e.target.value);
    procesar(e.target.value);
  };

  const cargarEjemplo = () => { setTrama(TRAMA_EJEMPLO); procesar(TRAMA_EJEMPLO); };

  const cargarUltima = () => {
    const guardada = localStorage.getItem('griskmon_latest_tfhka_commands');
    if (guardada) { setTrama(guardada); procesar(guardada); }
    else alert('No hay ninguna trama guardada. Emite una factura primero.');
  };

  const cargarReporteZ = () => { setTrama('I0Z'); procesar('I0Z'); };
  const limpiar = () => { setTrama(''); setParsed(null); setTotales(null); };

  const insertarComando = (ejemplo) => {
    const nueva = trama + (trama.endsWith('\n') || !trama ? '' : '\n') + ejemplo;
    setTrama(nueva);
    procesar(nueva);
  };

  return (
    <div className="space-y-4 animate-fadeIn">
      {/* Encabezado */}
      <div className="border-b border-slate-100 pb-4">
        <h1 className="text-2xl font-black text-slate-900 tracking-tight">Simulador Fiscal HKA</h1>
        <p className="text-xs text-slate-500 font-bold uppercase tracking-widest mt-1">
          Protocolo TFHKA · The Factory HKA Venezuela
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">

        {/* ── Panel Izquierdo: Editor ─────────────────────────────── */}
        <div className="xl:col-span-2 space-y-4">

          {/* Botones rápidos */}
          <div className="flex flex-wrap gap-2">
            <button onClick={cargarUltima}  className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-black rounded-lg transition-all">
              Última Factura
            </button>
            <button onClick={cargarEjemplo} className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 text-white text-xs font-black rounded-lg transition-all">
              Cargar Ejemplo
            </button>
            <button onClick={cargarReporteZ} className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 text-white text-xs font-black rounded-lg transition-all">
              Reporte Z
            </button>
            <button onClick={limpiar} className="px-3 py-1.5 bg-rose-900 hover:bg-rose-800 text-white text-xs font-black rounded-lg transition-all">
              Limpiar
            </button>
          </div>

          {/* Editor de trama */}
          <div className="bg-slate-950 rounded-2xl border border-slate-800 overflow-hidden">
            <div className="flex items-center gap-2 px-4 py-2 border-b border-slate-800">
              <div className="w-2.5 h-2.5 rounded-full bg-rose-500" />
              <div className="w-2.5 h-2.5 rounded-full bg-amber-500" />
              <div className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
              <span className="text-slate-500 text-[10px] font-mono ml-2">trama_tfhka.txt</span>
            </div>
            <textarea
              value={trama}
              onChange={handleChange}
              placeholder={'Pega aquí la trama TFHKA cruda...\n\niR*J123456789\niS*MI EMPRESA C.A.\n---\n!000000050000001000PRODUCTO GENERAL\n3\n101'}
              className="w-full h-64 bg-transparent text-emerald-400 font-mono text-xs p-4 resize-none outline-none leading-relaxed placeholder-slate-700"
              spellCheck={false}
            />
          </div>

          {/* Referencia del protocolo */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-100">
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                Referencia del Protocolo — clic para insertar
              </span>
            </div>
            <div className="divide-y divide-slate-50 max-h-48 overflow-y-auto">
              {REFERENCIA.map(r => (
                <button
                  key={r.cmd}
                  onClick={() => insertarComando(r.ejemplo)}
                  className="w-full flex items-start gap-3 p-2.5 hover:bg-slate-50 text-left transition-colors group"
                >
                  <span className="font-mono text-[11px] font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded min-w-[3rem] text-center group-hover:bg-slate-900 group-hover:text-white transition-colors">
                    {r.cmd === ' ' ? '(sp)' : r.cmd}
                  </span>
                  <div>
                    <div className="text-xs font-bold text-slate-700">{r.desc}</div>
                    <div className="text-[10px] font-mono text-slate-400">{r.ejemplo}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* ── Panel Derecho: Vista Previa + Estadísticas ──────────── */}
        <div className="space-y-4">

          {/* Vista previa del rollo térmico */}
          <div className="bg-slate-50 rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-100">
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                Vista Previa · Rollo Térmico 80mm
              </span>
            </div>

            {!parsed ? (
              <div className="p-8 text-center">
                <p className="text-xs text-slate-400 italic">Escribe o pega una trama para ver la vista previa</p>
              </div>
            ) : (
              <div className="p-3 font-mono text-[10px] leading-relaxed text-slate-800 space-y-1">

                {/* Empresa */}
                {(parsed.empresa.rif || parsed.empresa.nombre) && (
                  <div className="text-center border-b border-dashed border-slate-300 pb-2 mb-2">
                    {parsed.empresa.rif    && <div className="font-black">{parsed.empresa.rif}</div>}
                    {parsed.empresa.nombre && <div className="font-bold text-[11px]">{parsed.empresa.nombre}</div>}
                    {parsed.empresa.dir1   && <div className="text-slate-500">{parsed.empresa.dir1}</div>}
                  </div>
                )}

                {/* Cliente */}
                {(parsed.cliente.rif || parsed.cliente.nombre) && (
                  <div className="border-b border-dashed border-slate-200 pb-2 mb-2">
                    {parsed.cliente.rif    && <div>RIF: {parsed.cliente.rif}</div>}
                    {parsed.cliente.nombre && <div>CLIENTE: {parsed.cliente.nombre}</div>}
                  </div>
                )}

                {/* Reporte Z/X */}
                {parsed.reporteZ && (
                  <div className="text-center font-black text-slate-900 border border-dashed border-slate-400 p-2 my-2">
                    *** REPORTE FISCAL Z ***<br />
                    <span className="text-[9px] font-normal text-slate-500">Cierre de Día</span>
                  </div>
                )}

                {/* Ítems */}
                {parsed.items.length > 0 && (
                  <div className="space-y-0.5 border-b border-dashed border-slate-300 pb-2 mb-2">
                    {parsed.items.map((item, i) => (
                      <div key={i} className="flex justify-between gap-2">
                        <div>
                          <span className={`text-[9px] font-bold ${COLOR_ALICUOTA[item.alicuota]} mr-1`}>
                            [{item.alicuota.split(' ')[0]}]
                          </span>
                          <span className="text-slate-700">{item.cant % 1 === 0 ? item.cant.toFixed(0) : item.cant.toFixed(3)}x {item.desc}</span>
                        </div>
                        <span className="font-bold whitespace-nowrap">${item.total.toFixed(2)}</span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Totales fiscales */}
                {totales && parsed.items.length > 0 && (
                  <div className="space-y-0.5 text-[10px] border-b border-dashed border-slate-300 pb-2 mb-2">
                    {totales.base_exenta  > 0 && <div className="flex justify-between"><span className="text-slate-500">Base Exenta:</span><span>${totales.base_exenta.toFixed(2)}</span></div>}
                    {totales.base_general > 0 && <div className="flex justify-between"><span className="text-slate-500">Base Gral 16%:</span><span>${totales.base_general.toFixed(2)}</span></div>}
                    {totales.base_reducida> 0 && <div className="flex justify-between"><span className="text-slate-500">Base Red 8%:</span><span>${totales.base_reducida.toFixed(2)}</span></div>}
                    {totales.base_lujo   > 0 && <div className="flex justify-between"><span className="text-slate-500">Base Lujo 22%:</span><span>${totales.base_lujo.toFixed(2)}</span></div>}
                    {totales.iva         > 0 && <div className="flex justify-between font-bold text-emerald-700"><span>IVA Total:</span><span>${totales.iva.toFixed(2)}</span></div>}
                    {parsed.igtf              && <div className="flex justify-between font-bold text-amber-600"><span>IGTF 3%:</span><span>Aplicado</span></div>}
                    <div className="flex justify-between font-black text-slate-900 text-[12px] pt-1">
                      <span>TOTAL USD:</span>
                      <span>${totales.total.toFixed(2)}</span>
                    </div>
                  </div>
                )}

                {/* Pago */}
                {parsed.pago && (
                  <div className="flex justify-between font-bold">
                    <span className="text-slate-500">Forma de Pago:</span>
                    <span>{parsed.pago}</span>
                  </div>
                )}

                {/* Estado del ticket */}
                <div className={`text-center text-[9px] font-black mt-2 py-1 rounded ${parsed.cerrado ? 'text-emerald-700 bg-emerald-50' : 'text-amber-700 bg-amber-50'}`}>
                  {parsed.cerrado ? '✓ TICKET CERRADO' : '⚠ TICKET ABIERTO (falta cmd 3)'}
                </div>

                {/* Errores */}
                {parsed.errores.length > 0 && (
                  <div className="mt-2 space-y-0.5">
                    {parsed.errores.map((e, i) => (
                      <div key={i} className="text-rose-600 text-[9px] bg-rose-50 px-2 py-0.5 rounded">⚠ {e}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Estadísticas */}
          {parsed && (
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">Estadísticas</span>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="bg-slate-50 rounded-xl p-2 text-center">
                  <div className="text-xl font-black text-slate-900">{parsed.items.length}</div>
                  <div className="text-[9px] text-slate-500 uppercase font-bold">Ítems</div>
                </div>
                <div className="bg-slate-50 rounded-xl p-2 text-center">
                  <div className="text-xl font-black text-emerald-700">${totales?.total.toFixed(2) || '0.00'}</div>
                  <div className="text-[9px] text-slate-500 uppercase font-bold">Total USD</div>
                </div>
                <div className="bg-slate-50 rounded-xl p-2 text-center">
                  <div className="text-xl font-black text-slate-900">{parsed.errores.length}</div>
                  <div className="text-[9px] text-slate-500 uppercase font-bold">Errores</div>
                </div>
                <div className={`rounded-xl p-2 text-center ${parsed.cerrado ? 'bg-emerald-50' : 'bg-amber-50'}`}>
                  <div className={`text-xs font-black ${parsed.cerrado ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {parsed.cerrado ? 'CERRADO' : 'ABIERTO'}
                  </div>
                  <div className="text-[9px] text-slate-500 uppercase font-bold">Estado</div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
