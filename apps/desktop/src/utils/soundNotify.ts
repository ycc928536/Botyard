export type ChimeKind = "complete" | "attention" | "error";

const PATTERNS: Record<ChimeKind, Array<{ freq: number; offset: number; duration: number; gain: number }>> = {
  complete: [
    { freq: 523.25, offset: 0, duration: 0.14, gain: 0.055 },
    { freq: 783.99, offset: 0.09, duration: 0.22, gain: 0.06 }
  ],
  attention: [
    { freq: 659.25, offset: 0, duration: 0.12, gain: 0.06 },
    { freq: 880.0, offset: 0.11, duration: 0.18, gain: 0.065 }
  ],
  error: [
    { freq: 311.13, offset: 0, duration: 0.14, gain: 0.05 },
    { freq: 246.94, offset: 0.1, duration: 0.2, gain: 0.055 }
  ]
};

/** Plays a soft, non-intrusive synthesized Web Audio chime without external sound files. */
export function playNotificationChime(kind: ChimeKind): boolean {
  if (typeof window === "undefined") return false;
  const AudioCtx = window.AudioContext
    ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return false;
  try {
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = PATTERNS[kind];
    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(note.freq, now + note.offset);
      gain.gain.setValueAtTime(0.0001, now + note.offset);
      gain.gain.exponentialRampToValueAtTime(note.gain, now + note.offset + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.offset + note.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.offset);
      osc.stop(now + note.offset + note.duration + 0.02);
    }
    window.setTimeout(() => { void ctx.close().catch(() => undefined); }, 550);
    return true;
  } catch {
    return false;
  }
}
