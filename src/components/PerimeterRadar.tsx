import { useEffect, useRef, useState } from 'react';
import type { ProtocolMode } from '../types/lumen';

interface PerimeterRadarProps {
  enabled: boolean;
  powered: boolean;
  protocol: ProtocolMode;
  onPing: () => void;
}

const PROTOCOL_RGB: Record<ProtocolMode, string> = {
  standard: '90, 216, 255',
  focus: '94, 234, 212',
  alert: '255, 180, 84',
  stealth: '126, 163, 196',
};

interface ContactBlip {
  angle: number;
  dist: number;
  label: string;
  alpha: number;
}

export function PerimeterRadar({ enabled, powered, protocol, onPing }: PerimeterRadarProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const enabledRef = useRef(enabled);
  const poweredRef = useRef(powered);
  const protocolRef = useRef(protocol);
  const pulseRef = useRef(0);
  const [contacts, setContacts] = useState(4);

  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);
  useEffect(() => {
    poweredRef.current = powered;
  }, [powered]);
  useEffect(() => {
    protocolRef.current = protocol;
  }, [protocol]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const blips: ContactBlip[] = [
      { angle: 0.72, dist: 0.62, label: 'N-01', alpha: 0.35 },
      { angle: 2.15, dist: 0.44, label: 'N-04', alpha: 0.25 },
      { angle: 3.85, dist: 0.78, label: 'N-09', alpha: 0.4 },
      { angle: 5.2, dist: 0.52, label: 'N-12', alpha: 0.2 },
    ];
    setContacts(blips.length);

    let sweepAngle = 0;
    let last = 0;
    let rafId = 0;

    const fit = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = cv.clientWidth || 180;
      const h = cv.clientHeight || 130;
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const ro = new ResizeObserver(fit);
    ro.observe(cv);
    fit();

    const draw = (ts: number) => {
      const dt = last ? Math.min(0.05, (ts - last) / 1000) : 0.016;
      last = ts;

      const w = cv.clientWidth || 180;
      const h = cv.clientHeight || 130;
      const cx = w / 2;
      const cy = h / 2;
      const R = Math.min(w, h) * 0.44;
      const rgb = PROTOCOL_RGB[protocolRef.current];
      const active = poweredRef.current && enabledRef.current;

      ctx.clearRect(0, 0, w, h);

      // Concentric range rings
      ctx.lineWidth = 1;
      [0.33, 0.66, 1].forEach((frac) => {
        ctx.strokeStyle = `rgba(${rgb}, ${active ? 0.22 : 0.1})`;
        ctx.beginPath();
        ctx.arc(cx, cy, R * frac, 0, Math.PI * 2);
        ctx.stroke();
      });

      // Crosshairs
      ctx.strokeStyle = `rgba(${rgb}, ${active ? 0.18 : 0.08})`;
      ctx.beginPath();
      ctx.moveTo(cx - R, cy);
      ctx.lineTo(cx + R, cy);
      ctx.moveTo(cx, cy - R);
      ctx.lineTo(cx, cy + R);
      ctx.stroke();

      if (active) {
        if (!reduce) {
          const speed = protocolRef.current === 'alert' ? 2.4 : protocolRef.current === 'stealth' ? 0.65 : 1.35;
          sweepAngle = (sweepAngle + dt * speed) % (Math.PI * 2);
        }

        // Sweep wedge
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(sweepAngle);
        const wedge = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
        wedge.addColorStop(0, `rgba(${rgb}, 0.06)`);
        wedge.addColorStop(1, `rgba(${rgb}, 0.34)`);
        ctx.fillStyle = wedge;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, R, -0.45, 0);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = `rgba(${rgb}, 0.9)`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(R, 0);
        ctx.stroke();
        ctx.restore();
      }

      // Interactive sonar ping ring
      if (pulseRef.current > 0) {
        pulseRef.current = Math.max(0, pulseRef.current - dt * 1.4);
        const p = 1 - pulseRef.current;
        ctx.strokeStyle = `rgba(${rgb}, ${(pulseRef.current * 0.9).toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, R * p, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Simulated node blips
      blips.forEach((b) => {
        if (active && !reduce) {
          const diff = Math.abs(((sweepAngle - b.angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
          if (diff > Math.PI - 0.14) {
            b.alpha = 1;
          } else {
            b.alpha = Math.max(0.18, b.alpha - dt * 0.45);
          }
          if (pulseRef.current > 0.4) {
            b.alpha = Math.max(b.alpha, 0.85);
          }
        }
        const bx = cx + Math.cos(b.angle) * b.dist * R;
        const by = cy + Math.sin(b.angle) * b.dist * R;
        const a = active ? b.alpha : 0.12;
        ctx.fillStyle = `rgba(${rgb}, ${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(bx, by, active ? 2.6 : 2, 0, Math.PI * 2);
        ctx.fill();

        if (active && b.alpha > 0.52) {
          ctx.fillStyle = `rgba(${rgb}, ${(b.alpha * 0.85).toFixed(3)})`;
          ctx.font = '9px "IBM Plex Mono", monospace';
          ctx.fillText(b.label, bx + 5, by + 3);
        }
      });

      // Center origin marker
      ctx.fillStyle = `rgba(${rgb}, ${active ? 0.9 : 0.25})`;
      ctx.beginPath();
      ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
      ctx.fill();

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  const handleClick = () => {
    if (!powered || !enabled) return;
    pulseRef.current = 1;
    onPing();
  };

  return (
    <div className="lumen-panel">
      <h2 className="mb-2 flex items-baseline justify-between gap-2 font-display text-[11px] font-medium leading-none tracking-[0.22em] text-lumen-cyan uppercase">
        <span>Perimeter Sweep</span>
        <em className="font-mono text-[10px] font-normal not-italic tracking-[0.08em] text-lumen-dim normal-case tabular-nums">
          {enabled && powered ? `${contacts} nodes · click ping` : 'offline'}
        </em>
      </h2>
      <canvas
        ref={canvasRef}
        role="button"
        tabIndex={0}
        aria-label="Perimeter radar sweep — click to send ping pulse"
        onClick={handleClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleClick();
          }
        }}
        className={`block h-[132px] w-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-lumen-cyan ${
          enabled && powered ? 'cursor-crosshair' : 'cursor-default opacity-50'
        }`}
      />
    </div>
  );
}
