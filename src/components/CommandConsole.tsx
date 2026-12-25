import { useEffect, useRef } from 'react';
import type { LiveVoiceName, LiveVoiceStatus, LogEntry, VaultFile } from '../types/lumen';

interface CommandConsoleProps {
  logs: LogEntry[];
  inputValue: string;
  heardText: string;
  powered: boolean;
  busy: boolean;
  micOn: boolean;
  speakOn: boolean;
  sfxOn: boolean;
  liveStatus: LiveVoiceStatus;
  liveVoice: LiveVoiceName;
  liveUserLine: string;
  liveAiLine: string;
  attachedFiles: VaultFile[];
  meterBarRef: React.RefObject<HTMLDivElement | null>;
  onInputChange: (val: string) => void;
  onInputFocus: () => void;
  onInputBlur: () => void;
  onSubmit: (raw: string) => void;
  onBriefing: () => void;
  onDetachFile: (id: string) => void;
  onToggleMic: () => void;
  onToggleSpeak: () => void;
  onToggleSfx: () => void;
  onToggleLiveVoice: () => void;
  onLiveVoiceChange: (voice: LiveVoiceName) => void;
}

const QUICK_COMMANDS = [
  { label: 'Status', command: 'status' },
  { label: 'Scan', command: 'scan' },
  { label: 'Diagnostics', command: 'diagnostics' },
  { label: '10s Timer', command: 'set a timer for 10 seconds' },
  { label: 'Help', command: 'help' },
] as const;

