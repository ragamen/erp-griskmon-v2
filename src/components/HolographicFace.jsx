import { useEffect, useRef, useState } from 'react';

/**
 * Rostro holográfico humano estilo cine (gris claro azulado luminoso) con:
 * - Lip-sync fluido en tiempo real guiado por `botNivel`
 * - Parpadeo natural automático
 * - Rasgos diferenciados para hombre / mujer
 * - Pulso reactivo al micrófono y anillo giratorio durante consulta de herramientas
 */
export default function HolographicFace({
  genero = 'hombre',
  botNivel = 0,
  micNivel = 0,
  micDetectandoVoz = false,
  estado = 'ESPERA',
  liveConectado = false,
  esModoDueno = false,
  faseTool = '',
  onClick,
}) {
  const [mouthOpen, setMouthOpen] = useState(0);
  const [blink, setBlink] = useState(false);

  const botNivelRef = useRef(botNivel);
  const smoothRef = useRef(0);

  botNivelRef.current = botNivel;

  // Loop 60fps para suavizar apertura bucal sin re-render pesado cuando está en silencio
  useEffect(() => {
    let rafId = 0;
    let phase = 0;

    const tick = (t) => {
      const targetRaw = botNivelRef.current;
      const hablando = targetRaw > 3;
      const target = hablando ? Math.min(1, 0.16 + (targetRaw / 100) * 0.95) : 0;

      // Oscilación silábica sutil mientras habla
      phase = (t * 0.022) % (Math.PI * 2);
      const modulacion = hablando ? 0.78 + 0.22 * Math.sin(phase) : 1;
      const objetivo = target * modulacion;

      smoothRef.current += (objetivo - smoothRef.current) * (objetivo > smoothRef.current ? 0.42 : 0.24);
      const val = smoothRef.current < 0.01 ? 0 : Number(smoothRef.current.toFixed(3));
      setMouthOpen(prev => (prev === val ? prev : val));

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // Parpadeo natural cada 3.2 - 5.8 segundos
  useEffect(() => {
    let timer = 0;
    let closeTimer = 0;
    const programar = () => {
      const espera = 3200 + Math.random() * 2600;
      timer = setTimeout(() => {
        setBlink(true);
        closeTimer = setTimeout(() => {
          setBlink(false);
          programar();
        }, 140);
      }, espera);
    };
    programar();
    return () => {
      clearTimeout(timer);
      clearTimeout(closeTimer);
    };
  }, []);

  const esMujer = genero === 'mujer';
  const nivelActivo = Math.max(micNivel, botNivel);
  const haloScale = estado === 'ATENDIENDO' ? 1 + (nivelActivo / 100) * 0.14 : 1;

  // Geometría dinámica de labios y mandíbula
  const openPx = mouthOpen * 16;
  const jawDrop = mouthOpen * 4.5;
  const lipWidth = esMujer ? 26 : 29;
  const mouthY = 176 + jawDrop * 0.45;
  const upperLipPath = `M ${130 - lipWidth} ${mouthY} Q ${130 - lipWidth * 0.35} ${mouthY - 4 - openPx * 0.15} 130 ${mouthY - 2 - openPx * 0.12} Q ${130 + lipWidth * 0.35} ${mouthY - 4 - openPx * 0.15} ${130 + lipWidth} ${mouthY}`;
  const lowerLipPath = `M ${130 - lipWidth} ${mouthY} Q 130 ${mouthY + 6 + openPx * 1.1} ${130 + lipWidth} ${mouthY}`;
  const innerMouthPath = `M ${130 - lipWidth + 4} ${mouthY} Q 130 ${mouthY - 1 - openPx * 0.15} ${130 + lipWidth - 4} ${mouthY} Q 130 ${mouthY + 3 + openPx * 0.95} ${130 - lipWidth + 4} ${mouthY} Z`;

  const eyeScaleY = blink ? 0.08 : 1;
  const clickable = estado === 'ESPERA' || estado === 'EN_ESTANTE' || !liveConectado;

  const estadoTexto = estado === 'ESPERA'
    ? 'Tocar o acercarse'
    : estado === 'EMPLEADO'
    ? 'Reconociendo...'
    : estado === 'EN_ESTANTE'
    ? 'En pausa · Toca para hablar'
    : !liveConectado
    ? 'Reconectar'
    : faseTool
    ? faseTool
    : botNivel > 4
    ? 'Hablando'
    : micDetectandoVoz
    ? 'Escuchando'
    : esModoDueno
    ? 'Modo Comando'
    : 'En línea';

  return (
    <div className="relative flex flex-col items-center justify-center">
      {/* Anillo HUD exterior reactivo */}
      <div
        className={`pointer-events-none absolute w-64 h-64 sm:w-80 sm:h-80 rounded-full border transition-all duration-200 ${
          faseTool
            ? 'border-2 border-sky-200/20 border-t-sky-300/80 animate-spin'
            : esModoDueno
            ? 'border-amber-300/40 shadow-[0_0_60px_rgba(251,191,36,0.16)]'
            : botNivel > 4
            ? 'border-sky-300/55 shadow-[0_0_70px_rgba(125,211,252,0.22)]'
            : micDetectandoVoz
            ? 'border-emerald-300/50 shadow-[0_0_55px_rgba(110,231,183,0.18)]'
            : 'border-slate-300/15 shadow-[0_0_50px_rgba(148,163,184,0.12)]'
        }`}
        style={{ transform: faseTool ? undefined : `scale(${haloScale})` }}
      />

      {/* Anillo interno punteado */}
      <div className="pointer-events-none absolute w-56 h-56 sm:w-68 sm:h-68 rounded-full border border-dashed border-sky-200/15" />

      <button
        type="button"
        onClick={() => clickable && onClick?.()}
        className={`relative w-56 h-64 sm:w-64 sm:h-72 flex items-center justify-center focus:outline-none transition-transform duration-150 ${
          clickable ? 'cursor-pointer hover:scale-[1.03]' : 'cursor-default'
        }`}
      >
        <svg viewBox="0 0 260 280" className="w-full h-full drop-shadow-[0_0_24px_rgba(147,197,253,0.38)]">
          <defs>
            {/* Degradado holográfico gris claro tirando a azul */}
            <linearGradient id="holoSkinGrad" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#F1F5F9" stopOpacity="0.92" />
              <stop offset="48%" stopColor="#CBD5E1" stopOpacity="0.78" />
              <stop offset="100%" stopColor="#93C5FD" stopOpacity="0.58" />
            </linearGradient>

            <linearGradient id="holoLineGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#E2E8F0" stopOpacity="0.95" />
              <stop offset="55%" stopColor="#93C5FD" stopOpacity="0.85" />
              <stop offset="100%" stopColor="#7DD3FC" stopOpacity="0.7" />
            </linearGradient>

            <radialGradient id="holoAura" cx="50%" cy="44%" r="52%">
              <stop offset="0%" stopColor="#93C5FD" stopOpacity="0.32" />
              <stop offset="65%" stopColor="#64748B" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#0F172A" stopOpacity="0" />
            </radialGradient>

            <pattern id="holoScanlines" width="4" height="4" patternUnits="userSpaceOnUse">
              <line x1="0" y1="0" x2="4" y2="0" stroke="#E0F2FE" strokeWidth="0.6" strokeOpacity="0.13" />
            </pattern>
          </defs>

          {/* Aura de fondo */}
          <ellipse cx="130" cy="134" rx="108" ry="118" fill="url(#holoAura)" />

          {/* Retícula dorada superior solo cuando el dueño/personal está autorizado */}
          {esModoDueno && (
            <g opacity="0.8">
              <path d="M 88 28 Q 130 14 172 28" fill="none" stroke="#FBBF24" strokeWidth="1.6" strokeDasharray="4 4" />
              <circle cx="130" cy="16" r="3" fill="#FBBF24" />
            </g>
          )}

          {/* Cuello y clavícula holográfica */}
          <g opacity="0.68">
            <path
              d={esMujer
                ? 'M 106 208 L 100 248 Q 130 258 160 248 L 154 208'
                : 'M 100 206 L 92 248 Q 130 260 168 248 L 160 206'}
              fill="url(#holoSkinGrad)"
              fillOpacity="0.16"
              stroke="url(#holoLineGrad)"
              strokeWidth="1.1"
            />
            <path d="M 62 256 Q 130 238 198 256" fill="none" stroke="#93C5FD" strokeWidth="1" strokeOpacity="0.45" />
          </g>

          {/* Cabeza y mandíbula (con sutil descenso al hablar) */}
          <g transform={`translate(0, ${jawDrop.toFixed(2)})`}>
            {/* Silueta craneal/facial humana */}
            <path
              d={esMujer
                ? 'M 130 34 C 176 34 198 72 196 120 C 194 162 174 206 130 220 C 86 206 66 162 64 120 C 62 72 84 34 130 34 Z'
                : 'M 130 32 C 180 32 202 70 199 118 C 197 156 184 194 156 212 Q 130 225 104 212 C 76 194 63 156 61 118 C 58 70 80 32 130 32 Z'}
              fill="url(#holoSkinGrad)"
              fillOpacity="0.17"
              stroke="url(#holoLineGrad)"
              strokeWidth="1.7"
            />

            {/* Textura de scanlines sobre rostro */}
            <path
              d={esMujer
                ? 'M 130 34 C 176 34 198 72 196 120 C 194 162 174 206 130 220 C 86 206 66 162 64 120 C 62 72 84 34 130 34 Z'
                : 'M 130 32 C 180 32 202 70 199 118 C 197 156 184 194 156 212 Q 130 225 104 212 C 76 194 63 156 61 118 C 58 70 80 32 130 32 Z'}
              fill="url(#holoScanlines)"
            />

            {/* Malla geométrica sutil de película (frente, pómulos y mentón) */}
            <g fill="none" stroke="#BAE6FD" strokeWidth="0.65" strokeOpacity="0.34">
              <path d="M 80 86 Q 130 74 180 86" />
              <path d="M 68 122 L 94 138 L 130 144 L 166 138 L 192 122" />
              <path d="M 84 162 L 106 196 L 130 214 L 154 196 L 176 162" />
              <line x1="130" y1="36" x2="130" y2="86" />
              <circle cx="94" cy="138" r="1.4" fill="#E0F2FE" />
              <circle cx="166" cy="138" r="1.4" fill="#E0F2FE" />
            </g>

            {/* Cejas */}
            <path
              d={esMujer ? 'M 80 98 Q 97 90 114 96' : 'M 78 96 Q 97 91 116 97'}
              fill="none"
              stroke="#E2E8F0"
              strokeWidth={esMujer ? '2.1' : '2.8'}
              strokeLinecap="round"
              strokeOpacity="0.88"
            />
            <path
              d={esMujer ? 'M 146 96 Q 163 90 180 98' : 'M 144 97 Q 163 91 182 96'}
              fill="none"
              stroke="#E2E8F0"
              strokeWidth={esMujer ? '2.1' : '2.8'}
              strokeLinecap="round"
              strokeOpacity="0.88"
            />

            {/* Ojos con parpadeo */}
            <g transform={`translate(97, 112) scale(1, ${eyeScaleY})`}>
              <path d="M -15 0 Q 0 -9 15 0 Q 0 8 -15 0 Z" fill="#0F172A" fillOpacity="0.55" stroke="#BAE6FD" strokeWidth="1.3" />
              <circle cx="0" cy="0" r="4.6" fill="#7DD3FC" fillOpacity="0.9" />
              <circle cx="0" cy="0" r="2.1" fill="#F8FAFC" />
              <circle cx="1.8" cy="-1.6" r="0.9" fill="#FFFFFF" />
            </g>
            <g transform={`translate(163, 112) scale(1, ${eyeScaleY})`}>
              <path d="M -15 0 Q 0 -9 15 0 Q 0 8 -15 0 Z" fill="#0F172A" fillOpacity="0.55" stroke="#BAE6FD" strokeWidth="1.3" />
              <circle cx="0" cy="0" r="4.6" fill="#7DD3FC" fillOpacity="0.9" />
              <circle cx="0" cy="0" r="2.1" fill="#F8FAFC" />
              <circle cx="1.8" cy="-1.6" r="0.9" fill="#FFFFFF" />
            </g>

            {/* Puente nasal y fosas estilizadas */}
            <path
              d="M 130 104 L 127 142 Q 130 148 138 143"
              fill="none"
              stroke="#CBD5E1"
              strokeWidth="1.3"
              strokeLinecap="round"
              strokeOpacity="0.72"
            />
            <path d="M 120 144 Q 130 150 140 144" fill="none" stroke="#93C5FD" strokeWidth="1" strokeOpacity="0.5" />

            {/* Boca y movimiento de labios en tiempo real */}
            <g>
              {mouthOpen > 0.02 && (
                <path
                  d={innerMouthPath}
                  fill="#0B1324"
                  fillOpacity="0.88"
                  stroke="#7DD3FC"
                  strokeWidth="0.8"
                  strokeOpacity={0.35 + mouthOpen * 0.55}
                />
              )}
              <path
                d={upperLipPath}
                fill="none"
                stroke="#F1F5F9"
                strokeWidth={esMujer ? '2.4' : '2.2'}
                strokeLinecap="round"
              />
              <path
                d={lowerLipPath}
                fill="none"
                stroke="#BAE6FD"
                strokeWidth={esMujer ? '2.5' : '2.2'}
                strokeLinecap="round"
              />
            </g>
          </g>
        </svg>
      </button>

      {/* Etiqueta de estado debajo del rostro */}
      <span className="mt-1 px-3.5 py-1 rounded-full bg-slate-900/75 border border-sky-200/15 text-[10px] font-black uppercase tracking-[0.22em] text-sky-100/90 backdrop-blur-md">
        {estadoTexto}
      </span>
    </div>
  );
}
