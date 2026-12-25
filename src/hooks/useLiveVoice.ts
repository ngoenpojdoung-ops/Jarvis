import { useCallback, useEffect, useRef, useState } from 'react';
import type { AudioRefs, LiveVoiceName, LiveVoiceStatus } from '../types/lumen';

interface UseLiveVoiceOptions {
  audioRef: React.RefObject<AudioRefs>;
  screenSharingRef: React.RefObject<boolean>;
  screenVideoRef: React.RefObject<HTMLVideoElement | null>;
  onStatusChange?: (status: LiveVoiceStatus) => void;
  onUserTranscript?: (text: string) => void;
  onAssistantTranscript?: (text: string) => void;
  onLog: (text: string, kind?: 'u' | 'a' | 's' | 't' | 'e') => void;
  onSpeakingChange?: (speaking: boolean) => void;
}

function floatToPcm16Base64(input: Float32Array): string {
  const bytes = new Uint8Array(input.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(b64: string): Float32Array<ArrayBuffer> {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(len / 2);
  const out = new Float32Array(new ArrayBuffer(sampleCount * 4));
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

export function useLiveVoice({
  audioRef,
  screenSharingRef,
  screenVideoRef,
  onStatusChange,
  onUserTranscript,
  onAssistantTranscript,
  onLog,
  onSpeakingChange,
}: UseLiveVoiceOptions) {
  const [status, setStatus] = useState<LiveVoiceStatus>('disconnected');
  const [voice, setVoice] = useState<LiveVoiceName>('Charon');
  const [liveUserLine, setLiveUserLine] = useState('');
  const [liveAiLine, setLiveAiLine] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const scheduledSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef<number>(0);
  const frameIntervalRef = useRef<number | null>(null);
  const userBufRef = useRef('');
  const aiBufRef = useRef('');

  const updateStatus = useCallback(
    (next: LiveVoiceStatus) => {
      setStatus(next);
      onStatusChange?.(next);
    },
    [onStatusChange]
  );

  const flushPlayback = useCallback(() => {
    scheduledSourcesRef.current.forEach((src) => {
      try {
        src.stop();
      } catch {
        // ignore already stopped
      }
    });
    scheduledSourcesRef.current.clear();
    if (outputCtxRef.current) {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
    onSpeakingChange?.(false);
  }, [onSpeakingChange]);

  const flushTranscripts = useCallback(() => {
    const uText = userBufRef.current.trim();
    if (uText) {
      onUserTranscript?.(uText);
      userBufRef.current = '';
      setLiveUserLine('');
    }
    const aText = aiBufRef.current.trim();
    if (aText) {
      onAssistantTranscript?.(aText);
      aiBufRef.current = '';
      setLiveAiLine('');
    }
  }, [onAssistantTranscript, onUserTranscript]);

  const disconnect = useCallback(
    (silent = false) => {
      if (frameIntervalRef.current !== null) {
        window.clearInterval(frameIntervalRef.current);
        frameIntervalRef.current = null;
      }

      flushPlayback();
      flushTranscripts();

      if (processorRef.current) {
        processorRef.current.onaudioprocess = null;
        try {
          processorRef.current.disconnect();
        } catch {
          // ignore
        }
        processorRef.current = null;
      }

      if (sourceNodeRef.current) {
        try {
          sourceNodeRef.current.disconnect();
        } catch {
          // ignore
        }
        sourceNodeRef.current = null;
      }

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }

      if (wsRef.current) {
        const socket = wsRef.current;
        wsRef.current = null;
        try {
          socket.close();
        } catch {
          // ignore
        }
      }

      if (inputCtxRef.current) {
        void inputCtxRef.current.close().catch(() => {});
        inputCtxRef.current = null;
      }

      if (outputCtxRef.current) {
        void outputCtxRef.current.close().catch(() => {});
        outputCtxRef.current = null;
      }

      audioRef.current.level = 0;
      audioRef.current.bins.fill(0);
      updateStatus('disconnected');
      if (!silent) {
        onLog('Live voice dialogue ended.', 's');
      }
    },
    [audioRef, flushPlayback, flushTranscripts, onLog, updateStatus]
  );

  const schedulePcmChunk = useCallback(
    (b64: string) => {
      const ctx = outputCtxRef.current;
      if (!ctx) return;

      const floatData = base64Pcm16ToFloat32(b64);
      if (floatData.length === 0) return;

      // Drive visual pulse on ReactorCore / HoloViewport
      let sq = 0;
      const step = Math.max(1, Math.floor(floatData.length / 64));
      for (let i = 0; i < floatData.length; i += step) {
        sq += floatData[i] * floatData[i];
      }
      const rms = Math.sqrt(sq / Math.max(1, Math.ceil(floatData.length / step)));
      const level = Math.min(1, rms * 3.8);
      audioRef.current.level = Math.max(audioRef.current.level * 0.65, level);
      for (let b = 0; b < 64; b++) {
        const sample = Math.abs(floatData[(b * step) % floatData.length] || 0);
        audioRef.current.bins[b] = Math.min(1, sample * 2.8);
      }

      const buffer = ctx.createBuffer(1, floatData.length, 24000);
      buffer.copyToChannel(floatData, 0);

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);

      const startAt = Math.max(ctx.currentTime + 0.015, nextStartTimeRef.current);
      nextStartTimeRef.current = startAt + buffer.duration;
      scheduledSourcesRef.current.add(src);
      onSpeakingChange?.(true);

      src.onended = () => {
        scheduledSourcesRef.current.delete(src);
        if (scheduledSourcesRef.current.size === 0) {
          onSpeakingChange?.(false);
        }
      };

      src.start(startAt);
    },
    [audioRef, onSpeakingChange]
  );

  const connect = useCallback(
    async (selectedVoice?: LiveVoiceName) => {
      if (wsRef.current) {
        disconnect(true);
      }
      const targetVoice = selectedVoice || voice;
      updateStatus('connecting');

      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) {
          throw new Error('Web Audio is unavailable in this browser.');
        }

        const micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        streamRef.current = micStream;

        const inputCtx = new AudioCtx({ sampleRate: 16000 });
        const outputCtx = new AudioCtx({ sampleRate: 24000 });
        inputCtxRef.current = inputCtx;
        outputCtxRef.current = outputCtx;

        if (inputCtx.state === 'suspended') await inputCtx.resume();
        if (outputCtx.state === 'suspended') await outputCtx.resume();
        nextStartTimeRef.current = outputCtx.currentTime;

        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${proto}//${window.location.host}/live?voice=${encodeURIComponent(targetVoice)}`);
        wsRef.current = ws;

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data)) as {
              type?: string;
              data?: string;
              text?: string;
              message?: string;
            };
            if (msg.type === 'ready') {
              updateStatus('connected');
              onLog(`Live voice active (${targetVoice}). Speak naturally — interrupt anytime.`, 't');
            } else if (msg.type === 'audio' && msg.data) {
              schedulePcmChunk(msg.data);
            } else if (msg.type === 'interrupted') {
              flushPlayback();
            } else if (msg.type === 'input_text' && msg.text) {
              userBufRef.current += msg.text;
              setLiveUserLine(userBufRef.current.trim());
            } else if (msg.type === 'output_text' && msg.text) {
              aiBufRef.current += msg.text;
              setLiveAiLine(aiBufRef.current.trim());
            } else if (msg.type === 'turn_complete') {
              flushTranscripts();
            } else if (msg.type === 'error') {
              onLog(msg.message || 'Live voice error.', 'e');
              disconnect(true);
              updateStatus('error');
            } else if (msg.type === 'closed') {
              disconnect(true);
            }
          } catch {
            // ignore malformed server messages
          }
        };

        ws.onerror = () => {
          onLog('Live voice connection error.', 'e');
          disconnect(true);
          updateStatus('error');
        };

        ws.onclose = () => {
          if (wsRef.current === ws) {
            disconnect(true);
          }
        };

        const source = inputCtx.createMediaStreamSource(micStream);
        sourceNodeRef.current = source;
        // 4096 samples at 16kHz (~256ms chunks) balances smoothness and low overhead
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;

        processor.onaudioprocess = (ev) => {
          const socket = wsRef.current;
          if (!socket || socket.readyState !== WebSocket.OPEN) return;
          const samples = ev.inputBuffer.getChannelData(0);

          // Update input meter when assistant is not currently playing audio
          if (scheduledSourcesRef.current.size === 0) {
            let sum = 0;
            for (let i = 0; i < samples.length; i += 4) {
              sum += samples[i] * samples[i];
            }
            const rms = Math.sqrt(sum / Math.max(1, Math.ceil(samples.length / 4)));
            const lvl = Math.min(1, rms * 4.5);
            audioRef.current.level = audioRef.current.level * 0.55 + lvl * 0.45;
          }

          const b64 = floatToPcm16Base64(samples);
          socket.send(JSON.stringify({ type: 'audio', data: b64 }));
        };

        source.connect(processor);
        processor.connect(inputCtx.destination);

        // Optional 1 FPS live screen frame streaming when Screen Share is active
        frameIntervalRef.current = window.setInterval(() => {
          const socket = wsRef.current;
          if (
            !socket ||
            socket.readyState !== WebSocket.OPEN ||
            !screenSharingRef.current ||
            !screenVideoRef.current ||
            !screenVideoRef.current.videoWidth
          ) {
            return;
          }
          const video = screenVideoRef.current;
          const maxSide = 768;
          const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
          canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.6);
          const comma = dataUrl.indexOf(',');
          if (comma >= 0) {
            socket.send(
              JSON.stringify({
                type: 'video',
                mimeType: 'image/jpeg',
                data: dataUrl.slice(comma + 1),
              })
            );
          }
        }, 1000);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Microphone access blocked or unavailable.';
        onLog(`Live voice failed: ${msg}`, 'e');
        disconnect(true);
        updateStatus('error');
      }
    },
    [audioRef, disconnect, flushPlayback, flushTranscripts, onLog, schedulePcmChunk, screenSharingRef, screenVideoRef, updateStatus, voice]
  );

  useEffect(() => {
    return () => {
      disconnect(true);
    };
  }, [disconnect]);

  return {
    status,
    voice,
    setVoice,
    liveUserLine,
    liveAiLine,
    connect,
    disconnect,
  };
}