export function CommandConsole({
  logs,
  inputValue,
  heardText,
  powered,
  busy,
  micOn,
  speakOn,
  sfxOn,
  liveStatus,
  liveVoice,
  liveUserLine,
  liveAiLine,
  attachedFiles,
  meterBarRef,
  onInputChange,
  onInputFocus,
  onInputBlur,
  onSubmit,
  onBriefing,
  onDetachFile,
  onToggleMic,
  onToggleSpeak,
  onToggleSfx,
  onToggleLiveVoice,
  onLiveVoiceChange,
}: CommandConsoleProps) {
  const logRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = logRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [logs]);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const val = inputValue.trim();
    if (!val) return;
    onInputChange('');
    onSubmit(val);
  };

  return (
    <section
      aria-label="Command console"
      className={`lumen-panel lumen-dimmable flex flex-col gap-2.5 transition-[opacity,filter] duration-500 ${
        powered ? 'opacity-100' : 'pointer-events-none opacity-25 grayscale'
      }`}
    >
      <h2 className="flex items-baseline justify-between gap-2 font-display text-[11px] font-medium leading-none tracking-[0.22em] text-lumen-cyan uppercase">
        <span>Console</span>
        <em className="font-mono text-[10px] font-normal not-italic tracking-[0.08em] text-lumen-dim normal-case">
          tools + live search + voice
        </em>
      </h2>

      <div
        ref={logRef}
        role="log"
        aria-live="polite"
        className="lumen-scroll flex h-[210px] flex-col gap-1.5 overflow-y-auto pr-1.5"
      >
        {logs.map((entry) => (
          <div key={entry.id} className="break-words text-[13px]">
            {entry.kind === 'u' ? (
              <span className="text-lumen-dim">
                <span className="mr-1 text-lumen-cyan-dim">&gt;</span>
                {entry.text}
              </span>
            ) : entry.kind === 'a' ? (
              <div>
                <span className="text-lumen-fg">
                  <span className="mr-2 font-medium text-lumen-cyan">L</span>
                  {entry.text}
                </span>
                {entry.sources && entry.sources.length > 0 ? (
                  <div className="mt-1 ml-5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-lumen-dim">
                    {entry.sources.map((src) => {
                      let label = src.title?.trim() || '';
                      if (!label) {
                        try {
                          label = new URL(src.url).hostname.replace(/^www\./, '');
                        } catch {
                          label = 'Source';
                        }
                      }
                      return (
                        <a
                          key={src.url}
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline decoration-lumen-line-hot underline-offset-2 transition-colors hover:text-lumen-cyan"
                        >
                          {label}
                        </a>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ) : entry.kind === 't' ? (
              <span className="text-xs text-lumen-ok">
                <span className="mr-1.5">⚙</span>
                {entry.text}
              </span>
            ) : entry.kind === 'e' ? (
              <span className="text-xs text-lumen-err">{entry.text}</span>
            ) : (
              <span className="text-xs text-lumen-dim">{entry.text}</span>
            )}
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onBriefing}
          className="lumen-chip disabled:opacity-50"
        >
          Briefing
        </button>

        {QUICK_COMMANDS.map((item) => (
          <button
            key={item.command}
            type="button"
            disabled={busy}
            onClick={() => onSubmit(item.command)}
            className="lumen-chip disabled:opacity-50"
          >
            {item.label}
          </button>
        ))}

        <button
          type="button"
          aria-pressed={liveStatus === 'connected' || liveStatus === 'connecting'}
          onClick={onToggleLiveVoice}
          className="lumen-chip"
        >
          {liveStatus === 'connecting'
            ? 'Live: Connecting'
            : liveStatus === 'connected'
              ? 'Live: On'
              : 'Live Voice'}
        </button>

        <select
          value={liveVoice}
          aria-label="Live voice preset"
          disabled={liveStatus === 'connected' || liveStatus === 'connecting'}
          onChange={(e) => onLiveVoiceChange(e.target.value as LiveVoiceName)}
          className="border border-lumen-line-hot bg-lumen-bg/75 px-2 py-1.5 font-mono text-[11px] text-lumen-cyan outline-none focus:border-lumen-cyan disabled:opacity-50"
        >
          <option value="Charon">Charon</option>
          <option value="Puck">Puck</option>
          <option value="Zephyr">Zephyr</option>
          <option value="Kore">Kore</option>
        </select>

        <button
          type="button"
          aria-pressed={micOn}
          onClick={onToggleMic}
          className="lumen-chip"
        >
          {micOn ? 'Voice Off' : 'Voice On'}
        </button>

        <button
          type="button"
          aria-pressed={speakOn}
          onClick={onToggleSpeak}
          className="lumen-chip"
        >
          Speech: {speakOn ? 'On' : 'Off'}
        </button>

        <button
          type="button"
          aria-pressed={sfxOn}
          onClick={onToggleSfx}
          className="lumen-chip"
        >
          SFX: {sfxOn ? 'On' : 'Off'}
        </button>

        <div className="relative h-1.5 min-w-[60px] flex-1 basis-[72px] overflow-hidden bg-lumen-line" aria-hidden="true">
          <div
            ref={meterBarRef}
            className="lumen-meter-bar"
            style={{ transform: 'scaleX(0)' }}
          />
        </div>
      </div>

      {heardText ? (
        <div aria-live="polite" className="min-h-[1.25em] text-xs text-lumen-cyan">
          {heardText}
        </div>
      ) : null}

      {liveUserLine || liveAiLine ? (
        <div aria-live="polite" className="flex flex-col gap-0.5 border border-lumen-line bg-lumen-bg/55 px-2.5 py-1.5 text-xs">
          {liveUserLine ? <div className="text-lumen-dim">You: {liveUserLine}</div> : null}
          {liveAiLine ? <div className="text-lumen-cyan">Lumen: {liveAiLine}</div> : null}
        </div>
      ) : null}

      {attachedFiles.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-lumen-dim uppercase tracking-[0.1em]">Attached:</span>
          {attachedFiles.map((f) => (
            <span
              key={f.id}
              className="inline-flex items-center gap-1.5 border border-lumen-line-hot bg-lumen-bg/60 px-2 py-0.5 text-lumen-fg"
            >
              <span className="max-w-[160px] truncate">{f.name}</span>
              <button
                type="button"
                aria-label={`Detach ${f.name}`}
                onClick={() => onDetachFile(f.id)}
                className="cursor-pointer text-lumen-dim transition-colors hover:text-lumen-cyan"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      ) : null}

      <form
        autoComplete="off"
        onSubmit={handleFormSubmit}
        className="flex items-center gap-2 border border-lumen-line-hot bg-lumen-bg/65 p-1 pl-3 transition-shadow focus-within:border-lumen-cyan focus-within:shadow-[0_0_14px_rgba(var(--accent-rgb),0.22)]"
      >
        <label htmlFor="cmd" className="font-medium text-lumen-cyan">
          &gt;
        </label>
        <input
          id="cmd"
          type="text"
          value={inputValue}
          onChange={(e) => onInputChange(e.target.value)}
          onFocus={onInputFocus}
          onBlur={onInputBlur}
          placeholder={
            attachedFiles.length > 0
              ? 'Ask about the attached files, e.g. "Summarize this" or "What is in this photo?"'
              : "Say 'Jarvis, switch to alert mode', 'set a 2 min tea timer', or ask live web questions"
          }
          className="min-w-0 flex-1 bg-transparent px-1 py-2 font-mono text-sm text-lumen-fg outline-none placeholder:text-lumen-dim"
        />
        <button
          type="submit"
          disabled={busy || !inputValue.trim()}
          className="cursor-pointer bg-lumen-cyan px-4 py-2.5 font-display text-[11px] font-semibold leading-none tracking-[0.2em] text-lumen-bg uppercase whitespace-nowrap shrink-0 transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          Send
        </button>
      </form>
    </section>
  );
}
