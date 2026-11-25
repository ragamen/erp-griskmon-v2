import React, { useState, useEffect } from 'react';
import EscanerBarcode from '../components/EscanerBarcode';
import { socket } from '../socket';

export default function LectorRemoto() {
  const [estado, setEstado] = useState('inicio'); // inicio | escaneando_qr | conectado
  const [roomId, setRoomId] = useState(null);
  const [procesandoFactura, setProcesandoFactura] = useState(false);
  
  // Limpieza al desmontar
  useEffect(() => {
    return () => {
      if (roomId) {
        socket.emit('cerrar_sala_escaneo', { roomId });
      }
      socket.off('procesar_factura_exito');
      socket.off('procesar_factura_error');
    };
  }, [roomId]);

  useEffect(() => {
    socket.on('procesar_factura_exito', () => {
      setProcesandoFactura(false);
      // Feedback opcional
      if (navigator.vibrate) navigator.vibrate([100, 50, 100]);
    });
    socket.on('procesar_factura_error', (data) => {
      setProcesandoFactura(false);
      alert('Error de IA: ' + data.error);
    });
    
    const onSalaCerrada = () => {
      setRoomId(null);
      setEstado('inicio');
      alert('La sala de escaneo ha sido cerrada por la PC o el servidor se reinició. Por favor, vuelve a escanear el código QR.');
    };
    
    socket.on('sala_cerrada', onSalaCerrada);
    
    return () => {
      socket.off('sala_cerrada', onSalaCerrada);
    };
  }, []);

  // Manejador cuando se escanea el código QR de emparejamiento
  const handleQRDetectado = (texto) => {
    try {
      const data = JSON.parse(texto);
      if (data.type === 'emparejamiento_griskmon' && data.roomId) {
        socket.emit('unirse_sala_escaneo', { roomId: data.roomId }, (res) => {
          if (res.error) {
            alert(res.error);
            setEstado('inicio');
          } else {
            setRoomId(data.roomId);
            setEstado('conectado');
          }
        });
      } else {
        alert('Código QR no válido para emparejamiento.');
        setEstado('inicio');
      }
    } catch {
      alert('Código QR no válido.');
      setEstado('inicio');
    }
  };

  // Manejador cuando se escanea un producto en modo conectado
  const handleProductoEscaneado = (sku) => {
    if (roomId && sku) {
      // Ignorar si por accidente se vuelve a escanear el QR de emparejamiento de la pantalla
      if (sku.includes('"type":"emparejamiento_griskmon"')) {
        return;
      }
      
      // Emitir el SKU por WebSocket a la sala
      socket.emit('nuevo_sku_recibido', { roomId, sku });
      
      // Feedback visual/sonoro rápido
      if (navigator.vibrate) navigator.vibrate(100);
      
      // Opcional: Sonido beep corto
      try {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        const ctx = new AudioContext();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = 'sine';
        osc.frequency.value = 800; // hz
        gain.gain.setValueAtTime(0.1, ctx.currentTime);
        osc.start(ctx.currentTime);
        osc.stop(ctx.currentTime + 0.1);
      } catch (e) {
        // Ignorar si falla el audio
      }
    }
  };

  const handleCapturarFactura = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setProcesandoFactura(true);
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        // Comprimir imagen usando Canvas para evitar limites de payload
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const MAX_WIDTH = 1024;
        const scaleSize = MAX_WIDTH / img.width;
        canvas.width = MAX_WIDTH;
        canvas.height = img.height * scaleSize;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        
        const base64Image = canvas.toDataURL('image/jpeg', 0.8);
        socket.emit('procesar_factura_ocr', { roomId, base64Image });
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  };

  if (estado === 'inicio') {
    return (
      <div className="flex flex-col items-center justify-center min-h-[70vh] space-y-6 text-center px-4 animate-fadeIn">
        <div className="w-24 h-24 bg-sky-100 rounded-3xl flex items-center justify-center text-4xl mb-2">
          📱
        </div>
        <div>
          <h2 className="text-xl font-black text-slate-900 uppercase tracking-tight">Modo Lector Remoto</h2>
          <p className="text-xs text-slate-500 font-bold max-w-xs mx-auto mt-2">
            Convierte este dispositivo en un escáner de código de barras inalámbrico.
          </p>
        </div>
        
        <button
          onClick={() => setEstado('escaneando_qr')}
          className="px-8 py-4 bg-sky-600 hover:bg-sky-700 text-white font-black text-sm uppercase tracking-widest rounded-2xl shadow-xl transition-all"
        >
          📷 Escanear QR de PC
        </button>
      </div>
    );
  }

  if (estado === 'escaneando_qr') {
    return (
      <EscanerBarcode
        abierto={true}
        onCerrar={() => setEstado('inicio')}
        onCodigoDetectado={handleQRDetectado}
      />
    );
  }

  // Estado: conectado
  return (
    <div className="flex flex-col h-full bg-slate-900">
      <div className="bg-emerald-600 text-white p-4 text-center shadow-md z-10 shrink-0 relative">
        <div className="flex justify-between items-center mb-2">
          <h3 className="font-black uppercase tracking-widest text-sm">Escáner Vinculado</h3>
          <button 
            onClick={() => {
              socket.emit('cerrar_sala_escaneo', { roomId });
              setRoomId(null);
              setEstado('inicio');
            }}
            className="w-8 h-8 flex items-center justify-center bg-white/20 hover:bg-white/30 rounded-xl transition-colors"
          >
            ✕
          </button>
        </div>
        <p className="text-[10px] font-bold opacity-80 mt-1">Sala: {roomId}</p>
        
        <div className="mt-4 flex gap-2 justify-center">
          <label className={`px-4 py-3 ${procesandoFactura ? 'bg-emerald-800' : 'bg-emerald-500 hover:bg-emerald-400'} border border-emerald-400 rounded-xl cursor-pointer text-xs font-black uppercase tracking-widest transition-all flex items-center justify-center`}>
            {procesandoFactura ? '⏳ Enviando a IA...' : '📸 Foto de Factura'}
            <input type="file" accept="image/*" capture="environment" className="hidden" onChange={handleCapturarFactura} disabled={procesandoFactura} />
          </label>
        </div>
      </div>
      
      <div className="flex-1 relative overflow-hidden flex flex-col justify-center">
        <div className="h-[300px]">
          <EscanerBarcode
            abierto={true}
            onCerrar={() => {
              setEstado('inicio');
              setRoomId(null);
            }}
            onCodigoDetectado={handleProductoEscaneado}
            modoContinuo={true}
            modoInline={true}
          />
        </div>
        
        {/* Overlay informativo para modo continuo */}
        <div className="absolute inset-x-0 top-4 flex justify-center pointer-events-none z-[60]">
          <div className="bg-black/50 backdrop-blur text-white px-4 py-2 rounded-full text-[10px] font-bold uppercase tracking-widest animate-pulse">
            Escaneando productos continuamente...
          </div>
        </div>
      </div>
    </div>
  );
}
