import React, { useEffect, useRef, useState } from 'react';

/**
 * EscanerBarcode.jsx
 * ──────────────────────────────────────────────────────
 * Componente modal que usa la cámara del dispositivo para
 * escanear códigos de barras / QR. Compatible con móvil
 * (conectado por WiFi LAN al mismo servidor).
 *
 * Usa html5-qrcode si está disponible, sino intenta la
 * API nativa BarcodeDetector del browser.
 * ──────────────────────────────────────────────────────
 */
export default function EscanerBarcode({ abierto, onCerrar, onCodigoDetectado, modoContinuo = false, modoInline = false }) {
  const contenedorRef = useRef(null);
  const scannerRef = useRef(null);
  const [estado, setEstado] = useState('iniciando'); // iniciando | activo | error
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!abierto) return;

    let cancelado = false;

    const iniciarScanner = async () => {
      try {
        // Importar dinámicamente html5-qrcode
        const { Html5Qrcode } = await import('html5-qrcode');
        if (cancelado) return;

        const scanner = new Html5Qrcode('escaner-barcode-container');
        scannerRef.current = scanner;

        await scanner.start(
          { facingMode: 'environment' }, // Cámara trasera
          {
            fps: 5, // Reducido a 5 para evitar congelamientos de CPU en móviles lentos
            qrbox: (viewfinderWidth, viewfinderHeight) => {
              const size = Math.min(viewfinderWidth * 0.8, 250);
              return { width: size, height: size * 0.5 }; 
            }
          },
          (codigo) => {
            // Código detectado
            onCodigoDetectado(codigo);
            
            if (!modoContinuo) {
              // Evitar múltiples lecturas
              if (scannerRef.current) {
                scannerRef.current.stop().catch(() => {});
              }
              onCerrar();
            }
          },
          () => {} // Sin acción por frame
        );

        // Si el componente se desmontó MIENTRAS la cámara se inicializaba
        if (cancelado) {
          await scanner.stop().catch(() => {});
          scanner.clear();
          return;
        }

        setEstado('activo');
      } catch (err) {
        if (cancelado) return;

        // Fallback: intentar con BarcodeDetector nativo
        if ('BarcodeDetector' in window) {
          try {
            await iniciarNativo();
            return;
          } catch {
            // Falló el fallback también
          }
        }

        setEstado('error');
        const errName = err?.name || '';
        const errMsg = err?.message || String(err);
        setErrorMsg(
          errName === 'NotAllowedError'
            ? 'Permisos de cámara denegados. Habilita el acceso en la configuración del navegador.'
            : errName === 'NotFoundError'
              ? 'No se encontró una cámara disponible en este dispositivo.'
              : `Error: ${errMsg}`
        );

      }
    };

    const iniciarNativo = async () => {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });

      const video = document.createElement('video');
      video.srcObject = stream;
      video.setAttribute('playsinline', 'true');
      video.style.width = '100%';
      video.style.borderRadius = '12px';

      if (contenedorRef.current) {
        contenedorRef.current.innerHTML = '';
        contenedorRef.current.appendChild(video);
      }

      await video.play();
      setEstado('activo');

      const detector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'qr_code', 'upc_a', 'upc_e'] });

      const intervalo = setInterval(async () => {
        if (cancelado) { clearInterval(intervalo); return; }
        try {
          const codigos = await detector.detect(video);
          if (codigos.length > 0) {
            onCodigoDetectado(codigos[0].rawValue);
            if (!modoContinuo) {
              clearInterval(intervalo);
              stream.getTracks().forEach(t => t.stop());
              onCerrar();
            }
          }
        } catch { /* frame sin detección */ }
      }, 200);

      scannerRef.current = { stop: () => {
        clearInterval(intervalo);
        stream.getTracks().forEach(t => t.stop());
      }};
    };

    iniciarScanner();

    return () => {
      cancelado = true;
      if (scannerRef.current) {
        try {
          if (typeof scannerRef.current.stop === 'function') {
            // Html5Qrcode.stop() devuelve una promesa
            Promise.resolve(scannerRef.current.stop()).catch(() => {});
          }
          if (typeof scannerRef.current.clear === 'function') {
            scannerRef.current.clear();
          }
        } catch (e) {
          console.warn("Error al detener el escáner:", e);
        }
        scannerRef.current = null;
      }
    };
  }, [abierto]);

  if (!abierto) return null;

  const wrapperCls = modoInline 
    ? "w-full h-full" 
    : "fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4";
    
  const containerCls = modoInline
    ? "bg-white w-full h-full flex flex-col"
    : "bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden animate-scaleUp";

  return (
    <div className={wrapperCls}>
      <div className={containerCls}>
        {/* Header */}
        {!modoInline && (
          <div className="flex justify-between items-center p-4 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-black text-slate-900 uppercase tracking-tight">📷 Escáner de Código</h3>
              <p className="text-[9px] text-slate-400 font-bold uppercase mt-0.5">Apunta la cámara al código de barras</p>
            </div>
            <button
              onClick={onCerrar}
              className="w-8 h-8 flex items-center justify-center bg-slate-100 hover:bg-slate-200 rounded-xl text-slate-500 hover:text-slate-800 transition-colors text-sm font-bold"
            >
              ✕
            </button>
          </div>
        )}

        {/* Visor de cámara */}
        <div className="p-4">
          <div className="relative w-full min-h-[240px] bg-slate-950 rounded-2xl overflow-hidden flex flex-col items-center justify-center">
            {/* Contenedor gestionado por html5-qrcode */}
            <div
              id="escaner-barcode-container"
              ref={contenedorRef}
              className="w-full"
            />
            
            {/* Overlay de estado gestionado por React */}
            {estado === 'iniciando' && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center text-center text-slate-500 text-xs animate-pulse space-y-2 p-8">
                <div className="text-3xl">📸</div>
                <p className="font-bold">Iniciando cámara...</p>
                <p className="text-[9px]">Acepta los permisos cuando el navegador lo solicite</p>
              </div>
            )}
          </div>

          {estado === 'error' && (
            <div className="mt-3 bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-700 font-bold">
              ⚠ {errorMsg}
            </div>
          )}

          {estado === 'activo' && (
            <div className="mt-3 bg-emerald-50 border border-emerald-200 rounded-xl p-2 text-[10px] text-emerald-700 font-bold text-center animate-pulse">
              🔍 Buscando código... acerca el producto a la cámara
            </div>
          )}
        </div>

        {/* Footer con entrada manual */}
        <div className="p-4 border-t border-slate-100 bg-slate-50">
          <p className="text-[9px] text-slate-400 font-bold uppercase mb-2">¿No funciona la cámara? Ingreso manual:</p>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const val = e.target.elements.codigo_manual.value.trim();
              if (val) {
                onCodigoDetectado(val);
                onCerrar();
              }
            }}
          >
            <input
              name="codigo_manual"
              placeholder="Escribe el código de barras..."
              className="flex-1 p-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none font-mono"
            />
            <button
              type="submit"
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-black rounded-xl transition-all"
            >
              Buscar
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
