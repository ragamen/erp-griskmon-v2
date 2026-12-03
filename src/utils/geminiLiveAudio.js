/**
 * Utilidad de audio bidireccional para Gemini Live API:
 * - Captura micrófono -> GainNode + Noise Gate RMS -> PCM 16kHz 16-bit LE mono -> base64 chunks
 * - Reproduce PCM 24kHz 16-bit LE mono -> Web Audio API con soporte de interrupción inmediata (barge-in) y nivel reactivo del bot
 */

function floatTo16BitPCM(float32Array) {
  const buffer = new ArrayBuffer(float32Array.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32Array.length; i++) {
    let s = float32Array[i];
    if (s > 0.9) {
      s = 0.9 + 0.1 * Math.tanh((s - 0.9) * 5);
    } else if (s < -0.9) {
      s = -0.9 - 0.1 * Math.tanh((-s - 0.9) * 5);
    }
    s = Math.max(-1, Math.min(1, s));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buffer);
}

function downsampleBuffer(buffer, inputSampleRate, outputSampleRate = 16000) {
  if (inputSampleRate === outputSampleRate) return buffer;
  const ratio = inputSampleRate / outputSampleRate;
  const newLength = Math.round(buffer.length / ratio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function uint8ToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToInt16(base64) {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  return new Int16Array(bytes.buffer);
}

export class GeminiLiveAudioClient {
  constructor({ onAudioChunk, onLevel = null, onBotLevel = null, gain = 1.8, noiseGateThreshold = 0.014 }) {
    this.onAudioChunk = onAudioChunk;
    this.onLevel = onLevel;
    this.onBotLevel = onBotLevel;
    this.gainValue = Math.max(0.5, Math.min(3.5, Number(gain) || 1.8));
    this.noiseGateThreshold = Math.max(0.002, Math.min(0.06, Number(noiseGateThreshold) || 0.014));
    this.micStream = null;
    this.inputCtx = null;
    this.gainNode = null;
    this.silentGain = null;
    this.processor = null;
    this.outputCtx = null;
    this.nextPlayTime = 0;
    this.activeSources = new Set();
    this.muted = false;
    this.lastSpeechAt = 0;
    this.lastLevelEmitAt = 0;
    this.hangoverMs = 260;
  }

  setGain(val) {
    const clamped = Math.max(0.5, Math.min(3.5, Number(val) || 1.8));
    this.gainValue = clamped;
    if (this.gainNode) {
      this.gainNode.gain.value = clamped;
    }
  }

  setNoiseGate(val) {
    this.noiseGateThreshold = Math.max(0.002, Math.min(0.06, Number(val) || 0.014));
  }

  isBotSpeaking() {
    return this.activeSources.size > 0;
  }

  async startMic() {
    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.inputCtx = new AudioCtx();
    if (this.inputCtx.state === 'suspended') {
      await this.inputCtx.resume().catch(() => {});
    }
    const source = this.inputCtx.createMediaStreamSource(this.micStream);
    this.gainNode = this.inputCtx.createGain();
    this.gainNode.gain.value = this.gainValue;

    this.processor = this.inputCtx.createScriptProcessor(2048, 1, 1);
    this.silentGain = this.inputCtx.createGain();
    this.silentGain.gain.value = 0;

    this.processor.onaudioprocess = (e) => {
      const now = performance.now();
      if (this.muted) {
        if (now - this.lastLevelEmitAt >= 90) {
          this.lastLevelEmitAt = now;
          this.onLevel?.(0, false);
        }
        return;
      }

      const input = e.inputBuffer.getChannelData(0);
      const down = downsampleBuffer(input, this.inputCtx.sampleRate, 16000);

      let sumSq = 0;
      for (let i = 0; i < down.length; i++) {
        sumSq += down[i] * down[i];
      }
      const rms = down.length > 0 ? Math.sqrt(sumSq / down.length) : 0;

      const botSpeaking = this.activeSources.size > 0;
      const effectiveThreshold = botSpeaking
        ? Math.max(this.noiseGateThreshold * 1.25, 0.020)
        : this.noiseGateThreshold;

      if (rms >= effectiveThreshold) {
        this.lastSpeechAt = now;
      }

      const isSpeaking = (now - this.lastSpeechAt) <= this.hangoverMs;

      if (now - this.lastLevelEmitAt >= 90) {
        this.lastLevelEmitAt = now;
        this.onLevel?.(Math.min(100, Math.round(rms * 420)), isSpeaking);
      }

      const pcmBytes = isSpeaking
        ? floatTo16BitPCM(down)
        : new Uint8Array(down.length * 2);
      const base64 = uint8ToBase64(pcmBytes);
      this.onAudioChunk?.(base64);
    };

    source.connect(this.gainNode);
    this.gainNode.connect(this.processor);
    this.processor.connect(this.silentGain);
    this.silentGain.connect(this.inputCtx.destination);
  }

  playPcm24kBase64(base64) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!this.outputCtx) {
      this.outputCtx = new AudioCtx({ sampleRate: 24000 });
    }
    if (this.outputCtx.state === 'suspended') {
      this.outputCtx.resume().catch(() => {});
    }

    const int16 = base64ToInt16(base64);
    if (int16.length === 0) return;

    const audioBuffer = this.outputCtx.createBuffer(1, int16.length, 24000);
    const channel = audioBuffer.getChannelData(0);
    let sumSq = 0;
    for (let i = 0; i < int16.length; i++) {
      const norm = int16[i] / 32768;
      channel[i] = norm;
      sumSq += norm * norm;
    }
    const rms = Math.sqrt(sumSq / int16.length);
    this.onBotLevel?.(Math.min(100, Math.round(rms * 350)));

    const src = this.outputCtx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(this.outputCtx.destination);

    const now = this.outputCtx.currentTime;
    const startAt = Math.max(now + 0.02, this.nextPlayTime);
    src.start(startAt);
    this.nextPlayTime = startAt + audioBuffer.duration;

    this.activeSources.add(src);
    src.onended = () => {
      this.activeSources.delete(src);
      if (this.activeSources.size === 0) {
        this.onBotLevel?.(0);
      }
    };
  }

  // Interrupción instantánea (barge-in) cuando el cliente habla encima
  stopPlayback() {
    for (const src of this.activeSources) {
      try { src.stop(); } catch { /* ignore */ }
    }
    this.activeSources.clear();
    if (this.outputCtx) {
      this.nextPlayTime = this.outputCtx.currentTime;
    }
    this.onBotLevel?.(0);
  }

  stopAll() {
    this.stopPlayback();
    try { this.gainNode?.disconnect(); } catch { /* ignore */ }
    try { this.processor?.disconnect(); } catch { /* ignore */ }
    try { this.silentGain?.disconnect(); } catch { /* ignore */ }
    try { this.inputCtx?.close(); } catch { /* ignore */ }
    try { this.outputCtx?.close(); } catch { /* ignore */ }
    if (this.micStream) {
      this.micStream.getTracks().forEach(t => t.stop());
    }
    this.gainNode = null;
    this.silentGain = null;
    this.processor = null;
    this.inputCtx = null;
    this.outputCtx = null;
    this.micStream = null;
    this.onLevel?.(0, false);
    this.onBotLevel?.(0);
  }
}
