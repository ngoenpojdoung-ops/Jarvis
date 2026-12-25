import { useState } from 'react';
import { Bell, BellRing, Plus, Trash2 } from 'lucide-react';
import type { NotifPermissionState } from '../lib/notifications';
import type { WatcherItem, WatcherKind } from '../types/lumen';

interface WatchersPanelProps {
  watchers: WatcherItem[];
  powered: boolean;
  notifPerm: NotifPermissionState;
  onEnableNotifications: () => void;
  onTestNotification: () => void;
  onAddWatcher: (watcher: Omit<WatcherItem, 'id'>) => void;
  onToggleWatcher: (id: string) => void;
  onDeleteWatcher: (id: string) => void;
}

export function WatchersPanel({
  watchers,
  powered,
  notifPerm,
  onEnableNotifications,
  onTestNotification,
  onAddWatcher,
  onToggleWatcher,
  onDeleteWatcher,
}: WatchersPanelProps) {
  const [kind, setKind] = useState<WatcherKind>('interval');
  const [label, setLabel] = useState('');
  const [timeHHMM, setTimeHHMM] = useState('08:30');
  const [intervalMin, setIntervalMin] = useState(45);
  const [threshold, setThreshold] = useState(20);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (kind === 'daily_briefing') {
      onAddWatcher({
        kind,
        label: label.trim() || `Daily briefing (${timeHHMM})`,
        enabled: true,
        timeHHMM,
      });
    } else if (kind === 'interval') {
      const mins = Math.max(1, Math.min(1440, Math.round(Number(intervalMin) || 30)));
      onAddWatcher({
        kind,
        label: label.trim() || `Check-in every ${mins}m`,
        enabled: true,
        intervalMin: mins,
        nextDueMs: Date.now() + mins * 60_000,
      });
    } else if (kind === 'battery_low') {
      const pct = Math.max(5, Math.min(95, Math.round(Number(threshold) || 20)));
      onAddWatcher({
        kind,
        label: label.trim() || `Battery below ${pct}%`,
        enabled: true,
        threshold: pct,
      });
    } else {
      const deg = Math.max(35, Math.min(62, Math.round(Number(threshold) || 55)));
      onAddWatcher({
        kind,
        label: label.trim() || `Core temp above ${deg}°C`,
        enabled: true,
        threshold: deg,
      });
    }
    setLabel('');
  };

  return (
    <section
      aria-label="Proactive briefings and alerts"
      className={`lumen-panel lumen-dimmable flex flex-col gap-2.5 transition-[opacity,filter] duration-500 ${
        powered ? 'opacity-100' : 'pointer-events-none opacity-25 grayscale'
      }`}
    >
      <h2 className="flex items-baseline justify-between gap-2 font-display text-[11px] font-medium leading-none tracking-[0.22em] text-lumen-cyan uppercase">
        <span className="inline-flex items-center gap-1.5">
          <Bell className="h-3.5 w-3.5" />
          Watchers &amp; Alerts
        </span>
        <em className="font-mono text-[10px] font-normal not-italic tracking-[0.08em] text-lumen-dim normal-case">
          {notifPerm === 'granted' ? 'system alerts on' : 'in-app alerts'}
        </em>
      </h2>

      <div className="flex flex-wrap items-center justify-between gap-2 border border-lumen-line bg-lumen-bg/45 px-2.5 py-2 text-[11px]">
        <span className="min-w-0 flex-1 text-lumen-dim">
          {notifPerm === 'granted'
            ? 'Phone/desktop notifications active for timers & watchers.'
            : notifPerm === 'denied'
              ? 'Notifications blocked in browser settings. Enable them to receive background alerts.'
              : notifPerm === 'unsupported'
                ? 'System notifications are unavailable in this browser view.'
                : 'Enable system notifications so Lumen can alert you when minimized.'}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          {notifPerm === 'granted' ? (
            <button
              type="button"
              onClick={onTestNotification}
              className="lumen-chip inline-flex items-center gap-1 px-2.5 py-1.5 text-[10px]"
            >
              <BellRing className="h-3 w-3" />
              Test
            </button>
          ) : notifPerm !== 'unsupported' ? (
            <button
              type="button"
              onClick={onEnableNotifications}
              className="lumen-chip inline-flex items-center gap-1 px-2.5 py-1.5 text-[10px]"
            >
              <BellRing className="h-3 w-3" />
              Enable Alerts
            </button>
          ) : null}
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-2">
        <select
          value={kind}
          onChange={(e) => {
            const nextKind = e.target.value as WatcherKind;
            setKind(nextKind);
            if (nextKind === 'battery_low') setThreshold(20);
            if (nextKind === 'temp_high') setThreshold(55);
          }}
          aria-label="Watcher type"
          className="border border-lumen-line-hot bg-lumen-bg/75 px-2 py-1.5 text-xs text-lumen-fg outline-none focus:border-lumen-cyan"
        >
          <option value="interval">Interval reminder</option>
          <option value="daily_briefing">Daily briefing</option>
          <option value="battery_low">Battery alert</option>
          <option value="temp_high">Core temp alert</option>
        </select>

        {kind === 'daily_briefing' ? (
          <input
            type="time"
            value={timeHHMM}
            onChange={(e) => setTimeHHMM(e.target.value)}
            aria-label="Daily briefing time"
            className="border border-lumen-line-hot bg-lumen-bg/75 px-2 py-1.5 text-xs text-lumen-fg outline-none focus:border-lumen-cyan"
          />
        ) : kind === 'interval' ? (
          <label className="inline-flex items-center gap-1 text-[11px] text-lumen-dim">
            <input
              type="number"
              min={1}
              max={1440}
              value={intervalMin}
              onChange={(e) => setIntervalMin(Number(e.target.value))}
              aria-label="Interval minutes"
              className="w-16 border border-lumen-line-hot bg-lumen-bg/75 px-2 py-1.5 text-xs text-lumen-fg outline-none focus:border-lumen-cyan"
            />
            min
          </label>
        ) : (
          <label className="inline-flex items-center gap-1 text-[11px] text-lumen-dim">
            <input
              type="number"
              min={kind === 'battery_low' ? 5 : 35}
              max={kind === 'battery_low' ? 95 : 62}
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
              aria-label="Alert threshold"
              className="w-16 border border-lumen-line-hot bg-lumen-bg/75 px-2 py-1.5 text-xs text-lumen-fg outline-none focus:border-lumen-cyan"
            />
            {kind === 'battery_low' ? '%' : '°C'}
          </label>
        )}

        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Optional label (e.g. Hydrate)"
          className="min-w-[140px] flex-1 border border-lumen-line-hot bg-lumen-bg/75 px-2.5 py-1.5 text-xs text-lumen-fg outline-none focus:border-lumen-cyan"
        />

        <button
          type="submit"
          className="lumen-chip inline-flex items-center gap-1 px-3 py-1.5 text-[10px]"
        >
          <Plus className="h-3 w-3" />
          Add
        </button>
      </form>

      {watchers.length === 0 ? (
        <p className="text-xs text-lumen-dim">
          No watchers set. Add a daily briefing time, reminder interval, or battery/temp alert.
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {watchers.map((w) => (
            <li
              key={w.id}
              className="flex items-center justify-between gap-2 border border-lumen-line bg-lumen-bg/45 px-2.5 py-1.5 text-xs"
            >
              <div className="min-w-0">
                <div className={`truncate ${w.enabled ? 'text-lumen-fg' : 'text-lumen-dim line-through'}`}>
                  {w.label}
                </div>
                <div className="text-[10px] tracking-[0.06em] text-lumen-dim uppercase">
                  {w.kind === 'daily_briefing'
                    ? `Briefing at ${w.timeHHMM || '08:30'}`
                    : w.kind === 'interval'
                      ? `Every ${w.intervalMin || 30} min`
                      : w.kind === 'battery_low'
                        ? `Alert if battery < ${w.threshold ?? 20}%`
                        : `Alert if core temp > ${w.threshold ?? 55}°C`}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  role="switch"
                  aria-checked={w.enabled}
                  aria-label={`Toggle ${w.label}`}
                  onClick={() => onToggleWatcher(w.id)}
                  className="lumen-switch scale-75"
                />
                <button
                  type="button"
                  aria-label={`Delete ${w.label}`}
                  onClick={() => onDeleteWatcher(w.id)}
                  className="cursor-pointer p-1 text-lumen-dim transition-colors hover:text-lumen-err"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
