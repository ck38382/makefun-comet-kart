// All sound is synthesized with WebAudio: no audio files, no network. The context is
// created lazily on the first user gesture (browser autoplay rules) and M mutes.

let ctx = null;
let master = null;
let engineOsc = null;
let engineGain = null;
let engineFilter = null;
export let muted = false;

export function ensureAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.5;
  // A gentle compressor keeps stacked boost/hit/fanfare sounds from clipping.
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -18;
  compressor.ratio.value = 6;
  master.connect(compressor).connect(ctx.destination);
  // Engine: a sawtooth through a lowpass, pitch tracks player speed.
  engineOsc = ctx.createOscillator();
  engineOsc.type = 'sawtooth';
  engineOsc.frequency.value = 55;
  const sub = ctx.createOscillator();
  sub.type = 'square';
  sub.frequency.value = 28;
  engineFilter = ctx.createBiquadFilter();
  engineFilter.type = 'lowpass';
  engineFilter.frequency.value = 420;
  engineGain = ctx.createGain();
  engineGain.gain.value = 0;
  engineOsc.connect(engineFilter);
  sub.connect(engineFilter);
  engineFilter.connect(engineGain).connect(master);
  engineOsc.start();
  sub.start();
  engineOsc._sub = sub;
}

export function setMuted(value) {
  muted = value;
  if (master) master.gain.value = muted ? 0 : 0.5;
  return muted;
}

/** speed01: 0..1 of top speed; active=false silences the engine (menus, pause). */
export function engineSound(speed01, active, boosting) {
  if (!ctx || !engineOsc) return;
  const t = ctx.currentTime;
  const rpm = 52 + speed01 * 165 + (boosting ? 38 : 0);
  engineOsc.frequency.setTargetAtTime(rpm, t, 0.06);
  engineOsc._sub.frequency.setTargetAtTime(rpm / 2, t, 0.06);
  engineFilter.frequency.setTargetAtTime(360 + speed01 * 900, t, 0.08);
  engineGain.gain.setTargetAtTime(active ? 0.045 + speed01 * 0.05 : 0, t, 0.09);
}

function tone(freq, dur, { type = 'sine', gain = 0.16, slideTo = null, delay = 0 } = {}) {
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function noiseBurst(dur, gain = 0.12, freq = 900) {
  if (!ctx) return;
  const t0 = ctx.currentTime;
  const len = Math.floor(ctx.sampleRate * dur);
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.value = gain;
  src.connect(filter).connect(g).connect(master);
  src.start(t0);
}

// A quiet marimba-style loop under the race: a I–V–vi–IV arpeggio in C major,
// scheduled a bar at a time. Starts on GO, stops on the results screen.
let musicTimer = null;
let musicBar = 0;
const CHORDS = [
  [261.6, 329.6, 392.0, 523.3],
  [196.0, 246.9, 293.7, 392.0],
  [220.0, 261.6, 329.6, 440.0],
  [174.6, 220.0, 261.6, 349.2],
];
export function startMusic() {
  if (!ctx || musicTimer) return;
  const playBar = () => {
    const chord = CHORDS[musicBar % CHORDS.length];
    musicBar++;
    chord.forEach((f, i) => tone(f * 2, 0.34, { type: 'triangle', gain: 0.028, delay: i * 0.21 }));
    tone(chord[0] / 2, 0.8, { type: 'sine', gain: 0.035 });
  };
  playBar();
  musicTimer = setInterval(playBar, 1680);
}
export function stopMusic() {
  if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
}

export const sfx = {
  countBeep(final) { tone(final ? 880 : 440, final ? 0.5 : 0.18, { type: 'square', gain: 0.12 }); },
  pickup() { tone(660, 0.12, { type: 'triangle', gain: 0.18 }); tone(990, 0.18, { type: 'triangle', gain: 0.18, delay: 0.07 }); },
  boost() { noiseBurst(0.55, 0.16, 1400); tone(220, 0.5, { type: 'sawtooth', gain: 0.07, slideTo: 720 }); },
  shield() { tone(520, 0.35, { type: 'sine', gain: 0.14, slideTo: 1040 }); },
  jamDrop() { tone(300, 0.2, { type: 'sine', gain: 0.14, slideTo: 120 }); },
  hit() { noiseBurst(0.3, 0.2, 500); tone(160, 0.35, { type: 'square', gain: 0.12, slideTo: 60 }); },
  spin() { tone(900, 0.6, { type: 'triangle', gain: 0.14, slideTo: 180 }); },
  bump() { noiseBurst(0.12, 0.1, 700); },
  driftCharge(level) { tone(500 + level * 260, 0.09, { type: 'triangle', gain: 0.08 }); },
  lap(final) {
    const notes = final ? [784, 988, 1175, 1568] : [659, 880, 1047];
    notes.forEach((f, i) => tone(f, 0.22, { type: 'triangle', gain: 0.16, delay: i * 0.11 }));
  },
  fanfare() {
    [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) =>
      tone(f, 0.34, { type: 'triangle', gain: 0.17, delay: i * 0.16 }));
  },
  click() { tone(700, 0.06, { type: 'triangle', gain: 0.1 }); },
};
