import { useEffect, useRef } from 'react';
import type { AudioRefs, CoreState, ProtocolMode } from '../types/lumen';

interface ReactorCoreCanvasProps {
  coreState: CoreState;
  powered: boolean;
  protocol: ProtocolMode;
  bootPhase: string | null;
  audioRef: React.MutableRefObject<AudioRefs>;
  onTap: () => void;
  onFrameSample?: (nowMs: number) => void;
}

const PROTOCOL_PALETTE: Record<
  ProtocolMode,
  {
    core: string;
    dim: string;
    line: string;
    softRgb: string;
    coreRgb: string;
  }
> = {
  standard: {
    core: '#5ad8ff',
    dim: '#2b7f9e',
    line: '#2a6f98',
    softRgb: '160,232,255',
    coreRgb: '90,216,255',
  },
  focus: {
    core: '#5eead4',
    dim: '#258074',
    line: '#248a82',
    softRgb: '182,255,242',
    coreRgb: '94,234,212',
  },
  alert: {
    core: '#ffb454',
    dim: '#9e5f1c',
    line: '#a35a24',
    softRgb: '255,217,158',
    coreRgb: '255,180,84',
  },
  stealth: {
    core: '#7ea3c4',
    dim: '#3d566d',
    line: '#355069',
    softRgb: '173,200,224',
    coreRgb: '126,163,196',
  },
};

const RINGS: Array<{
  r: number;
  w: number;
  dash: number[];
  dir: number;
  s: number;
  col: 'core' | 'dim' | 'line';
}> = [
  { r: 0.93, w: 1, dash: [2, 7], dir: 1, s: 0.05, col: 'line' },
  { r: 0.85, w: 6, dash: [90, 40, 30, 60], dir: -1, s: 0.12, col: 'core' },
  { r: 0.74, w: 1.5, dash: [4, 4], dir: 1, s: 0.18, col: 'dim' },
  { r: 0.64, w: 10, dash: [130, 60, 20, 80], dir: 1, s: 0.16, col: 'dim' },
  { r: 0.53, w: 2, dash: [1, 0], dir: -1, s: 0.3, col: 'core' },
  { r: 0.42, w: 5, dash: [60, 30], dir: -1, s: 0.42, col: 'core' },
];

const SPEEDS: Record<CoreState, number> = {
  standby: 1,
  listening: 1.9,
  working: 5.2,
  speaking: 2.8,
};

const PROTOCOL_SPEED_MULT: Record<ProtocolMode, number> = {
  standard: 1,
  focus: 1.25,
  alert: 1.85,
  stealth: 0.55,
};

