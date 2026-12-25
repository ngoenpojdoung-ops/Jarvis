import type { ModuleConfig, ProtocolMode, TimerItem, VitalData, VitalKey } from '../types/lumen';

/**
 * Safe recursive-descent arithmetic evaluator supporting +, -, *, /, parentheses, and decimals.
 */
function evaluateArithmetic(expression: string): number | null {
  const cleaned = expression.replace(/\s+/g, '');
  if (!cleaned || !/^[0-9+\-*/().]+$/.test(cleaned) || !/[+\-*/]/.test(cleaned)) {
    return null;
  }

  let pos = 0;

  function peek(): string {
    return cleaned[pos] ?? '';
  }

  function consume(): string {
    return cleaned[pos++] ?? '';
  }

  function parseExpression(): number {
    let value = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const rhs = parseTerm();
      value = op === '+' ? value + rhs : value - rhs;
    }
    return value;
  }

  function parseTerm(): number {
    let value = parseFactor();
    while (peek() === '*' || peek() === '/') {
      const op = consume();
      const rhs = parseFactor();
      if (op === '/') {
        if (rhs === 0) return NaN;
        value /= rhs;
      } else {
        value *= rhs;
      }
    }
    return value;
  }

  function parseFactor(): number {
    if (peek() === '+') {
      consume();
      return parseFactor();
    }
    if (peek() === '-') {
      consume();
      return -parseFactor();
    }
    if (peek() === '(') {
      consume();
      const val = parseExpression();
      if (peek() !== ')') return NaN;
      consume();
      return val;
    }
    const start = pos;
    while (/[0-9.]/.test(peek())) {
      consume();
    }
    if (pos === start) return NaN;
    const token = cleaned.slice(start, pos);
    if ((token.match(/\./g) ?? []).length > 1) return NaN;
    return Number(token);
  }

  const result = parseExpression();
  if (pos !== cleaned.length || !Number.isFinite(result)) {
    return null;
  }
  return Math.round(result * 1e10) / 1e10;
}

export function formatVitalValue(v: VitalData): string {
  const num = v.decimals > 0 ? v.value.toFixed(v.decimals) : String(Math.round(v.value));
  return `${num}${v.unit}`;
}

export interface LocalToolContext {
  clockText: string;
  timeZone: string;
  vitals: Record<VitalKey, VitalData>;
  modules: ModuleConfig[];
  timers: TimerItem[];
  notes: string[];
  addTimer: (label: string, durationMs: number) => void;
  clearTimers: () => void;
  addNote: (text: string) => void;
  clearNotes: () => void;
  setModuleEnabled: (id: string, enabled: boolean) => void;
  setProtocol: (mode: ProtocolMode) => void;
  clearLog: () => void;
}

export function runLocalTool(rawQuery: string, ctx: LocalToolContext): string[] | null {
  const q = rawQuery.trim();
  const low = q.toLowerCase();

  if (low === 'help') {
    return [
      "Local tools: 'set a timer for 2 minutes', 'cancel timers', 'note: buy milk', 'notes', 'clear notes', 'status', 'scan', 'diagnostics', 'briefing', 'protocol standard/focus/alert/stealth', 'time', 'date', '18 * 24', 'turn on/off archive index', 'clear', 'sleep'. Ask anything else for Gemini with live search and console control.",
    ];
  }

  const protoMatch = low.match(/^(?:protocol|mode)\s+(standard|focus|alert|stealth)$/) || low.match(/^(standard|focus|alert|stealth)\s+(?:protocol|mode)$/);
  if (protoMatch) {
    const mode = protoMatch[1] as ProtocolMode;
    ctx.setProtocol(mode);
    return [`${mode.charAt(0).toUpperCase() + mode.slice(1)} protocol engaged.`];
  }

  if (low === 'clear') {
    ctx.clearLog();
    return [];
  }

  if (low === 'time') {
    return [`It is ${ctx.clockText} in ${ctx.timeZone}.`];
  }

  if (low === 'date') {
    return [
      `Today is ${new Date().toLocaleDateString(undefined, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })}.`,
    ];
  }

  if (low === 'status') {
    const activeCount = ctx.modules.filter((m) => m.enabled).length;
    return [
      `All systems nominal. ${activeCount}/${ctx.modules.length} modules active. Compute ${formatVitalValue(ctx.vitals.cpu)}, memory ${formatVitalValue(ctx.vitals.mem)}, temp ${formatVitalValue(ctx.vitals.tmp)}.`,
    ];
  }

  if (low === 'scan') {
    return ['Scan complete. 12/12 simulated nodes responding. No anomalies.'];
  }

  if (low === 'diagnostics') {
    return [
      `Diagnostics nominal. Core temp ${formatVitalValue(ctx.vitals.tmp)}. ${ctx.timers.length} active timer${ctx.timers.length === 1 ? '' : 's'}, ${ctx.notes.length} note${ctx.notes.length === 1 ? '' : 's'} stored.`,
    ];
  }

  const timerMatch = low.match(/timer.*?(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)?\b/);
  if (timerMatch) {
    const n = Number(timerMatch[1]);
    if (Number.isFinite(n) && n > 0 && n <= 86400) {
      const unitChar = (timerMatch[2] || 's')[0];
      const seconds = unitChar === 'h' ? n * 3600 : unitChar === 'm' ? n * 60 : n;
      const unitLabel =
        unitChar === 'h' ? (n === 1 ? 'hour' : 'hours') : unitChar === 'm' ? (n === 1 ? 'minute' : 'minutes') : n === 1 ? 'second' : 'seconds';
      ctx.addTimer(`${n}${unitChar}`, seconds * 1000);
      return [`Timer set for ${n} ${unitLabel}.`];
    }
  }

  if (/^(cancel|clear)\s+timers?$/.test(low)) {
    ctx.clearTimers();
    return ['All timers cleared.'];
  }

  const noteMatch = q.match(/^(?:note|remember)[:\s]+(.+)$/i);
  if (noteMatch) {
    const content = noteMatch[1].trim();
    if (content) {
      ctx.addNote(content);
      return [`Saved to memory: ${content}`];
    }
  }

  if (low === 'notes') {
    return ctx.notes.length ? ctx.notes.map((n, i) => `${i + 1}. ${n}`) : ['No notes saved.'];
  }

  if (low === 'clear notes') {
    ctx.clearNotes();
    return ['Memory cleared.'];
  }

  const modMatch = low.match(/^(?:turn\s+)?(on|off|enable|disable)\s+(.+)$/);
  if (modMatch) {
    const shouldEnable = modMatch[1] === 'on' || modMatch[1] === 'enable';
    const target = modMatch[2].trim();
    const matched = ctx.modules.find((m) => m.name.toLowerCase().includes(target));
    if (matched) {
      ctx.setModuleEnabled(matched.id, shouldEnable);
      return [`${matched.name} ${shouldEnable ? 'enabled' : 'disabled'}.`];
    }
  }

  const mathResult = evaluateArithmetic(q);
  if (mathResult !== null) {
    return [`${q} = ${mathResult}`];
  }

  return null;
}
