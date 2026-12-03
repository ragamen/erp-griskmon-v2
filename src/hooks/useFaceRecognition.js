import { useState, useEffect, useRef, useCallback } from 'react';
import * as faceapi from '@vladmandic/face-api';

const UMBRAL_MATCH = 0.52;

function toFloat32(arr) {
  if (!Array.isArray(arr) || arr.length !== 128) return null;
  return new Float32Array(arr.map(Number));
}

/**
 * Hook de detección y reconocimiento facial 100% local en el navegador.
 * Usa ssdMobilenetv1 (robusto con poca luz, contraluz y lentes) + fallback tinyFaceDetector.
 */
export function useFaceRecognition({
  videoRef,
  camaraActiva,
  minFacePct = 12,
  sesionActiva = false,
  empleados = [],
  clientes = [],
}) {
  const [modelosListos, setModelosListos] = useState(false);
  const [errorModelos, setErrorModelos] = useState('');
  const [rostroActual, setRostroActual] = useState(null);
  const [rostroEnModal, setRostroEnModal] = useState(false);
  const [cantidadRostros, setCantidadRostros] = useState(0);

  const empleadosRef = useRef([]);
  const clientesRef = useRef([]);
  const minPctRef = useRef(minFacePct);
  const sesionActivaRef = useRef(sesionActiva);
  const procesandoRef = useRef(false);

  empleadosRef.current = empleados
    .map(e => ({ ...e, _vec: toFloat32(e.descriptor_facial) }))
    .filter(e => e._vec);
  clientesRef.current = clientes
    .map(c => ({ ...c, _vec: toFloat32(c.descriptor_facial) }))
    .filter(c => c._vec);
  minPctRef.current = minFacePct;
  sesionActivaRef.current = sesionActiva;

  useEffect(() => {
    let cancelado = false;
    const cargar = async () => {
      try {
        await Promise.all([
          faceapi.nets.ssdMobilenetv1.loadFromUri('/models'),
          faceapi.nets.tinyFaceDetector.loadFromUri('/models'),
          faceapi.nets.faceLandmark68TinyNet.loadFromUri('/models'),
          faceapi.nets.faceRecognitionNet.loadFromUri('/models'),
        ]);
        if (!cancelado) setModelosListos(true);
      } catch (err) {
        if (!cancelado) setErrorModelos(`No se pudieron cargar modelos faciales: ${err.message}`);
      }
    };
    cargar();
    return () => {
      cancelado = true;
    };
  }, []);

  const clasificarDescriptor = useCallback((descriptor) => {
    let mejorEmp = null;
    let distEmp = UMBRAL_MATCH;
    for (const emp of empleadosRef.current) {
      const d = faceapi.euclideanDistance(descriptor, emp._vec);
      if (d < distEmp) {
        distEmp = d;
        mejorEmp = emp;
      }
    }
    if (mejorEmp) {
      return { tipo: 'empleado', persona: mejorEmp, distancia: distEmp };
    }

    let mejorCli = null;
    let distCli = UMBRAL_MATCH;
    for (const cli of clientesRef.current) {
      const d = faceapi.euclideanDistance(descriptor, cli._vec);
      if (d < distCli) {
        distCli = d;
        mejorCli = cli;
      }
    }
    if (mejorCli) {
      return { tipo: 'cliente', persona: mejorCli, distancia: distCli };
    }

    return { tipo: 'nuevo', persona: null, distancia: null };
  }, []);

  useEffect(() => {
    if (!camaraActiva || !modelosListos) {
      setRostroActual(null);
      setRostroEnModal(false);
      setCantidadRostros(0);
      return;
    }

    const opts = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.35 });

    const timer = setInterval(async () => {
      const video = videoRef.current;
      if (procesandoRef.current || !video || video.readyState < 2 || !video.videoWidth) return;

      procesandoRef.current = true;
      try {
        const detecciones = await faceapi
          .detectAllFaces(video, opts)
          .withFaceLandmarks(true)
          .withFaceDescriptors();

        setRostroEnModal(detecciones.length > 0);

        const umbralAnchoPct = sesionActivaRef.current
          ? Math.max(5, Math.round(minPctRef.current * 0.55))
          : minPctRef.current;

        const cercanos = detecciones.filter(d => {
          const pct = (d.detection.box.width / video.videoWidth) * 100;
          return pct >= umbralAnchoPct;
        });

        setCantidadRostros(cercanos.length);

        if (cercanos.length === 0) {
          setRostroActual(null);
          return;
        }

        cercanos.sort((a, b) => b.detection.box.width - a.detection.box.width);
        const principal = cercanos[0];
        const pctAncho = Math.round((principal.detection.box.width / video.videoWidth) * 100);
        const match = clasificarDescriptor(principal.descriptor);

        setRostroActual({
          ...match,
          descriptor: Array.from(principal.descriptor),
          pctAncho,
          timestamp: Date.now(),
        });
      } catch {
        // Ignorar frames transitorios
      } finally {
        procesandoRef.current = false;
      }
    }, 500);

    return () => clearInterval(timer);
  }, [camaraActiva, modelosListos, videoRef, clasificarDescriptor]);

  const capturarDescriptor = useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) {
      throw new Error('La cámara debe estar activa para capturar el rostro.');
    }
    if (!modelosListos) {
      throw new Error('Los modelos faciales aún están cargando.');
    }

    const ssdOpts = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.3 });
    const tinyOpts = new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.25 });

    for (let intento = 0; intento < 4; intento++) {
      let det = await faceapi
        .detectSingleFace(video, ssdOpts)
        .withFaceLandmarks(true)
        .withFaceDescriptor();

      if (!det) {
        det = await faceapi
          .detectSingleFace(video, tinyOpts)
          .withFaceLandmarks(true)
          .withFaceDescriptor();
      }

      if (det) {
        return Array.from(det.descriptor);
      }
      await new Promise(r => setTimeout(r, 150));
    }

    throw new Error('No se detectó un rostro claro. Mira de frente evitando contraluz e inténtalo de nuevo.');
  }, [videoRef, modelosListos]);

  return {
    modelosListos,
    errorModelos,
    rostroActual,
    rostroEnModal,
    cantidadRostros,
    capturarDescriptor,
  };
}
