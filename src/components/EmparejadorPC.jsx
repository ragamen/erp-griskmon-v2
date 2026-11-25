import React, { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { socket } from '../socket';
import { useApp } from '../context/useApp';

export default function EmparejadorPC({ abierto, onCerrar }) {
  const { inquilino } = useApp();
  const [roomId, setRoomId] = useState(null);
  const [conectado, setConectado] = useState(false);

  useEffect(() => {
    if (!abierto || !inquilino?.rif) return;

    let mounted = true;
    let currentRoomId = null;

    // Crear la sala de escaneo al abrir el modal
    socket.emit('crear_sala_escaneo', { tenantRif: inquilino.rif }, (res) => {
      if (mounted && res?.roomId) {
        currentRoomId = res.roomId;
        setRoomId(res.roomId);
      }
    });

    const handleMovilConectado = (data) => {
      if (data.roomId === currentRoomId) {
        setConectado(true);
        // Cerramos el modal automáticamente tras 1.5s de éxito
        setTimeout(() => {
          if (mounted) onCerrar();
        }, 1500);
      }
    };

    socket.on('movil_conectado', handleMovilConectado);

    return () => {
      mounted = false;
      socket.off('movil_conectado', handleMovilConectado);
      // NO cerramos la sala de escaneo al desmontar el modal, 
      // porque la PC necesita seguir escuchando eventos en esa sala.
      setRoomId(null);
      setConectado(false);
    };
  }, [abierto, inquilino?.rif, onCerrar]);


  if (!abierto) return null;

  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-sm overflow-hidden animate-scaleUp text-center relative">
        <button
          onClick={onCerrar}
          className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center bg-slate-100 hover:bg-slate-200 rounded-xl text-slate-500 hover:text-slate-800 transition-colors text-sm font-bold"
        >
          ✕
        </button>

        <div className="p-8 space-y-6">
          <div>
            <h3 className="text-lg font-black text-slate-900 uppercase tracking-tight">📱 Conectar Lector Móvil</h3>
            <p className="text-[10px] text-slate-500 font-bold uppercase mt-1">Escanea este QR desde la app en tu teléfono</p>
          </div>

          <div className="flex justify-center bg-slate-50 p-4 rounded-2xl border border-slate-100">
            {conectado ? (
              <div className="w-[200px] h-[200px] flex flex-col items-center justify-center text-emerald-500">
                <span className="text-6xl mb-2">✓</span>
                <span className="text-xs font-black uppercase tracking-widest">¡Teléfono Conectado!</span>
              </div>
            ) : roomId ? (
              <QRCodeSVG
                value={JSON.stringify({ type: 'emparejamiento_griskmon', roomId })}
                size={200}
                level="M"
                includeMargin={true}
                className="rounded-xl shadow-sm"
              />
            ) : (
              <div className="w-[200px] h-[200px] flex items-center justify-center text-slate-400 text-xs font-bold animate-pulse">
                Generando sesión...
              </div>
            )}
          </div>

          {!conectado && (
            <div className="text-[9px] text-slate-400 font-bold px-4">
              Abre el menú lateral en tu móvil, selecciona <strong>"Modo Lector Remoto"</strong> y apunta la cámara a este código.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
