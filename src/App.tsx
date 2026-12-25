import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CommandConsole } from './components/CommandConsole';
import { ConfirmActionModal } from './components/ConfirmActionModal';
import { DeviceVaultPanel } from './components/DeviceVaultPanel';
import { HoloViewport } from './components/HoloViewport';
import { ModulesPanel } from './components/ModulesPanel';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { PerimeterRadar } from './components/PerimeterRadar';
import { ReactorCoreCanvas } from './components/ReactorCoreCanvas';
import { TelemetryPanel } from './components/TelemetryPanel';
import { WatchersPanel } from './components/WatchersPanel';
import { WorkspacePanel } from './components/WorkspacePanel';
import { useLiveVoice } from './hooks/useLiveVoice';
import { ingestDeviceFiles } from './lib/deviceFiles';
import { formatVitalValue, runLocalTool } from './lib/localTools';
import {
  getNotificationPermission,
  requestNotificationPermission,
  sendLumenNotification,
  type NotifPermissionState,
} from './lib/notifications';
import { playSfxTone } from './lib/sfx';
import type {
  AudioRefs,
  ChatMessage,
  ConsoleAction,
  CoreState,
  DeviceStatus,
  LogEntry,
  LogKind,
  LogSource,
  ModuleConfig,
  PendingConfirmAction,
  ProtocolMode,
  TimerItem,
  VaultFile,
  VitalData,
  VitalKey,
  WatcherItem,
  WorkspaceSummary,
} from './types/lumen';

const HISTORY_LEN = 40;
const NOTES_STORAGE_KEY = 'lumen.notes';
const SPEAK_STORAGE_KEY = 'lumen.speak';
const SFX_STORAGE_KEY = 'lumen.sfx';
const PROTOCOL_STORAGE_KEY = 'lumen.protocol';
const WATCHERS_STORAGE_KEY = 'lumen.watchers';

const PROTOCOLS: Array<{ id: ProtocolMode; label: string }> = [
  { id: 'standard', label: 'Standard' },
  { id: 'focus', label: 'Focus' },
  { id: 'alert', label: 'Alert' },
  { id: 'stealth', label: 'Stealth' },
];

function clamp(x: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, x));
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function makeId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function seedVital(
  key: VitalKey,
  label: string,
  start: number,
  lo: number,
  hi: number,
  warn: number,
  unit: string,
  decimals: number
): VitalData {
  const history: number[] = [];
  let x = start;
  for (let i = 0; i < HISTORY_LEN; i++) {
    x = clamp(x + (Math.random() - 0.5) * (hi - lo) * 0.12, lo, hi);
    history.push(x);
  }
  return { key, label, value: x, lo, hi, warn, unit, decimals, history };
}

function createInitialVitals(): Record<VitalKey, VitalData> {
  return {
    cpu: seedVital('cpu', 'Compute load', 31, 12, 88, 80, '%', 0),
    mem: seedVital('mem', 'Memory', 53, 45, 82, 85, '%', 0),
    net: seedVital('net', 'Uplink', 320, 60, 480, 9999, ' Mb/s', 0),
    tmp: seedVital('tmp', 'Core temp', 34.2, 30, 62, 55, ' °C', 1),
  };
}

const INITIAL_MODULES: ModuleConfig[] = [
  { id: 'perimeter', name: 'Perimeter sweep', sub: 'Simulated sensors', enabled: true },
  { id: 'power', name: 'Power routing', sub: 'Load balancing', enabled: true },
  { id: 'comms', name: 'Comms relay', sub: 'Messaging bridge', enabled: true },
  { id: 'archive', name: 'Archive index', sub: 'Memory indexing', enabled: false },
];

const STATE_LABELS: Record<CoreState, string> = {
  standby: 'Standby',
  listening: 'Listening',
  working: 'Processing',
  speaking: 'Responding',
};

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function readStoredProtocol(): ProtocolMode {
  try {
    const val = localStorage.getItem(PROTOCOL_STORAGE_KEY);
    if (val === 'standard' || val === 'focus' || val === 'alert' || val === 'stealth') {
      return val;
    }
  } catch {
    // ignore
  }
  return 'standard';
}