export function ReactorCoreCanvas({
  coreState,
  powered,
  protocol,
  bootPhase,
  audioRef,
  onTap,
  onFrameSample,
}: ReactorCoreCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<CoreState>(coreState);
  const poweredRef = useRef<boolean>(powered);
  const protocolRef = useRef<ProtocolMode>(protocol);
  const onFrameRef = useRef(onFrameSample);

  useEffect(() => {
    stateRef.current = coreState;
  }, [coreState]);

  useEffect(() => {
    poweredRef.current = powered;
  }, [powered]);

  useEffect(() => {
    protocolRef.current = protocol;
  }, [protocol]);

  useEffect(() => {
    onFrameRef.current = onFrameSample;
  }, [onFrameSample]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const cg = cv.getContext('2d');
    if (!cg) return;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const particles = Array.from({ length: 42 }, () => ({
      a: Math.random() * Math.PI * 2,
      r: 0.3 + Math.random() * 0.6,
      v: (0.06 + Math.random() * 0.24) * (Math.random() < 0.5 ? -1 : 1),
      z: 0.7 + Math.random() * 1.3,
    }));

    let size = 0;
    let dpr = 1;
    let phase = 0;
    let vel = 1;
    let pulse = 0;
    let last = 0;
    let pwr = poweredRef.current ? 1 : 0.05;
    let rafId = 0;

    const fit = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      size = cv.clientWidth || 320;
      cv.width = Math.round(size * dpr);
      cv.height = Math.round(size * dpr);
    };

    const ro = new ResizeObserver(fit);
    ro.observe(cv);
    fit();

    const draw = (ts: number) => {
      const dt = last ? Math.min(0.05, (ts - last) / 1000) : 0.016;
      last = ts;

      if (onFrameRef.current) {
        onFrameRef.current(ts);
      }

      const audio = audioRef.current;
      const ptarget = poweredRef.current ? 1 : 0.05;
      pwr += (ptarget - pwr) * Math.min(1, dt * 2.5);
      audio.flash = Math.max(0, audio.flash - dt * 1.6);

      cv.style.opacity = (0.2 + 0.8 * pwr).toFixed(3);

      const st = stateRef.current;
      const proto = protocolRef.current;
      const pal = PROTOCOL_PALETTE[proto];
      const voice = (audio.on ? audio.level : 0) * pwr;
      const speedMult = PROTOCOL_SPEED_MULT[proto];
      const tgt = ((reduce ? 0 : SPEEDS[st] * speedMult) + voice * 7) * pwr;
      vel += (tgt - vel) * Math.min(1, dt * 3);
      phase += dt * vel;
      pulse += dt * (st === 'working' ? 7 : st === 'speaking' ? 4.5 : proto === 'alert' ? 3.2 : 1.6);

      const S = size * dpr;
      const cx = S / 2;
      const cy = S / 2;
      const R = (S / 2) * 0.96;

      cg.setTransform(1, 0, 0, 1, 0, 0);
      cg.clearRect(0, 0, S, S);

      const amp =
        Math.min(1, (0.5 + 0.5 * Math.sin(pulse)) * (1 - voice * 0.4) + voice * 0.8) *
        (0.12 + 0.88 * pwr);

      const gl = cg.createRadialGradient(cx, cy, 0, cx, cy, R * 0.54);
      gl.addColorStop(0, `rgba(${pal.softRgb},${0.5 + amp * 0.28})`);
      gl.addColorStop(0.4, `rgba(${pal.coreRgb},${0.18 + amp * 0.1})`);
      gl.addColorStop(1, `rgba(${pal.coreRgb},0)`);
      cg.fillStyle = gl;
      cg.beginPath();
      cg.arc(cx, cy, R * 0.54, 0, Math.PI * 2);
      cg.fill();

      // Azimuth compass degree ticks around outer perimeter
      cg.save();
      cg.translate(cx, cy);
      for (let t = 0; t < 72; t++) {
        const ang = (t / 72) * Math.PI * 2;
        const major = t % 6 === 0;
        const r0 = R * (major ? 0.96 : 0.975);
        const r1 = R * 0.995;
        cg.strokeStyle = major ? pal.core : pal.line;
        cg.globalAlpha = (major ? 0.6 : 0.3) * pwr;
        cg.lineWidth = (major ? 1.5 : 1) * dpr;
        cg.beginPath();
        cg.moveTo(Math.cos(ang) * r0, Math.sin(ang) * r0);
        cg.lineTo(Math.cos(ang) * r1, Math.sin(ang) * r1);
        cg.stroke();
      }
      cg.restore();
      cg.globalAlpha = 1;

      // Rotating cardinal targeting reticle brackets
      cg.save();
      cg.translate(cx, cy);
      cg.rotate(-phase * 0.08);
      cg.strokeStyle = pal.core;
      cg.globalAlpha = 0.5 * pwr;
      cg.lineWidth = 2 * dpr;
      for (let k = 0; k < 4; k++) {
        const a = k * (Math.PI / 2);
        cg.beginPath();
        cg.arc(0, 0, R * 0.785, a - 0.11, a + 0.11);
        cg.stroke();
      }
      cg.restore();
      cg.globalAlpha = 1;

      // Active scanner sweep arc while processing
      if (st === 'working' && pwr > 0.3 && !reduce) {
        cg.save();
        cg.translate(cx, cy);
        cg.rotate(phase * 1.45);
        const sweep = cg.createRadialGradient(0, 0, R * 0.25, 0, 0, R * 0.9);
        sweep.addColorStop(0, `rgba(${pal.coreRgb},0)`);
        sweep.addColorStop(1, `rgba(${pal.coreRgb},0.22)`);
        cg.fillStyle = sweep;
        cg.beginPath();
        cg.moveTo(0, 0);
        cg.arc(0, 0, R * 0.9, -0.35, 0);
        cg.closePath();
        cg.fill();
        cg.restore();
      }

      if (audio.flash > 0) {
        cg.strokeStyle = '#cfe8f5';
        cg.globalAlpha = audio.flash * 0.85;
        cg.lineWidth = 3 * dpr;
        cg.beginPath();
        cg.arc(cx, cy, R * (0.28 + (1 - audio.flash) * 0.7), 0, Math.PI * 2);
        cg.stroke();
        cg.globalAlpha = 1;
      }

      if (audio.on && pwr > 0.3) {
        cg.save();
        cg.translate(cx, cy);
        cg.rotate(-Math.PI / 2);
        for (let b = 0; b < 64; b++) {
          const ang = (b / 64) * Math.PI * 2;
          const m = b < 32 ? b : 63 - b;
          const v = audio.bins[Math.min(63, m * 2)] ?? 0;
          const r0 = R * 0.33;
          const r1 = r0 + 4 * dpr + v * R * 0.2;
          cg.strokeStyle = v > 0.6 ? '#cfe8f5' : pal.core;
          cg.globalAlpha = 0.45 + v * 0.55;
          cg.lineWidth = Math.max(2, S / 200);
          cg.beginPath();
          cg.moveTo(Math.cos(ang) * r0, Math.sin(ang) * r0);
          cg.lineTo(Math.cos(ang) * r1, Math.sin(ang) * r1);
          cg.stroke();
        }
        cg.restore();
        cg.globalAlpha = 1;
      }

      for (const rg of RINGS) {
        cg.save();
        cg.translate(cx, cy);
        cg.rotate(phase * rg.s * rg.dir * 2);
        cg.strokeStyle = pal[rg.col];
        cg.lineWidth = rg.w * dpr;
        cg.setLineDash(rg.dash.map((d) => d * dpr * (size / 480)));
        cg.beginPath();
        cg.arc(0, 0, R * rg.r, 0, Math.PI * 2);
        cg.stroke();
        cg.restore();
      }

      cg.setLineDash([]);

      // Synthetic harmonic wave arc during speaking
      if (st === 'speaking' && pwr > 0.3 && !audio.on) {
        cg.save();
        cg.translate(cx, cy);
        cg.strokeStyle = pal.core;
        cg.globalAlpha = 0.7;
        cg.lineWidth = 2 * dpr;
        for (let b = 0; b < 48; b++) {
          const ang = (b / 48) * Math.PI * 2 + phase * 0.2;
          const wv = Math.abs(Math.sin(b * 0.55 + pulse * 1.8) * Math.cos(b * 0.2 - pulse));
          const r0 = R * 0.32;
          const r1 = r0 + (3 + wv * 18) * dpr;
          cg.beginPath();
          cg.moveTo(Math.cos(ang) * r0, Math.sin(ang) * r0);
          cg.lineTo(Math.cos(ang) * r1, Math.sin(ang) * r1);
          cg.stroke();
        }
        cg.restore();
        cg.globalAlpha = 1;
      }

      cg.strokeStyle = st === 'working' && proto !== 'alert' ? '#ffb454' : pal.core;
      cg.lineWidth = 2 * dpr;
      cg.beginPath();
      cg.arc(cx, cy, R * (0.26 + amp * 0.014), 0, Math.PI * 2);
      cg.stroke();

      // Inner triangular Stark-inspired containment triad
      cg.save();
      cg.translate(cx, cy);
      cg.rotate(phase * 0.14);
      cg.strokeStyle = `rgba(${pal.softRgb},${0.45 * pwr})`;
      cg.lineWidth = 1.5 * dpr;
      cg.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3 - Math.PI / 2;
        const rr = R * 0.21;
        const x = Math.cos(a) * rr;
        const y = Math.sin(a) * rr;
        if (i === 0) cg.moveTo(x, y);
        else cg.lineTo(x, y);
      }
      cg.closePath();
      cg.stroke();
      cg.restore();

      const cr = cg.createRadialGradient(cx, cy, 0, cx, cy, R * 0.13);
      cr.addColorStop(0, 'rgba(255,255,255,1)');
      cr.addColorStop(0.6, `rgba(${pal.softRgb},0.9)`);
      cr.addColorStop(1, `rgba(${pal.coreRgb},0)`);
      cg.fillStyle = cr;
      cg.beginPath();
      cg.arc(cx, cy, R * (0.13 + amp * 0.008), 0, Math.PI * 2);
      cg.fill();

      for (const p of particles) {
        p.a += p.v * dt * vel * 0.9;
        const alpha = 0.35 + 0.4 * Math.abs(Math.sin(p.a * 3 + pulse * 0.3));
        cg.fillStyle = `rgba(${pal.softRgb},${alpha.toFixed(3)})`;
        cg.beginPath();
        cg.arc(
          cx + Math.cos(p.a) * p.r * R,
          cy + Math.sin(p.a) * p.r * R,
          p.z * dpr,
          0,
          Math.PI * 2
        );
        cg.fill();
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [audioRef]);

  return (
    <div className="relative w-full max-w-[440px] aspect-square">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Lumen reactor core — tap to stop speaking"
        onClick={onTap}
        className="block h-full w-full cursor-pointer"
      />
      {bootPhase ? (
        <div
          aria-live="polite"
          className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center"
        >
          <span className="border border-lumen-cyan/60 bg-lumen-bg/85 px-3 py-1 font-mono text-[11px] tracking-[0.18em] text-lumen-cyan uppercase">
            {bootPhase}
          </span>
        </div>
      ) : null}
    </div>
  );
}
