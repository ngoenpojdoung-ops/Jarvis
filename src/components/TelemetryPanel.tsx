import { useEffect, useRef } from 'react';
import { formatVitalValue } from '../lib/localTools';
import type { ProtocolMode, TimerItem, VitalData, VitalKey } from '../types/lumen';

const PROTOCOL_HEX: Record<ProtocolMode, string> = {
  standard: '#5ad8ff',
  focus: '#5eead4',
  alert: '#ffb454',
  stealth: '#7ea3c4',
};

interface SparklineProps {
  vital: VitalData;
  protocol: ProtocolMode;
}

function Sparkline({ vital, protocol }: SparklineProps) {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;

    const render = () => {
      const w = cv.clientWidth;
      const h = cv.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (cv.width !== targetW || cv.height !== targetH) {
        cv.width = targetW;
        cv.height = targetH;
      }
      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);

      const n = vital.history.length;
      if (n < 2) return;
      const pts: Array<[number, number]> = vital.history.map((val, i) => [
        (i / (n - 1)) * (w - 4) + 2,
        h - 3 - ((val - vital.lo) / (vital.hi - vital.lo)) * (h - 6),
      ]);

      const stroke = PROTOCOL_HEX[protocol];
      g.beginPath();
      pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
      g.strokeStyle = stroke;
      g.lineWidth = 1.5;
      g.stroke();

      const end = pts[n - 1];
      g.beginPath();
      g.arc(end[0], end[1], 2.5, 0, Math.PI * 2);
      g.fillStyle = vital.value > vital.warn ? '#ff6b6b' : stroke;
      g.fill();
    };

    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv);
    return () => ro.disconnect();
  }, [vital, protocol]);

  return <canvas ref={ref} className="col-span-2 block h-[30px] w-full" aria-hidden="true" />;
}

interface TelemetryPanelProps {
  vitals: Record<VitalKey, VitalData>;
  timers: TimerItem[];
  nowMs: number;
  powered: boolean;
  protocol: ProtocolMode;
  onRemoveTimer: (id: string) => void;
}

const VITAL_ORDER: VitalKey[] = ['cpu', 'mem', 'net', 'tmp'];

export function TelemetryPanel({
  vitals,
  timers,
  nowMs,
  powered,
  protocol,
  onRemoveTimer,
}: TelemetryPanelProps) {
  return (
    <section
      aria-label="Telemetry and active timers"
      className={`lumen-dimmable flex min-w-0 flex-col gap-3.5 transition-[opacity,filter] duration-500 ${
        powered ? 'opacity-100' : 'pointer-events-none opacity-25 grayscale'
      }`}
    >
      <div className="lumen-panel">
        <h2 className="mb-2.5 flex items-baseline justify-between gap-2 font-display text-[11px] font-medium leading-none tracking-[0.22em] text-lumen-cyan uppercase">
          <span>Telemetry</span>
          <em className="font-mono text-[10px] font-normal not-italic tracking-[0.08em] text-lumen-dim normal-case">
            simulated
          </em>
        </h2>

        {VITAL_ORDER.map((key, idx) => {
          const v = vitals[key];
          const isWarn = v.value > v.warn;
          return (
            <div
              key={key}
              className={`grid grid-cols-[1fr_auto] gap-x-2.5 gap-y-1 py-2 ${
                idx > 0 ? 'border-t border-dashed border-lumen-line' : 'pt-0'
              }`}
            >
              <span className="self-center text-[11px] tracking-[0.12em] text-lumen-dim uppercase">
                {v.label}
              </span>
              <span
                className={`text-right font-display text-base font-medium leading-none tabular-nums ${
                  isWarn ? 'text-lumen-amber' : 'text-lumen-fg'
                }`}
              >
                {formatVitalValue(v)}
                {isWarn ? (
                  <span className="ml-1.5 font-mono text-[10px] font-normal tracking-wider uppercase">
                    high
                  </span>
                ) : null}
              </span>
              <Sparkline vital={v} protocol={protocol} />
            </div>
          );
        })}
      </div>

      <div className="lumen-panel">
        <h2 className="mb-2.5 flex items-baseline justify-between gap-2 font-display text-[11px] font-medium leading-none tracking-[0.22em] text-lumen-cyan uppercase">
          <span>Active Timers</span>
          <em className="font-mono text-[10px] font-normal not-italic tracking-[0.08em] text-lumen-dim normal-case tabular-nums">
            {timers.length} running
          </em>
        </h2>

        <ul className="lumen-scroll flex max-h-[150px] flex-col gap-1.5 overflow-y-auto">
          {timers.length === 0 ? (
            <li className="flex items-center justify-center border border-dashed border-lumen-line bg-lumen-bg/45 px-2.5 py-2 text-xs text-lumen-dim">
              No active timers
            </li>
          ) : (
            timers.map((t) => {
              const remaining = Math.max(0, Math.ceil((t.end - nowMs) / 1000));
              return (
                <li
                  key={t.id}
                  className="flex items-center justify-between gap-2 border border-lumen-line bg-lumen-bg/45 px-2.5 py-1.5 text-xs"
                >
                  <span className="truncate text-lumen-fg">{t.label}</span>
                  <div className="flex shrink-0 items-center gap-2">
                    <b className="font-medium text-lumen-cyan tabular-nums">{remaining}s</b>
                    <button
                      type="button"
                      onClick={() => onRemoveTimer(t.id)}
                      aria-label={`Cancel ${t.label} timer`}
                      className="lumen-chip px-2 py-1 text-[10px]"
                    >
                      ×
                    </button>
                  </div>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </section>
  );
}
