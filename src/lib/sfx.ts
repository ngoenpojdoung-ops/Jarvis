import type { ProtocolMode } from '../types/lumen';

function getAudioContext(existing?: AudioContext | null): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (existing) {
    if (existing.state === 'suspended') {
      void existing.resume().catch(() => {});
    }
    return existing;
  }
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    return AudioCtx ? new AudioCtx() : null;
  } catch {
    return null;
  }
}

export function playSfxTone(
  enabled: boolean,
  ctxRef: React.MutableRefObject<AudioContext | null>,
  kind: 'tick' | 'boot' | 'shutdown' | 'ping' | 'confirm' | 'wake' | 'chime' | 'protocol',
  protocol?: ProtocolMode
): void {
  if (!enabled) return;
  const ctx = getAudioContext(ctxRef.current);
  if (!ctx) return;
  ctxRef.current = ctx;
  const now = ctx.currentTime;

  try {
    if (kind === 'tick') {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(1180, now);
      o.frequency.exponentialRampToValueAtTime(760, now + 0.045);
      g.gain.setValueAtTime(0.05, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(now);
      o.stop(now + 0.055);
      return;
    }

    if (kind === 'ping') {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(1320, now);
      o.frequency.exponentialRampToValueAtTime(880, now + 0.28);
      g.gain.setValueAtTime(0.09, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(now);
      o.stop(now + 0.38);
      return;
    }

    if (kind === 'confirm' || kind === 'wake') {
      const freqs = kind === 'wake' ? [523.25, 783.99, 1046.5] : [659.25, 987.77];
      freqs.forEach((f, idx) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'triangle';
        const t = now + idx * 0.07;
        o.frequency.setValueAtTime(f, t);
        g.gain.setValueAtTime(0.07, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
        o.connect(g);
        g.connect(ctx.destination);
        o.start(t);
        o.stop(t + 0.24);
      });
      return;
    }

    if (kind === 'chime') {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.setValueAtTime(880, now);
      o.frequency.exponentialRampToValueAtTime(1320, now + 0.18);
      g.gain.setValueAtTime(0.14, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(now);
      o.stop(now + 0.52);
      return;
    }

    if (kind === 'boot') {
      const sweep = ctx.createOscillator();
      const sg = ctx.createGain();
      sweep.type = 'sawtooth';
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(180, now);
      filter.frequency.exponentialRampToValueAtTime(2200, now + 0.7);
      sweep.frequency.setValueAtTime(95, now);
      sweep.frequency.exponentialRampToValueAtTime(340, now + 0.72);
      sg.gain.setValueAtTime(0.001, now);
      sg.gain.linearRampToValueAtTime(0.06, now + 0.22);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
      sweep.connect(filter);
      filter.connect(sg);
      sg.connect(ctx.destination);
      sweep.start(now);
      sweep.stop(now + 0.9);

      const lock = ctx.createOscillator();
      const lg = ctx.createGain();
      lock.type = 'sine';
      lock.frequency.setValueAtTime(587.33, now + 0.58);
      lock.frequency.setValueAtTime(880, now + 0.68);
      lg.gain.setValueAtTime(0.001, now + 0.55);
      lg.gain.linearRampToValueAtTime(0.08, now + 0.6);
      lg.gain.exponentialRampToValueAtTime(0.001, now + 1.05);
      lock.connect(lg);
      lg.connect(ctx.destination);
      lock.start(now + 0.55);
      lock.stop(now + 1.08);
      return;
    }

    if (kind === 'shutdown') {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sawtooth';
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1100, now);
      filter.frequency.exponentialRampToValueAtTime(110, now + 0.65);
      o.frequency.setValueAtTime(260, now);
      o.frequency.exponentialRampToValueAtTime(52, now + 0.65);
      g.gain.setValueAtTime(0.06, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
      o.connect(filter);
      filter.connect(g);
      g.connect(ctx.destination);
      o.start(now);
      o.stop(now + 0.72);
      return;
    }

    if (kind === 'protocol') {
      const notes: Record<ProtocolMode, number[]> = {
        standard: [440, 659.25],
        focus: [523.25, 783.99],
        alert: [392, 311.13, 392],
        stealth: [293.66, 220],
      };
      const seq = notes[protocol || 'standard'];
      seq.forEach((f, idx) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = protocol === 'alert' ? 'sawtooth' : 'triangle';
        const t = now + idx * 0.08;
        o.frequency.setValueAtTime(f, t);
        g.gain.setValueAtTime(0.055, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
        o.connect(g);
        g.connect(ctx.destination);
        o.start(t);
        o.stop(t + 0.26);
      });
    }
  } catch {
    // Ignore audio errors
  }
}
