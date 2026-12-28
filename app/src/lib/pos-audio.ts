/**
 * Pure Web Audio API chime synthesizer for the LessFille Cashier POS cockpit.
 * Zero external audio file dependencies — reliable offline and under strict CSP.
 */

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

let sharedAudioCtx: AudioContext | null = null;
let audioUnlocked = false;

function getOrCreateContext(): AudioContext | null {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

export function isPosAudioUnlocked(): boolean {
  return audioUnlocked;
}

/**
 * Unlocks Web Audio API on the first user gesture (e.g. clicking "Masuk Shift & Aktifkan Suara")
 * so subsequent incoming-order chimes are never blocked by browser autoplay policies.
 */
export function unlockPosAudio(): boolean {
  const ctx = getOrCreateContext();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.02);
    audioUnlocked = true;
    return true;
  } catch {
    return false;
  }
}

/**
 * Plays a crisp 3-note bell chime (C6 -> E6 -> G6) using sine + triangle harmonics
 * for clear kitchen-counter audibility.
 */
export function playOrderChime(): boolean {
  const ctx = getOrCreateContext();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime + 0.01;
    const notes = [
      { freq: 1046.5, offset: 0, duration: 0.22 }, // C6
      { freq: 1318.5, offset: 0.14, duration: 0.24 }, // E6
      { freq: 1568.0, offset: 0.28, duration: 0.36 }, // G6
    ];

    for (const note of notes) {
      const start = now + note.offset;
      const stop = start + note.duration;

      const osc = ctx.createOscillator();
      const overtone = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, start);

      overtone.type = 'triangle';
      overtone.frequency.setValueAtTime(note.freq * 2, start);

      const overtoneGain = ctx.createGain();
      overtoneGain.gain.setValueAtTime(0.14, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.28, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0008, stop);

      osc.connect(gain);
      overtone.connect(overtoneGain);
      overtoneGain.connect(gain);
      gain.connect(ctx.destination);

      osc.start(start);
      overtone.start(start);
      osc.stop(stop + 0.02);
      overtone.stop(stop + 0.02);
    }

    audioUnlocked = true;
    return true;
  } catch {
    return false;
  }
}

export function playTestChime(): boolean {
  unlockPosAudio();
  return playOrderChime();
}
