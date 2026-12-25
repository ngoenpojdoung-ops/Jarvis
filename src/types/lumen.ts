export type CoreState = 'standby' | 'listening' | 'working' | 'speaking';

export type ProtocolMode = 'standard' | 'focus' | 'alert' | 'stealth';

export type LogKind = 'u' | 'a' | 's' | 't' | 'e';

export interface LogSource {
  url: string;
  title?: string;
}

export interface LogEntry {
  id: string;
  text: string;
  kind: LogKind;
  sources?: LogSource[];
}

export type VitalKey = 'cpu' | 'mem' | 'net' | 'tmp';

export interface VitalData {
  key: VitalKey;
  label: string;
  value: number;
  lo: number;
  hi: number;
  warn: number;
  unit: string;
  decimals: number;
  history: number[];
}

export interface TimerItem {
  id: string;
  label: string;
  end: number;
}

export interface ModuleConfig {
  id: string;
  name: string;
  sub: string;
  enabled: boolean;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export type ConsoleAction =
  | { type: 'set_timer'; label: string; seconds: number }
  | { type: 'clear_timers' }
  | { type: 'save_note'; text: string }
  | { type: 'clear_notes' }
  | { type: 'toggle_module'; moduleId: 'perimeter' | 'power' | 'comms' | 'archive'; enabled: boolean }
  | { type: 'set_protocol'; mode: ProtocolMode }
  | { type: 'run_diagnostics' };

export type VaultFileKind = 'image' | 'pdf' | 'audio' | 'text';

export interface VaultFile {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  kind: VaultFileKind;
  dataBase64?: string;
  textContent?: string;
  previewUrl?: string;
  attached: boolean;
  addedAt: number;
}

export interface DeviceStatus {
  online: boolean;
  connectionType?: string;
  downlinkMbps?: number;
  batteryPct?: number;
  batteryCharging?: boolean;
  locationLabel?: string;
  coords?: { latitude: number; longitude: number };
}

export interface AudioRefs {
  on: boolean;
  level: number;
  bins: number[];
  flash: number;
}

export type LiveVoiceName = 'Charon' | 'Puck' | 'Zephyr' | 'Kore';

export type LiveVoiceStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export type WatcherKind = 'daily_briefing' | 'interval' | 'battery_low' | 'temp_high';

export interface WatcherItem {
  id: string;
  kind: WatcherKind;
  label: string;
  enabled: boolean;
  /** HH:MM local time for daily_briefing */
  timeHHMM?: string;
  /** Interval in minutes for interval reminders */
  intervalMin?: number;
  /** Numeric threshold for battery_low (%) or temp_high (°C) */
  threshold?: number;
  /** Timestamp or YYYY-MM-DD key when it last fired */
  lastFired?: string;
  nextDueMs?: number;
}

export interface WorkspaceSummary {
  connected: boolean;
  email?: string;
  eventCount: number;
  nextEventTitle?: string;
  nextEventTime?: string;
  unreadMailCount: number;
  latestMailSubject?: string;
  openTaskCount: number;
  topTaskTitle?: string;
  driveFileCount: number;
}

export interface PendingConfirmAction {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
}