export default function App() {
  const timeZone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
    } catch {
      return 'Local';
    }
  }, []);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [powered, setPowered] = useState(true);
  const [protocol, setProtocolState] = useState<ProtocolMode>(readStoredProtocol);
  const [bootPhase, setBootPhase] = useState<string | null>(null);
  const [coreState, setCoreState] = useState<CoreState>('standby');
  const [hearingActive, setHearingActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [latencyMs, setLatencyMs] = useState(12);
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);

  const [vitals, setVitals] = useState<Record<VitalKey, VitalData>>(createInitialVitals);
  const [modules, setModules] = useState<ModuleConfig[]>(INITIAL_MODULES);
  const [timers, setTimers] = useState<TimerItem[]>([]);
  const [notes, setNotes] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(NOTES_STORAGE_KEY) || '[]');
      return Array.isArray(saved) ? saved.filter((n): n is string => typeof n === 'string') : [];
    } catch {
      return [];
    }
  });

  const [logs, setLogs] = useState<LogEntry[]>([
    {
      id: 'boot',
      text: "Lumen v2 online. At your service. Ask anything, toggle protocols, or request a briefing.",
      kind: 'a',
    },
  ]);
  const [inputValue, setInputValue] = useState('');
  const [heardText, setHeardText] = useState('');
  const [micOn, setMicOn] = useState(false);
  const [speakOn, setSpeakOn] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SPEAK_STORAGE_KEY) !== 'off';
    } catch {
      return true;
    }
  });
  const [sfxOn, setSfxOn] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SFX_STORAGE_KEY) !== 'off';
    } catch {
      return true;
    }
  });
  const [vaultFiles, setVaultFiles] = useState<VaultFile[]>([]);
  const [screenSharing, setScreenSharing] = useState(false);
  const [coreView, setCoreView] = useState<'2d' | '3d'>('2d');
  const [holoExpanded, setHoloExpanded] = useState(false);
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);
  const [alertBanner, setAlertBanner] = useState<string | null>(null);
  const [notifPerm, setNotifPerm] = useState<NotifPermissionState>(() => getNotificationPermission());
  const [watchers, setWatchers] = useState<WatcherItem[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(WATCHERS_STORAGE_KEY) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [deviceStatus, setDeviceStatus] = useState<DeviceStatus>(() => ({
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  }));

  const workspaceSummaryRef = useRef<WorkspaceSummary>({
    connected: false,
    eventCount: 0,
    unreadMailCount: 0,
    openTaskCount: 0,
    driveFileCount: 0,
  });
  const watchersRef = useRef(watchers);
  useEffect(() => {
    watchersRef.current = watchers;
  }, [watchers]);

  const audioRef = useRef<AudioRefs>({
    on: false,
    level: 0,
    bins: new Array<number>(64).fill(0),
    flash: 0,
  });
  const meterBarRef = useRef<HTMLDivElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const clapAnalyserRef = useRef<AnalyserNode | null>(null);
  const freqDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const clapBufRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const bootTimersRef = useRef<number[]>([]);

  const basePeakRef = useRef(0.02);
  const lastClapRef = useRef(-1e9);
  const clapTimesRef = useRef<number[]>([]);
  const speakCountRef = useRef(0);
  const convoRef = useRef<ChatMessage[]>([]);
  const inputFocusedRef = useRef(false);
  const hearingRef = useRef(false);

  const poweredRef = useRef(powered);
  const protocolRef = useRef(protocol);
  const coreStateRef = useRef(coreState);
  const busyRef = useRef(busy);
  const speakOnRef = useRef(speakOn);
  const sfxOnRef = useRef(sfxOn);
  const micOnRef = useRef(micOn);
  const vitalsRef = useRef(vitals);
  const modulesRef = useRef(modules);
  const timersRef = useRef(timers);
  const notesRef = useRef(notes);
  const vaultFilesRef = useRef(vaultFiles);
  const deviceStatusRef = useRef(deviceStatus);
  const screenSharingRef = useRef(screenSharing);

  useEffect(() => {
    vaultFilesRef.current = vaultFiles;
  }, [vaultFiles]);
  useEffect(() => {
    deviceStatusRef.current = deviceStatus;
  }, [deviceStatus]);
  useEffect(() => {
    screenSharingRef.current = screenSharing;
  }, [screenSharing]);

  useEffect(() => {
    poweredRef.current = powered;
  }, [powered]);
  useEffect(() => {
    protocolRef.current = protocol;
    document.documentElement.dataset.protocol = protocol;
  }, [protocol]);
  useEffect(() => {
    coreStateRef.current = coreState;
  }, [coreState]);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);
  useEffect(() => {
    speakOnRef.current = speakOn;
  }, [speakOn]);
  useEffect(() => {
    sfxOnRef.current = sfxOn;
  }, [sfxOn]);
  useEffect(() => {
    micOnRef.current = micOn;
  }, [micOn]);
  useEffect(() => {
    vitalsRef.current = vitals;
  }, [vitals]);
  useEffect(() => {
    modulesRef.current = modules;
  }, [modules]);
  useEffect(() => {
    timersRef.current = timers;
  }, [timers]);
  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  const appendLog = useCallback((text: string, kind: LogKind = 's', sources?: LogSource[]) => {
    setLogs((prev) => [...prev, { id: makeId(), text, kind, sources }]);
  }, []);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cancellation errors on restricted views
      }
    }
    speakCountRef.current = 0;
    if (poweredRef.current && coreStateRef.current === 'speaking') {
      setCoreState(inputFocusedRef.current ? 'listening' : 'standby');
    }
  }, []);

  const speak = useCallback((text: string) => {
    if (
      !speakOnRef.current ||
      protocolRef.current === 'stealth' ||
      typeof window === 'undefined' ||
      !('speechSynthesis' in window) ||
      !text
    ) {
      return;
    }
    try {
      const u = new SpeechSynthesisUtterance(String(text));
      u.rate = 1.0;
      u.pitch = 0.88;
      u.lang = 'en-GB';
      speakCountRef.current += 1;
      setCoreState('speaking');
      u.onend = u.onerror = () => {
        speakCountRef.current = Math.max(0, speakCountRef.current - 1);
        if (speakCountRef.current === 0 && poweredRef.current && !busyRef.current) {
          setCoreState(inputFocusedRef.current ? 'listening' : 'standby');
        }
      };
      window.speechSynthesis.speak(u);
    } catch {
      speakCountRef.current = Math.max(0, speakCountRef.current - 1);
    }
  }, []);

  const playSfx = useCallback(
    (
      kind: 'tick' | 'boot' | 'shutdown' | 'ping' | 'confirm' | 'wake' | 'chime' | 'protocol',
      mode?: ProtocolMode
    ) => {
      playSfxTone(sfxOnRef.current && protocolRef.current !== 'stealth', audioCtxRef, kind, mode);
    },
    []
  );

  const saveNotes = useCallback((next: string[]) => {
    setNotes(next);
    try {
      localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage unavailable
    }
  }, []);

  const applyProtocol = useCallback(
    (mode: ProtocolMode, announce = true) => {
      protocolRef.current = mode;
      setProtocolState(mode);
      audioRef.current.flash = 0.85;
      try {
        localStorage.setItem(PROTOCOL_STORAGE_KEY, mode);
      } catch {
        // ignore
      }
      if (mode === 'stealth') {
        stopSpeaking();
      } else {
        playSfxTone(sfxOnRef.current, audioCtxRef, 'protocol', mode);
      }
      if (announce) {
        const label = mode.charAt(0).toUpperCase() + mode.slice(1);
        appendLog(
          mode === 'stealth'
            ? `${label} protocol engaged. Audio output silenced.`
            : `${label} protocol engaged.`,
          't'
        );
      }
    },
    [appendLog, stopSpeaking]
  );

  const clearBootTimers = useCallback(() => {
    bootTimersRef.current.forEach((id) => window.clearTimeout(id));
    bootTimersRef.current = [];
    setBootPhase(null);
  }, []);

  const runBootSequence = useCallback(() => {
    clearBootTimers();
    setBootPhase('Stabilizing core...');
    audioRef.current.flash = 1;
    const t1 = window.setTimeout(() => {
      setBootPhase('Syncing telemetry & radar...');
    }, 520);
    const t2 = window.setTimeout(() => {
      setBootPhase('Systems nominal.');
      audioRef.current.flash = 0.7;
    }, 1060);
    const t3 = window.setTimeout(() => {
      setBootPhase(null);
    }, 1700);
    bootTimersRef.current = [t1, t2, t3];
  }, [clearBootTimers]);

  const togglePower = useCallback(
    (reason: string) => {
      const next = !poweredRef.current;
      poweredRef.current = next;
      setPowered(next);
      setCoreState('standby');
      setHearingActive(false);
      hearingRef.current = false;
      appendLog(reason, 's');
      if (next) {
        playSfx('boot');
        runBootSequence();
        appendLog('Lumen online. All systems nominal.', 'a');
        speak('Lumen online. All systems nominal.');
      } else {
        clearBootTimers();
        if (screenStreamRef.current) {
          screenStreamRef.current.getTracks().forEach((t) => t.stop());
          screenStreamRef.current = null;
        }
        if (screenVideoRef.current) {
          screenVideoRef.current.srcObject = null;
        }
        screenSharingRef.current = false;
        setScreenSharing(false);
        playSfx('shutdown');
        stopSpeaking();
        appendLog('Standing by. Press Power or double-clap to wake.', 'a');
      }
    },
    [appendLog, clearBootTimers, playSfx, runBootSequence, speak, stopSpeaking]
  );

  const executeConsoleActions = useCallback(
    (actions: ConsoleAction[]) => {
      if (actions.length === 0) return;
      audioRef.current.flash = 0.9;
      playSfx('confirm');

      actions.forEach((action) => {
        if (action.type === 'set_timer') {
          setTimers((prev) => [
            ...prev,
            { id: makeId(), label: action.label, end: Date.now() + action.seconds * 1000 },
          ]);
          appendLog(`Timer armed: ${action.label} (${action.seconds}s).`, 't');
        } else if (action.type === 'clear_timers') {
          setTimers([]);
          appendLog('All timers cleared.', 't');
        } else if (action.type === 'save_note') {
          saveNotes([action.text, ...notesRef.current]);
          appendLog(`Saved to memory: ${action.text}`, 't');
        } else if (action.type === 'clear_notes') {
          saveNotes([]);
          appendLog('Memory cleared.', 't');
        } else if (action.type === 'toggle_module') {
          setModules((prev) =>
            prev.map((m) => (m.id === action.moduleId ? { ...m, enabled: action.enabled } : m))
          );
          const matched = modulesRef.current.find((m) => m.id === action.moduleId);
          appendLog(`${matched?.name || action.moduleId} ${action.enabled ? 'enabled' : 'disabled'}.`, 't');
        } else if (action.type === 'set_protocol') {
          applyProtocol(action.mode, true);
        } else if (action.type === 'run_diagnostics') {
          appendLog(
            `Diagnostics nominal. Core temp ${formatVitalValue(vitalsRef.current.tmp)}.`,
            't'
          );
        }
      });
    },
    [appendLog, applyProtocol, playSfx, saveNotes]
  );

  // Check server Gemini availability
  useEffect(() => {
    let active = true;
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data && typeof data.aiConfigured === 'boolean') {
          setAiConfigured(data.aiConfigured);
        }
      })
      .catch(() => {
        if (active) setAiConfigured(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Clock + simulated telemetry tick (1s)
  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
      if (!poweredRef.current) return;
      setLatencyMs(Math.round(9 + Math.random() * 8));
      setVitals((prev) => {
        const next = { ...prev };
        (Object.keys(next) as VitalKey[]).forEach((k) => {
          const o = next[k];
          const vol =
            k === 'cpu' && (coreStateRef.current === 'working' || protocolRef.current === 'alert')
              ? 0.16
              : 0.08;
          const v = clamp(
            o.value +
              ((o.lo + o.hi) / 2 - o.value) * 0.06 +
              (Math.random() - 0.5) * (o.hi - o.lo) * vol,
            o.lo,
            o.hi
          );
          next[k] = { ...o, value: v, history: [...o.history.slice(1), v] };
        });
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Real browser device status: network online/offline, connection info, battery API
  useEffect(() => {
    const nav = navigator as Navigator & {
      connection?: {
        effectiveType?: string;
        downlink?: number;
        addEventListener?: (t: string, cb: () => void) => void;
        removeEventListener?: (t: string, cb: () => void) => void;
      };
      getBattery?: () => Promise<{
        level: number;
        charging: boolean;
        addEventListener?: (t: string, cb: () => void) => void;
        removeEventListener?: (t: string, cb: () => void) => void;
      }>;
    };

    const syncNetwork = () => {
      setDeviceStatus((prev) => ({
        ...prev,
        online: navigator.onLine,
        connectionType: nav.connection?.effectiveType?.toUpperCase(),
        downlinkMbps: typeof nav.connection?.downlink === 'number' ? nav.connection.downlink : undefined,
      }));
    };

    syncNetwork();
    window.addEventListener('online', syncNetwork);
    window.addEventListener('offline', syncNetwork);
    nav.connection?.addEventListener?.('change', syncNetwork);

    let cleanupBattery: (() => void) | undefined;
    if (typeof nav.getBattery === 'function') {
      void nav
        .getBattery()
        .then((bat) => {
          const syncBattery = () => {
            setDeviceStatus((prev) => ({
              ...prev,
              batteryPct: bat.level * 100,
              batteryCharging: bat.charging,
            }));
          };
          syncBattery();
          bat.addEventListener?.('levelchange', syncBattery);
          bat.addEventListener?.('chargingchange', syncBattery);
          cleanupBattery = () => {
            bat.removeEventListener?.('levelchange', syncBattery);
            bat.removeEventListener?.('chargingchange', syncBattery);
          };
        })
        .catch(() => {
          // Battery API unavailable or restricted
        });
    }

    return () => {
      window.removeEventListener('online', syncNetwork);
      window.removeEventListener('offline', syncNetwork);
      nav.connection?.removeEventListener?.('change', syncNetwork);
      cleanupBattery?.();
    };
  }, []);

  // Active timers countdown completion check (500ms + immediate on visibility resume)
  useEffect(() => {
    const checkTimers = () => {
      const current = timersRef.current;
      if (current.length === 0) return;
      const now = Date.now();
      setNowMs(now);
      const expired = current.filter((t) => now >= t.end);
      if (expired.length > 0) {
        setTimers((prev) => prev.filter((t) => now < t.end));
        audioRef.current.flash = 1;
        playSfx('chime');
        expired.forEach((t) => {
          appendLog(`Timer complete: ${t.label}.`, 't');
          setAlertBanner(`Timer complete: ${t.label}`);
          speak(`Timer complete: ${t.label}`);
          void sendLumenNotification({
            title: 'Lumen · Timer Complete',
            body: `${t.label} has finished.`,
            tag: `lumen-timer-${t.id}`,
          });
        });
      }
    };
    const id = window.setInterval(checkTimers, 500);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkTimers();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [appendLog, playSfx, speak]);

  const nowDate = new Date(nowMs);
  const clockText = `${pad2(nowDate.getHours())}:${pad2(nowDate.getMinutes())}:${pad2(nowDate.getSeconds())}`;
  const dateText = nowDate.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const clockTextRef = useRef(clockText);
  useEffect(() => {
    clockTextRef.current = clockText;
  }, [clockText]);

  const runCommand = useCallback(
    async (raw: string, overrideFiles?: VaultFile[]) => {
      const trimmed = raw.trim();
      if (!trimmed || busyRef.current) return;
      stopSpeaking();

      // Strip optional wake word ("jarvis,", "hey lumen", "lumen:")
      let q = trimmed;
      const wakeMatch = trimmed.match(/^(?:hey\s+)?(?:jarvis|lumen)[,:\s]+(.+)$/i);
      if (wakeMatch) {
        q = wakeMatch[1].trim();
        audioRef.current.flash = 0.7;
        playSfx('wake');
      }

      const low = q.toLowerCase();

      if (!poweredRef.current) {
        if (/^(wake|power on|online)/.test(low)) {
          togglePower('Voice wake.');
        }
        return;
      }

      if (/^(sleep|shut ?down|power off)/.test(low)) {
        togglePower('Commanded shutdown.');
        return;
      }

      let attachedForTurn = (overrideFiles ?? vaultFilesRef.current.filter((f) => f.attached)).slice(0, 4);
      if (
        !overrideFiles &&
        screenSharingRef.current &&
        screenVideoRef.current &&
        screenVideoRef.current.videoWidth > 0 &&
        /\b(screen|look|see|check|read|this|here|board|move|window|page|tab)\b/i.test(q)
      ) {
        const video = screenVideoRef.current;
        const maxSide = 1024;
        const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
        const w = Math.max(1, Math.round(video.videoWidth * scale));
        const h = Math.max(1, Math.round(video.videoHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
          const comma = dataUrl.indexOf(',');
          const liveFrame: VaultFile = {
            id: `screen-${Date.now().toString(36)}`,
            name: 'live-screen.jpg',
            size: Math.round((dataUrl.length * 3) / 4),
            mimeType: 'image/jpeg',
            kind: 'image',
            dataBase64: comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl,
            attached: true,
            addedAt: Date.now(),
          };
          attachedForTurn = [liveFrame, ...attachedForTurn].slice(0, 4);
        }
      }

      const isBriefingRequest =
        attachedForTurn.length === 0 &&
        /^(briefing|morning briefing|daily briefing|good morning|status report)$/.test(low);

      busyRef.current = true;
      setBusy(true);
      appendLog(
        attachedForTurn.length > 0
          ? `${trimmed} [${attachedForTurn.map((f) => f.name).join(', ')}]`
          : trimmed,
        'u'
      );
      setCoreState('working');

      try {
        if (!isBriefingRequest && attachedForTurn.length === 0) {
          const localResult = runLocalTool(q, {
            clockText: clockTextRef.current,
            timeZone,
            vitals: vitalsRef.current,
            modules: modulesRef.current,
            timers: timersRef.current,
            notes: notesRef.current,
            addTimer: (label, durationMs) => {
              setTimers((prev) => [...prev, { id: makeId(), label, end: Date.now() + durationMs }]);
              playSfx('confirm');
            },
            clearTimers: () => {
              setTimers([]);
              playSfx('tick');
            },
            addNote: (text) => {
              saveNotes([text, ...notesRef.current]);
              playSfx('confirm');
            },
            clearNotes: () => {
              saveNotes([]);
              playSfx('tick');
            },
            setModuleEnabled: (modId, enabled) => {
              setModules((prev) => prev.map((m) => (m.id === modId ? { ...m, enabled } : m)));
              playSfx('tick');
            },
            setProtocol: (mode) => applyProtocol(mode, false),
            clearLog: () => setLogs([]),
          });

          if (localResult !== null) {
            localResult.forEach((line) => {
              appendLog(line, 'a');
              speak(line);
            });
            return;
          }
        }

        const thinkingId = makeId();
        setLogs((prev) => [...prev, { id: thinkingId, text: 'Thinking...', kind: 'a' }]);

        const activeModules = modulesRef.current.filter((m) => m.enabled).map((m) => m.name);
        const notePreview = notesRef.current.slice(0, 3).join(' | ');
        const ds = deviceStatusRef.current;
        const deviceParts: string[] = [];
        if (typeof ds.batteryPct === 'number') {
          deviceParts.push(`battery ${Math.round(ds.batteryPct)}%${ds.batteryCharging ? ' charging' : ''}`);
        }
        if (ds.locationLabel) {
          deviceParts.push(`location ${ds.locationLabel}`);
        }
        const ws = workspaceSummaryRef.current;
        const wsParts: string[] = [];
        if (ws.connected) {
          wsParts.push(`Calendar upcoming events: ${ws.eventCount}${ws.nextEventTitle ? ` (next: "${ws.nextEventTitle}"${ws.nextEventTime ? ` at ${ws.nextEventTime}` : ''})` : ''}`);
          wsParts.push(`Gmail unread: ${ws.unreadMailCount}${ws.latestMailSubject ? ` (latest: "${ws.latestMailSubject}")` : ''}`);
          wsParts.push(`Open Tasks: ${ws.openTaskCount}${ws.topTaskTitle ? ` (top: "${ws.topTaskTitle}")` : ''}`);
          wsParts.push(`Drive files indexed: ${ws.driveFileCount}`);
        }
        const contextSummary = `Local time ${clockTextRef.current} (${timeZone}). Protocol: ${protocolRef.current}. Active modules: ${activeModules.join(', ') || 'none'}. Active timers: ${timersRef.current.length}. Compute ${formatVitalValue(vitalsRef.current.cpu)}, temp ${formatVitalValue(vitalsRef.current.tmp)}.${deviceParts.length ? ` Device: ${deviceParts.join(', ')}.` : ''}${wsParts.length ? ` Google Workspace: ${wsParts.join('; ')}.` : ''} Saved notes (${notesRef.current.length})${notePreview ? `: ${notePreview}` : ''}.`;

        const promptText = isBriefingRequest
          ? 'Deliver a concise, calm 2-3 sentence J.A.R.V.I.S.-style situational briefing summarizing current time, protocol, active modules, timers, battery/location if provided, Google Workspace highlights (next calendar event, unread mail, open tasks) if connected, and saved notes if any.'
          : q;

        const payloadAttachments = attachedForTurn.map((f) => ({
          name: f.name,
          mimeType: f.mimeType,
          kind: f.kind,
          dataBase64: f.dataBase64,
          textContent: f.textContent,
        }));

        const resp = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: promptText,
            history: isBriefingRequest ? [] : convoRef.current.slice(-6),
            context: contextSummary,
            attachments: payloadAttachments,
          }),
        });

        const data = (await resp.json().catch(() => ({}))) as {
          reply?: string;
          actions?: ConsoleAction[];
          sources?: LogSource[];
          error?: string;
        };

        if (!resp.ok || !data.reply) {
          if (isBriefingRequest) {
            const fallback = `Local time is ${clockTextRef.current}. Protocol ${protocolRef.current}, ${activeModules.length} of ${modulesRef.current.length} modules online, ${timersRef.current.length} active timer${timersRef.current.length === 1 ? '' : 's'}, and ${notesRef.current.length} note${notesRef.current.length === 1 ? '' : 's'} in memory.`;
            setLogs((prev) =>
              prev.map((entry) => (entry.id === thinkingId ? { ...entry, text: fallback, kind: 'a' } : entry))
            );
            speak(fallback);
            return;
          }
          const errMsg = data.error || `Request failed (${resp.status}).`;
          setLogs((prev) =>
            prev.map((entry) => (entry.id === thinkingId ? { ...entry, text: errMsg, kind: 'e' } : entry))
          );
          if (resp.status === 503) {
            setAiConfigured(false);
          }
          return;
        }

        setAiConfigured(true);
        const reply = data.reply.trim();
        setLogs((prev) =>
          prev.map((entry) =>
            entry.id === thinkingId
              ? { ...entry, text: reply, kind: 'a', sources: data.sources }
              : entry
          )
        );
        if (Array.isArray(data.actions) && data.actions.length > 0) {
          executeConsoleActions(data.actions);
        }
        if (!isBriefingRequest) {
          convoRef.current = [
            ...convoRef.current.slice(-10),
            { role: 'user', content: q },
            { role: 'assistant', content: reply },
          ];
        }
        speak(reply);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Network error.';
        appendLog(`Error: ${message}`, 'e');
      } finally {
        busyRef.current = false;
        setBusy(false);
        if (poweredRef.current && speakCountRef.current === 0) {
          setCoreState(inputFocusedRef.current ? 'listening' : 'standby');
        }
      }
    },
    [appendLog, applyProtocol, executeConsoleActions, playSfx, saveNotes, speak, stopSpeaking, timeZone]
  );

  const runCommandRef = useRef(runCommand);
  useEffect(() => {
    runCommandRef.current = runCommand;
  }, [runCommand]);

  const sampleAudioFrame = useCallback(
    (now: number) => {
      const audio = audioRef.current;
      const an = analyserRef.current;
      const data = freqDataRef.current;

      if (!audio.on || !an || !data) {
        audio.level *= 0.82;
        for (let i = 0; i < 64; i++) {
          audio.bins[i] *= 0.82;
        }
      } else {
        an.getByteFrequencyData(data);
        let sum = 0;
        for (let k = 2; k < 40; k++) sum += data[k];
        const nextLevel = Math.min(1, ((sum / 38) / 255) * 2.5);
        audio.level += (nextLevel - audio.level) * 0.35;

        for (let b = 0; b < 64; b++) {
          const idx = 1 + Math.floor(Math.pow(b / 64, 1.4) * 70);
          const v = Math.min(1, ((data[idx] ?? 0) / 255) * 1.5);
          audio.bins[b] += (v - audio.bins[b]) * 0.4;
        }

        const clapAn = clapAnalyserRef.current;
        if (clapAn && speakCountRef.current === 0) {
          if (!clapBufRef.current) {
            clapBufRef.current = new Float32Array(new ArrayBuffer(clapAn.fftSize * 4));
          }
          const buf = clapBufRef.current;
          clapAn.getFloatTimeDomainData(buf);
          let peak = 0;
          let sq = 0;
          for (let i = 0; i < buf.length; i++) {
            const v = Math.abs(buf[i]);
            if (v > peak) peak = v;
            sq += v * v;
          }
          const rms = Math.sqrt(sq / buf.length) || 1e-6;
          if (
            peak > 0.42 &&
            peak / rms > 3.2 &&
            peak > basePeakRef.current * 3.5 &&
            now - lastClapRef.current > 160
          ) {
            lastClapRef.current = now;
            audio.flash = 1;
            const nextTimes = [...clapTimesRef.current, now].filter((t) => now - t < 900);
            if (nextTimes.length >= 2) {
              clapTimesRef.current = [];
              togglePower('Double clap detected.');
            } else {
              clapTimesRef.current = nextTimes;
            }
          } else {
            basePeakRef.current += (peak - basePeakRef.current) * 0.03;
          }
        }
      }

      const isHearing = audio.on && audio.level > 0.12;
      if (isHearing !== hearingRef.current) {
        hearingRef.current = isHearing;
        setHearingActive(isHearing);
      }

      if (meterBarRef.current) {
        meterBarRef.current.style.transform = `scaleX(${Math.max(0, Math.min(1, audio.level)).toFixed(3)})`;
      }
    },
    [togglePower]
  );

  const stopMic = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore stop errors
      }
      recognitionRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    audioRef.current.on = false;
    hearingRef.current = false;
    setHearingActive(false);
    setHeardText('');
    setMicOn(false);
  }, []);

  const liveVoice = useLiveVoice({
    audioRef,
    screenSharingRef,
    screenVideoRef,
    onUserTranscript: (text) => appendLog(text, 'u'),
    onAssistantTranscript: (text) => appendLog(text, 'a'),
    onLog: appendLog,
    onSpeakingChange: (speaking) => {
      if (!poweredRef.current) return;
      if (speaking) {
        setCoreState('speaking');
      } else if (!busyRef.current) {
        setCoreState(inputFocusedRef.current ? 'listening' : 'standby');
      }
    },
  });

  const handleToggleLiveVoice = useCallback(() => {
    if (liveVoice.status === 'connected' || liveVoice.status === 'connecting') {
      liveVoice.disconnect();
      playSfx('tick');
      return;
    }
    // Disconnect legacy speech recognition mic so both don't contend for microphone
    if (audioRef.current.on) {
      stopMic();
    }
    stopSpeaking();
    playSfx('wake');
    void liveVoice.connect();
  }, [liveVoice, playSfx, stopMic, stopSpeaking]);

  // Persist & evaluate proactive Watchers & Alerts while tab is open
  const saveWatchers = useCallback((next: WatcherItem[]) => {
    setWatchers(next);
    try {
      localStorage.setItem(WATCHERS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage failure
    }
  }, []);

  const handleAddWatcher = useCallback(
    (item: Omit<WatcherItem, 'id'>) => {
      playSfx('confirm');
      const next: WatcherItem[] = [{ ...item, id: makeId() }, ...watchersRef.current];
      saveWatchers(next);
      appendLog(`Watcher armed: ${item.label}.`, 't');
    },
    [appendLog, playSfx, saveWatchers]
  );

  const handleToggleWatcher = useCallback(
    (id: string) => {
      playSfx('tick');
      const next = watchersRef.current.map((w) => {
        if (w.id !== id) return w;
        const enabled = !w.enabled;
        return {
          ...w,
          enabled,
          nextDueMs: enabled && w.kind === 'interval' ? Date.now() + (w.intervalMin || 30) * 60_000 : w.nextDueMs,
        };
      });
      saveWatchers(next);
    },
    [playSfx, saveWatchers]
  );

  const handleDeleteWatcher = useCallback(
    (id: string) => {
      playSfx('tick');
      saveWatchers(watchersRef.current.filter((w) => w.id !== id));
    },
    [playSfx, saveWatchers]
  );

  const handleWorkspaceSummaryChange = useCallback((summary: WorkspaceSummary) => {
    workspaceSummaryRef.current = summary;
  }, []);

  const handleEnableNotifications = useCallback(async () => {
    const result = await requestNotificationPermission();
    setNotifPerm(result);
    if (result === 'granted') {
      playSfx('confirm');
      appendLog('System notifications enabled. Lumen can now alert you in the background.', 't');
      void sendLumenNotification({
        title: 'Lumen Online',
        body: 'Background alerts are active for timers, reminders, and watchers.',
        tag: 'lumen-ready',
      });
    } else if (result === 'denied') {
      appendLog('Notifications blocked. Enable them in your browser site settings.', 's');
    } else {
      appendLog('System notifications are unavailable in this browser view.', 's');
    }
  }, [appendLog, playSfx]);

  const handleTestNotification = useCallback(() => {
    playSfx('chime');
    void sendLumenNotification({
      title: 'Lumen · Systems Nominal',
      body: `Standing by under ${protocolRef.current} protocol. Notifications are working.`,
      tag: 'lumen-test',
    }).then((sent) => {
      if (sent) {
        appendLog('Test system notification dispatched.', 't');
      } else {
        appendLog('Could not display system notification. Check browser permissions.', 's');
      }
    });
  }, [appendLog, playSfx]);

  useEffect(() => {
    const evaluateWatchers = () => {
      if (!poweredRef.current || watchersRef.current.length === 0) return;
      const now = Date.now();
      const d = new Date(now);
      const todayKey = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
      const hhmm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

      let changed = false;
      const next = watchersRef.current.map((w) => {
        if (!w.enabled) return w;

        if (w.kind === 'daily_briefing') {
          if (w.timeHHMM === hhmm && w.lastFired !== todayKey) {
            changed = true;
            playSfx('chime');
            setAlertBanner(`Daily briefing triggered (${hhmm}).`);
            appendLog(`Scheduled watcher: ${w.label}. Running briefing.`, 't');
            void sendLumenNotification({
              title: 'Lumen · Daily Briefing',
              body: `Your scheduled ${hhmm} briefing is ready.`,
              tag: `lumen-briefing-${todayKey}`,
            });
            void runCommandRef.current('briefing');
            return { ...w, lastFired: todayKey };
          }
        } else if (w.kind === 'interval') {
          const due = w.nextDueMs ?? now + (w.intervalMin || 30) * 60_000;
          if (now >= due) {
            changed = true;
            playSfx('chime');
            setAlertBanner(`Reminder: ${w.label}`);
            appendLog(`Watcher reminder: ${w.label}.`, 't');
            speak(`Reminder: ${w.label}`);
            void sendLumenNotification({
              title: 'Lumen · Reminder',
              body: w.label,
              tag: `lumen-watcher-${w.id}`,
            });
            return {
              ...w,
              lastFired: new Date(now).toISOString(),
              nextDueMs: now + (w.intervalMin || 30) * 60_000,
            };
          }
        } else if (w.kind === 'battery_low') {
          const pct = deviceStatusRef.current.batteryPct;
          const thresh = w.threshold ?? 20;
          const hourKey = `${todayKey}-${pad2(d.getHours())}`;
          if (typeof pct === 'number' && !deviceStatusRef.current.batteryCharging && pct < thresh && w.lastFired !== hourKey) {
            changed = true;
            playSfx('chime');
            const msg = `Alert: device battery is at ${Math.round(pct)}%.`;
            setAlertBanner(msg);
            appendLog(msg, 't');
            speak(msg);
            void sendLumenNotification({
              title: 'Lumen · Low Battery',
              body: `Device battery is at ${Math.round(pct)}%.`,
              tag: 'lumen-battery-low',
            });
            return { ...w, lastFired: hourKey };
          }
        } else if (w.kind === 'temp_high') {
          const tmp = vitalsRef.current.tmp.value;
          const thresh = w.threshold ?? 55;
          const minKey = `${todayKey}-${hhmm}`;
          if (tmp > thresh && w.lastFired !== minKey) {
            changed = true;
            playSfx('chime');
            const msg = `Alert: simulated core temp reached ${tmp.toFixed(1)} °C.`;
            setAlertBanner(msg);
            appendLog(msg, 't');
            speak(msg);
            void sendLumenNotification({
              title: 'Lumen · Core Temp Alert',
              body: `Simulated core temperature reached ${tmp.toFixed(1)} °C.`,
              tag: 'lumen-temp-high',
            });
            return { ...w, lastFired: minKey };
          }
        }
        return w;
      });

      if (changed) {
        saveWatchers(next);
      }
    };
    const id = window.setInterval(evaluateWatchers, 2000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') evaluateWatchers();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [appendLog, playSfx, saveWatchers, speak]);

  const handleToggleMic = useCallback(async () => {
    if (audioRef.current.on) {
      stopMic();
      playSfx('tick');
      appendLog('Microphone off.', 's');
      return;
    }
    if (liveVoice.status === 'connected' || liveVoice.status === 'connecting') {
      liveVoice.disconnect(true);
    }

    try {
      if (!audioCtxRef.current) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) {
          appendLog('Web Audio is unavailable in this browser.', 's');
          return;
        }
        const ctx = new AudioCtx();
        const an = ctx.createAnalyser();
        an.fftSize = 256;
        const clapAn = ctx.createAnalyser();
        clapAn.fftSize = 1024;
        audioCtxRef.current = ctx;
        analyserRef.current = an;
        clapAnalyserRef.current = clapAn;
        freqDataRef.current = new Uint8Array(new ArrayBuffer(an.frequencyBinCount));
      }

      if (audioCtxRef.current.state === 'suspended') {
        await audioCtxRef.current.resume();
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const src = audioCtxRef.current.createMediaStreamSource(stream);
      if (analyserRef.current) src.connect(analyserRef.current);
      if (clapAnalyserRef.current) src.connect(clapAnalyserRef.current);

      audioRef.current.on = true;
      setMicOn(true);
      playSfx('wake');

      const SRCtor = getSpeechRecognitionCtor();
      if (SRCtor) {
        const rec = new SRCtor();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = 'en-US';
        rec.onresult = (e) => {
          if (speakCountRef.current > 0) return;
          let interim = '';
          for (let i = e.resultIndex; i < e.results.length; i++) {
            const res = e.results[i];
            if (res.isFinal) {
              setHeardText('');
              void runCommandRef.current(res[0].transcript);
            } else {
              interim += res[0].transcript;
            }
          }
          if (interim) {
            setHeardText(`Hearing: ${interim}`);
          }
        };
        rec.onend = () => {
          if (audioRef.current.on && recognitionRef.current) {
            try {
              recognitionRef.current.start();
            } catch {
              // Ignore rapid restart errors
            }
          }
        };
        recognitionRef.current = rec;
        rec.start();
      }

      appendLog('Microphone live. Say "Jarvis, ..." or double-clap to toggle power.', 's');
    } catch {
      appendLog('Microphone blocked or unavailable in this browser view.', 's');
    }
  }, [appendLog, playSfx, stopMic]);

  // Cleanup audio, boot timers, and speech recognition on unmount
  useEffect(() => {
    return () => {
      clearBootTimers();
      stopMic();
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
        screenStreamRef.current = null;
      }
      vaultFilesRef.current.forEach((f) => {
        if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
      });
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
      }
    };
  }, [clearBootTimers, stopMic]);

  const handleToggleModule = useCallback(
    (id: string) => {
      playSfx('tick');
      setModules((prev) =>
        prev.map((m) => {
          if (m.id !== id) return m;
          const nextEnabled = !m.enabled;
          appendLog(`${m.name} ${nextEnabled ? 'enabled' : 'disabled'}.`, 't');
          return { ...m, enabled: nextEnabled };
        })
      );
    },
    [appendLog, playSfx]
  );

  const handleToggleSpeak = useCallback(() => {
    const next = !speakOnRef.current;
    setSpeakOn(next);
    try {
      localStorage.setItem(SPEAK_STORAGE_KEY, next ? 'on' : 'off');
    } catch {
      // ignore
    }
    if (!next) {
      stopSpeaking();
    } else {
      playSfx('tick');
    }
  }, [playSfx, stopSpeaking]);

  const handleToggleSfx = useCallback(() => {
    const next = !sfxOnRef.current;
    sfxOnRef.current = next;
    setSfxOn(next);
    try {
      localStorage.setItem(SFX_STORAGE_KEY, next ? 'on' : 'off');
    } catch {
      // ignore
    }
    if (next) {
      playSfxTone(true, audioCtxRef, 'tick');
    }
  }, []);

  const handleAddFiles = useCallback(
    async (list: FileList | File[]) => {
      const { accepted, rejected } = await ingestDeviceFiles(list);
      if (accepted.length > 0) {
        playSfx('confirm');
        audioRef.current.flash = 0.65;
        setVaultFiles((prev) => [...accepted, ...prev].slice(0, 12));
        appendLog(
          `Loaded ${accepted.length} file${accepted.length === 1 ? '' : 's'}: ${accepted.map((f) => f.name).join(', ')}.`,
          't'
        );
      }
      rejected.forEach((msg) => appendLog(`Skipped ${msg}`, 's'));
    },
    [appendLog, playSfx]
  );

  const handleRemoveFile = useCallback(
    (id: string) => {
      playSfx('tick');
      setVaultFiles((prev) => {
        const target = prev.find((f) => f.id === id);
        if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
        return prev.filter((f) => f.id !== id);
      });
    },
    [playSfx]
  );

  const handleClearFiles = useCallback(() => {
    playSfx('tick');
    vaultFilesRef.current.forEach((f) => {
      if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
    });
    setVaultFiles([]);
    appendLog('Shared file vault cleared.', 's');
  }, [appendLog, playSfx]);

  const handleOpenFolder = useCallback(async () => {
    const picker = (window as unknown as {
      showDirectoryPicker?: () => Promise<{
        name: string;
        values: () => AsyncIterable<{ kind: string; name: string; getFile: () => Promise<File> }>;
      }>;
    }).showDirectoryPicker;

    if (typeof picker !== 'function') {
      appendLog(
        'Folder linking is not supported in this browser view. Use Add Files or Camera instead.',
        's'
      );
      return;
    }

    try {
      const dir = await picker();
      const collected: File[] = [];
      for await (const entry of dir.values()) {
        if (entry.kind === 'file' && collected.length < 8) {
          collected.push(await entry.getFile());
        }
      }
      if (collected.length === 0) {
        appendLog(`No readable files found in folder "${dir.name}".`, 's');
        return;
      }
      await handleAddFiles(collected);
    } catch (err) {
      if (err instanceof Error && err.name !== 'AbortError') {
        appendLog('Could not open folder. Use Add Files to pick individual items.', 's');
      }
    }
  }, [appendLog, handleAddFiles]);

  const handlePasteClipboard = useCallback(async () => {
    try {
      if (!navigator.clipboard?.readText) {
        appendLog('Clipboard read is unavailable in this browser view. Paste directly into the command box.', 's');
        return;
      }
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        appendLog('Clipboard is empty.', 's');
        return;
      }
      playSfx('tick');
      const snippetFile = new File([text], `clipboard-${Date.now().toString().slice(-4)}.txt`, {
        type: 'text/plain',
      });
      await handleAddFiles([snippetFile]);
    } catch {
      appendLog('Clipboard access blocked. Paste directly into the command box instead.', 's');
    }
  }, [appendLog, handleAddFiles, playSfx]);

  const handleRequestLocation = useCallback(() => {
    if (!navigator.geolocation) {
      appendLog('Geolocation is unavailable in this browser.', 's');
      return;
    }
    appendLog('Requesting device location...', 's');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude.toFixed(3);
        const lon = pos.coords.longitude.toFixed(3);
        setDeviceStatus((prev) => ({
          ...prev,
          locationLabel: `${lat}, ${lon}`,
          coords: { latitude: pos.coords.latitude, longitude: pos.coords.longitude },
        }));
        playSfx('confirm');
        appendLog(`Location locked: ${lat}, ${lon}.`, 't');
      },
      () => {
        appendLog('Location permission denied or unavailable.', 's');
      },
      { timeout: 8000 }
    );
  }, [appendLog, playSfx]);

  const handleExportNotes = useCallback(async () => {
    const content = notesRef.current.length
      ? `Lumen v2 Notes (${new Date().toLocaleString()})\n\n${notesRef.current.map((n, i) => `${i + 1}. ${n}`).join('\n')}`
      : `Lumen v2 Console Log (${new Date().toLocaleString()})\n\n${logs.map((l) => `${l.kind.toUpperCase()}: ${l.text}`).join('\n')}`;

    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: 'Lumen v2 Export', text: content });
        playSfx('confirm');
        return;
      }
    } catch {
      // User dismissed share or share unavailable; fall back to download
    }

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lumen-export-${Date.now().toString().slice(-6)}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    playSfx('tick');
    appendLog('Exported notes to text file.', 't');
  }, [appendLog, logs, playSfx]);

  const handleQuickAnalyze = useCallback(
    (file: VaultFile) => {
      playSfx('wake');
      void runCommand(`Analyze ${file.name} and summarize the key points briefly.`, [file]);
    },
    [playSfx, runCommand]
  );

  const stopScreenShare = useCallback(() => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (screenVideoRef.current) {
      screenVideoRef.current.srcObject = null;
    }
    screenSharingRef.current = false;
    setScreenSharing(false);
  }, []);

  const captureScreenFrame = useCallback((): VaultFile | null => {
    const video = screenVideoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return null;
    const maxSide = 1024;
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    const comma = dataUrl.indexOf(',');
    return {
      id: `screen-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: `screen-${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}.jpg`,
      size: Math.round((dataUrl.length * 3) / 4),
      mimeType: 'image/jpeg',
      kind: 'image',
      dataBase64: comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl,
      previewUrl: dataUrl,
      attached: true,
      addedAt: Date.now(),
    };
  }, []);

  const handleToggleScreenShare = useCallback(async () => {
    if (screenSharingRef.current) {
      stopScreenShare();
      playSfx('tick');
      appendLog('Screen share stopped.', 's');
      return;
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      appendLog(
        'Live screen sharing is not supported in this mobile browser or view. Tap Add Files to upload a screenshot instead.',
        's'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      screenStreamRef.current = stream;
      if (screenVideoRef.current) {
        screenVideoRef.current.srcObject = stream;
        await screenVideoRef.current.play().catch(() => {});
      }
      const track = stream.getVideoTracks()[0];
      if (track) {
        track.onended = () => {
          stopScreenShare();
          appendLog('Screen share ended.', 's');
        };
      }
      screenSharingRef.current = true;
      setScreenSharing(true);
      audioRef.current.flash = 0.8;
      playSfx('confirm');
      appendLog('Screen feed live. Ask Lumen about anything on your screen or tap Ask Screen.', 't');
    } catch {
      appendLog(
        'Screen sharing was cancelled or blocked by this browser view. Use Add Files to share a screenshot.',
        's'
      );
    }
  }, [appendLog, playSfx, stopScreenShare]);

  const handleCaptureScreen = useCallback(() => {
    const frame = captureScreenFrame();
    if (!frame) {
      appendLog('Screen frame not ready yet. Try again in a moment.', 's');
      return;
    }
    playSfx('confirm');
    audioRef.current.flash = 0.6;
    setVaultFiles((prev) => [frame, ...prev].slice(0, 12));
    appendLog(`Captured screen frame: ${frame.name}.`, 't');
  }, [appendLog, captureScreenFrame, playSfx]);

  const handleAskScreen = useCallback(() => {
    const frame = captureScreenFrame();
    if (!frame) {
      appendLog('Screen frame not ready yet. Try again in a moment.', 's');
      return;
    }
    playSfx('wake');
    void runCommand('Briefly describe what is on my screen right now and point out anything important or helpful.', [frame]);
  }, [appendLog, captureScreenFrame, playSfx, runCommand]);

  const attachedFiles = vaultFiles.filter((f) => f.attached).slice(0, 4);
  const activeModCount = modules.filter((m) => m.enabled).length;
  const perimeterEnabled = modules.find((m) => m.id === 'perimeter')?.enabled ?? false;
  const outputPct = powered ? 46 + activeModCount * 9 : 0;
  const stateDisplay = !powered
    ? 'Offline'
    : bootPhase
      ? 'Initializing'
      : hearingActive && coreState === 'standby'
        ? 'Hearing you'
        : STATE_LABELS[coreState];
  const brainLabel = aiConfigured ? 'Gemini' : 'Local';

  return (
    <div
      data-protocol={protocol}
      className="mx-auto flex max-w-[1280px] flex-col gap-3.5 px-4 pt-3.5 pb-7"
    >
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-lumen-line pb-2.5">
        <div className="flex items-baseline gap-3">
          <h1 className="m-0 font-display text-xl font-semibold leading-none tracking-[0.32em] text-lumen-cyan uppercase whitespace-nowrap shrink-0">
            Lumen
          </h1>
          <span className="hidden text-[11px] tracking-[0.14em] text-lumen-dim uppercase sm:inline">
            Assistant Core v2.0
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={powered}
            onClick={() => togglePower('Power toggled.')}
            className="lumen-chip"
          >
            Power
          </button>
          <button
            type="button"
            disabled={!powered || busy}
            onClick={() => {
              playSfx('wake');
              void runCommand('briefing');
            }}
            className="lumen-chip disabled:opacity-45"
          >
            Briefing
          </button>
          <PWAInstallButton />
        </div>

        <div className="flex items-baseline gap-3 tabular-nums">
          <small className="text-[11px] tracking-[0.1em] text-lumen-dim uppercase">
            {timeZone.replace(/_/g, ' ')}
          </small>
          <b className="font-display text-lg font-medium leading-none tracking-[0.08em] text-lumen-fg sm:text-[22px]">
            {clockText}
          </b>
          <small className="text-[11px] tracking-[0.1em] text-lumen-dim uppercase">
            {dateText}
          </small>
        </div>
      </header>

      {alertBanner ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 border border-lumen-amber bg-lumen-panel px-3.5 py-2 text-xs text-lumen-amber"
        >
          <span>{alertBanner}</span>
          <button
            type="button"
            onClick={() => setAlertBanner(null)}
            className="cursor-pointer font-display text-[10px] tracking-[0.14em] uppercase hover:opacity-80"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <main className="grid grid-cols-1 items-stretch gap-3.5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="order-2 flex flex-col gap-3.5 lg:order-1">
          <TelemetryPanel
            vitals={vitals}
            timers={timers}
            nowMs={nowMs}
            powered={powered}
            protocol={protocol}
            onRemoveTimer={(id) => {
              playSfx('tick');
              setTimers((prev) => prev.filter((t) => t.id !== id));
            }}
          />
          <WatchersPanel
            watchers={watchers}
            powered={powered}
            notifPerm={notifPerm}
            onEnableNotifications={() => {
              void handleEnableNotifications();
            }}
            onTestNotification={handleTestNotification}
            onAddWatcher={handleAddWatcher}
            onToggleWatcher={handleToggleWatcher}
            onDeleteWatcher={handleDeleteWatcher}
          />
        </div>

        <section
          aria-label="Reactor core"
          className="order-1 flex min-w-0 flex-col lg:order-2"
        >
          <div className="lumen-panel flex flex-1 flex-col items-center justify-between gap-2.5">
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <h2 className="m-0 font-display text-[11px] font-medium leading-none tracking-[0.22em] text-lumen-cyan uppercase">
                Reactor core
              </h2>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-pressed={coreView === '2d'}
                  onClick={() => setCoreView('2d')}
                  className="lumen-chip px-2 py-1 text-[10px]"
                >
                  2D Core
                </button>
                <button
                  type="button"
                  aria-pressed={coreView === '3d'}
                  onClick={() => setCoreView('3d')}
                  className="lumen-chip px-2 py-1 text-[10px]"
                >
                  3D Holo
                </button>
              </div>
            </div>

            {coreView === '2d' ? (
              <ReactorCoreCanvas
                coreState={coreState}
                powered={powered}
                protocol={protocol}
                bootPhase={bootPhase}
                audioRef={audioRef}
                onTap={stopSpeaking}
                onFrameSample={sampleAudioFrame}
              />
            ) : (
              <HoloViewport
                protocol={protocol}
                powered={powered}
                audioRef={audioRef}
                expanded={false}
                onToggleExpand={() => setHoloExpanded(true)}
                onFrameSample={sampleAudioFrame}
              />
            )}

            <div className="text-center font-display text-[15px] font-medium leading-none tracking-[0.4em] text-lumen-fg uppercase indent-[0.4em]">
              {stateDisplay}
            </div>

            <div className="flex flex-wrap justify-center gap-x-5 gap-y-1.5 text-[11px] tracking-[0.14em] text-lumen-dim uppercase tabular-nums">
              <span>
                Output <b className="font-medium text-lumen-cyan">{outputPct}%</b>
              </span>
              <span>
                Latency <b className="font-medium text-lumen-cyan">{latencyMs} ms</b>
              </span>
              <span>
                Brain <b className="font-medium text-lumen-cyan">{brainLabel}</b>
              </span>
              <span>
                Voice{' '}
                <b className="font-medium text-lumen-cyan">
                  {liveVoice.status === 'connected' ? 'Live' : micOn ? 'Cmd' : 'Idle'}
                </b>
              </span>
            </div>

            <div
              role="group"
              aria-label="Operating protocol"
              className="mt-1 flex flex-wrap justify-center gap-1.5"
            >
              {PROTOCOLS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={!powered}
                  aria-pressed={protocol === p.id}
                  onClick={() => applyProtocol(p.id, true)}
                  className="lumen-chip px-2.5 py-1.5 text-[10px] disabled:opacity-40"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        <div className="order-3 flex flex-col gap-3.5">
          <ModulesPanel
            modules={modules}
            notes={notes}
            powered={powered}
            onToggleModule={handleToggleModule}
            onDeleteNote={(index) => {
              playSfx('tick');
              saveNotes(notes.filter((_, i) => i !== index));
            }}
          />
          <div
            className={`lumen-dimmable transition-[opacity,filter] duration-500 ${
              powered ? 'opacity-100' : 'pointer-events-none opacity-25 grayscale'
            }`}
          >
            <PerimeterRadar
              enabled={perimeterEnabled}
              powered={powered}
              protocol={protocol}
              onPing={() => {
                playSfx('ping');
                appendLog('Perimeter sonar ping sent. 4/4 simulated nodes responsive.', 't');
              }}
            />
          </div>
        </div>
      </main>

      <WorkspacePanel
        powered={powered}
        onLog={appendLog}
        onRequestConfirm={(action) => setConfirmAction(action)}
        onCloseConfirm={() => setConfirmAction(null)}
        onSummaryChange={handleWorkspaceSummaryChange}
      />

      <DeviceVaultPanel
        files={vaultFiles}
        deviceStatus={deviceStatus}
        powered={powered}
        screenSharing={screenSharing}
        screenVideoRef={screenVideoRef}
        onAddFiles={(list) => {
          void handleAddFiles(list);
        }}
        onToggleAttach={(id) => {
          playSfx('tick');
          setVaultFiles((prev) =>
            prev.map((f) => (f.id === id ? { ...f, attached: !f.attached } : f))
          );
        }}
        onRemoveFile={handleRemoveFile}
        onClearFiles={handleClearFiles}
        onToggleScreenShare={() => {
          void handleToggleScreenShare();
        }}
        onCaptureScreen={handleCaptureScreen}
        onAskScreen={handleAskScreen}
        onOpenFolder={() => {
          void handleOpenFolder();
        }}
        onPasteClipboard={() => {
          void handlePasteClipboard();
        }}
        onRequestLocation={handleRequestLocation}
        onExportNotes={() => {
          void handleExportNotes();
        }}
        onQuickAnalyze={handleQuickAnalyze}
      />

      <CommandConsole
        logs={logs}
        inputValue={inputValue}
        heardText={heardText}
        powered={powered}
        busy={busy}
        micOn={micOn}
        speakOn={speakOn}
        sfxOn={sfxOn}
        liveStatus={liveVoice.status}
        liveVoice={liveVoice.voice}
        liveUserLine={liveVoice.liveUserLine}
        liveAiLine={liveVoice.liveAiLine}
        attachedFiles={attachedFiles}
        meterBarRef={meterBarRef}
        onInputChange={setInputValue}
        onInputFocus={() => {
          inputFocusedRef.current = true;
          if (powered && !busy && speakCountRef.current === 0) {
            setCoreState('listening');
          }
        }}
        onInputBlur={() => {
          inputFocusedRef.current = false;
          if (powered && !busy && speakCountRef.current === 0) {
            setCoreState('standby');
          }
        }}
        onSubmit={(raw) => {
          void runCommand(raw);
        }}
        onBriefing={() => {
          playSfx('wake');
          void runCommand('briefing');
        }}
        onDetachFile={(id) => {
          playSfx('tick');
          setVaultFiles((prev) =>
            prev.map((f) => (f.id === id ? { ...f, attached: false } : f))
          );
        }}
        onToggleMic={() => {
          void handleToggleMic();
        }}
        onToggleSpeak={handleToggleSpeak}
        onToggleSfx={handleToggleSfx}
        onToggleLiveVoice={handleToggleLiveVoice}
        onLiveVoiceChange={liveVoice.setVoice}
      />

      {holoExpanded ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Expanded 3D Holographic Viewport"
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/85 p-4"
        >
          <div className="w-full max-w-4xl">
            <HoloViewport
              protocol={protocol}
              powered={powered}
              audioRef={audioRef}
              expanded
              onToggleExpand={() => setHoloExpanded(false)}
            />
          </div>
        </div>
      ) : null}

      <ConfirmActionModal
        action={confirmAction}
        onCancel={() => setConfirmAction(null)}
      />

      <OfflineIndicator />
    </div>
  );
}
