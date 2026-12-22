// Comet Kart — Starlight Speedway.
// A top-down 2D kart racer: 8 karts, 3 laps, item boxes, drifting and a finish line
// you can cross first. Plain canvas + ES modules, no build step, no network requests.

import { TRACK_LENGTH, TRACK_WIDTH, WORLD, pointAt, nearestOnTrack, wrapDelta, maxCurveAhead, mulberry32 } from './track.js';
import { buildScenery, drawKart, drawItemBox, drawJam, drawStar, roundRect } from './render.js';
import { ensureAudio, engineSound, setMuted, startMusic, stopMusic, sfx, muted } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const scenery = buildScenery();

const TOTAL_LAPS = 3;
const PLAYER_TOP = 448;

const RACERS = [
  { name: 'YOU', color: '#00a8cc', accent: '#ffd166', number: 7, isPlayer: true },
  { name: 'Nova', color: '#e63946', accent: '#ffe8d6', number: 3, skill: 0.945 },
  { name: 'Luna', color: '#7b2cbf', accent: '#e0aaff', number: 9, skill: 0.91 },
  { name: 'Bolt', color: '#ffb703', accent: '#3a2c00', number: 1, skill: 0.931 },
  { name: 'Miso', color: '#fb8500', accent: '#fff3e0', number: 5, skill: 0.924 },
  { name: 'Fern', color: '#2a9d5c', accent: '#d8f3dc', number: 4, skill: 0.917 },
  { name: 'Orbit', color: '#4361ee', accent: '#caf0f8', number: 8, skill: 0.938 },
  { name: 'Pixel', color: '#ef476f', accent: '#ffe5ec', number: 6, skill: 0.902 },
];
// Grid slots front-to-back; the player starts 5th so there is a race to win.
const GRID_ORDER = [1, 2, 3, 4, 0, 5, 6, 7];

const ITEMS = {
  boost: { label: 'Solar Boost', hint: 'Space: speed burst' },
  shield: { label: 'Bubble Shield', hint: 'Space: blocks one hit' },
  jam: { label: 'Sticky Jam', hint: 'Space: drop a trap' },
  star: { label: 'Comet Star', hint: 'Space: invincible + fast' },
};

let view = { w: 1280, h: 720, dpr: 1 };
function resize() {
  view.dpr = Math.min(2, window.devicePixelRatio || 1);
  view.w = window.innerWidth;
  view.h = window.innerHeight;
  canvas.width = Math.round(view.w * view.dpr);
  canvas.height = Math.round(view.h * view.dpr);
}
window.addEventListener('resize', resize);
resize();

const rng = mulberry32((Date.now() % 100000) | 0);
const game = {
  state: 'title', // title | countdown | race | paused | finished
  time: 0,
  raceTime: 0,
  countdown: 0,
  lastCountBeep: 99,
  goFlash: 0,
  message: '',
  messageTime: 0,
  shake: 0,
  frozen: false, // screenshot staging renders one arranged scene
  finishDelay: 0,
  buttons: [],
  itemSlotRect: null,
};
let karts = [];
let player = null;
let itemBoxes = [];
let jams = [];
let particles = [];
let skidMarks = [];
let confetti = [];
let camera = { x: 560, y: 1520, zoom: 0.8 };

function makeKart(def, gridSlot) {
  const row = Math.floor(gridSlot / 2);
  const lat = gridSlot % 2 === 0 ? -44 : 44;
  const s = -78 - row * 72;
  const p = pointAt(s, lat);
  return {
    ...def,
    x: p.x, y: p.y, angle: p.angle, vx: 0, vy: 0,
    steerVisual: 0, hint: p.index, s, lat, dist: Math.abs(lat),
    progress: s, lap: 1, position: gridSlot + 1,
    item: null, itemTimer: 0,
    boostTime: 0, shieldTime: 0, starTime: 0, spinTime: 0, spinVisual: 0,
    driftCharge: 0, drifting: false, offTrack: false,
    finished: false, finishTime: 0, finishOrder: 0,
    lapStart: 0, lastLapTime: 0, bestLap: 0, lapsDone: 0,
    aiOffset: (rng() - 0.5) * 70, aiWander: rng() * Math.PI * 2,
    stuckTime: 0, bumpCooldown: 0,
  };
}

function resetRace() {
  karts = RACERS.map((def) => makeKart(def, GRID_ORDER.indexOf(RACERS.indexOf(def))));
  player = karts[0];
  itemBoxes = [];
  for (const f of [0.07, 0.24, 0.40, 0.56, 0.71, 0.87]) {
    for (const lat of [-50, 0, 50]) {
      const p = pointAt(TRACK_LENGTH * f, lat);
      itemBoxes.push({ x: p.x, y: p.y, s: TRACK_LENGTH * f, lat, active: true, respawn: 0, phase: rng() * 6 });
    }
  }
  jams = [];
  particles = [];
  skidMarks = [];
  confetti = [];
  game.raceTime = 0;
  game.message = '';
  game.messageTime = 0;
  game.finishDelay = 0;
  updatePositions();
  camera.x = player.x;
  camera.y = player.y;
}

function startCountdown() {
  stopMusic();
  resetRace();
  game.state = 'countdown';
  game.countdown = 3.999;
  game.lastCountBeep = 99;
  game.goFlash = 0;
  announce('Race starting. Three laps, eight karts. Good luck!');
}

function announce(text) { statusEl.textContent = text; }
function showMessage(text, seconds = 2.2) { game.message = text; game.messageTime = seconds; }

function lapOf(kart) {
  return Math.max(1, Math.min(TOTAL_LAPS, Math.floor(kart.progress / TRACK_LENGTH) + 1));
}

function updatePositions() {
  const sorted = [...karts].sort((a, b) => {
    if (a.finished && b.finished) return a.finishOrder - b.finishOrder;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.progress - a.progress;
  });
  sorted.forEach((k, i) => { k.position = i + 1; });
  return sorted;
}

function grantItem(kart) {
  // Better items for karts further back, so a race is never hopeless.
  const back = (kart.position - 1) / 7; // 0 leading, 1 last
  const table = [
    ['jam', 0.26 - back * 0.13],
    ['shield', 0.34 - back * 0.10],
    ['boost', 0.26 + back * 0.16],
    ['star', 0.10 + back * 0.12],
  ];
  let roll = rng();
  for (const [item, weight] of table) {
    if (roll < weight) { kart.item = item; break; }
    roll -= weight;
  }
  if (!kart.item) kart.item = 'boost';
  kart.itemTimer = 0.9 + rng() * 2.6;
  if (kart.isPlayer) {
    sfx.pickup();
    showMessage(`${ITEMS[kart.item].label}!  ${ITEMS[kart.item].hint}`, 1.6);
    announce(`Picked up ${ITEMS[kart.item].label}. Press Space to use it.`);
  }
}

function useItem(kart) {
  if (!kart.item || kart.spinTime > 0 || kart.finished) return;
  const item = kart.item;
  kart.item = null;
  if (item === 'boost') {
    kart.boostTime = Math.max(kart.boostTime, 1.7);
    if (kart.isPlayer) sfx.boost();
    burst(kart.x, kart.y, 16, '#ffb703', 190);
  } else if (item === 'shield') {
    kart.shieldTime = 14;
    if (kart.isPlayer) sfx.shield();
  } else if (item === 'star') {
    kart.starTime = 6.5;
    kart.boostTime = Math.max(kart.boostTime, 6.5);
    if (kart.isPlayer) { sfx.boost(); showMessage('COMET STAR!', 1.4); }
    burst(kart.x, kart.y, 26, '#ffe66d', 240);
  } else if (item === 'jam') {
    const bx = kart.x - Math.cos(kart.angle) * 46;
    const by = kart.y - Math.sin(kart.angle) * 46;
    jams.push({ x: bx, y: by, owner: kart, age: 0, phase: rng() * 6 });
    if (kart.isPlayer) sfx.jamDrop();
  }
}

function hitKart(kart, source) {
  if (kart.starTime > 0 || kart.spinTime > 0 || kart.finished) return false;
  if (kart.shieldTime > 0) {
    kart.shieldTime = 0;
    burst(kart.x, kart.y, 18, '#8be0ff', 200);
    if (kart.isPlayer) { sfx.shield(); showMessage('Shield blocked it!', 1.4); }
    return true;
  }
  kart.spinTime = 1.0;
  kart.boostTime = 0;
  kart.vx *= 0.25;
  kart.vy *= 0.25;
  burst(kart.x, kart.y, 20, '#c95bd8', 210);
  if (kart.isPlayer) {
    sfx.spin();
    game.shake = Math.max(game.shake, 9);
    showMessage(source === 'jam' ? 'Sticky Jam! You spun out!' : 'You spun out!', 1.6);
    announce('You spun out.');
  }
  return true;
}

function burst(x, y, count, color, speed) {
  for (let i = 0; i < count; i++) {
    const a = rng() * Math.PI * 2, v = speed * (0.3 + rng() * 0.7);
    particles.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      life: 0.45 + rng() * 0.5, maxLife: 0.95, size: 3 + rng() * 5, color,
    });
  }
}

// ---------- input ----------
const keys = new Set();
let pointer = { x: 0, y: 0, down: false, steerHeld: false };

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  ensureAudio();
  if (e.repeat) return;
  keys.add(k);
  if (k === 'enter') {
    if (game.state === 'title' || game.state === 'finished') { sfx.click(); startCountdown(); }
  } else if (k === ' ') {
    if (game.state === 'race') useItem(player);
  } else if (k === 'p' || k === 'escape') {
    if (game.state === 'race') { game.state = 'paused'; announce('Paused.'); }
    else if (game.state === 'paused') { game.state = 'race'; announce('Resumed.'); }
  } else if (k === 'm') {
    const nowMuted = setMuted(!muted);
    showMessage(nowMuted ? 'Sound off (M)' : 'Sound on (M)', 1.2);
  } else if (k === 'r' && game.state === 'race') {
    resetToTrack(player);
  }
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

canvas.addEventListener('pointerdown', (e) => {
  ensureAudio();
  pointer.x = e.clientX; pointer.y = e.clientY; pointer.down = true;
  for (const b of game.buttons) {
    if (e.clientX >= b.x && e.clientX <= b.x + b.w && e.clientY >= b.y && e.clientY <= b.y + b.h) {
      sfx.click();
      b.action();
      pointer.down = false;
      return;
    }
  }
  const slot = game.itemSlotRect;
  if (slot && game.state === 'race' &&
      e.clientX >= slot.x && e.clientX <= slot.x + slot.w &&
      e.clientY >= slot.y && e.clientY <= slot.y + slot.h) {
    useItem(player);
    pointer.down = false;
    return;
  }
  pointer.steerHeld = game.state === 'race';
});
window.addEventListener('pointermove', (e) => { pointer.x = e.clientX; pointer.y = e.clientY; });
window.addEventListener('pointerup', () => { pointer.down = false; pointer.steerHeld = false; });

function resetToTrack(kart) {
  const near = nearestOnTrack(kart.x, kart.y, kart.hint);
  const p = pointAt(near.s, 0);
  kart.x = p.x; kart.y = p.y; kart.angle = p.angle;
  kart.vx = 0; kart.vy = 0; kart.spinTime = 0; kart.spinVisual = 0;
  if (kart.isPlayer) { showMessage('Back on track!', 1.1); sfx.click(); }
}

function playerControls() {
  let throttle = 0, steer = 0;
  if (keys.has('w') || keys.has('arrowup')) throttle += 1;
  if (keys.has('s') || keys.has('arrowdown')) throttle -= 1;
  if (keys.has('a') || keys.has('arrowleft')) steer -= 1;
  if (keys.has('d') || keys.has('arrowright')) steer += 1;
  const drift = keys.has('shift');
  if (pointer.steerHeld && steer === 0) {
    // Mouse assist: hold to drive toward the pointer.
    const sx = view.w / 2 + (player.x - camera.x) * camera.zoom;
    const sy = view.h / 2 + (player.y - camera.y) * camera.zoom;
    let diff = Math.atan2(pointer.y - sy, pointer.x - sx) - player.angle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    steer = Math.max(-1, Math.min(1, diff * 2.4));
    if (throttle === 0) throttle = 1;
  }
  return { throttle, steer, drift };
}

function aiControls(kart, dt) {
  const speed = Math.hypot(kart.vx, kart.vy);
  kart.aiWander += dt * 0.35;
  const offset = kart.aiOffset + Math.sin(kart.aiWander) * 22;
  const lookahead = 130 + speed * 0.42;
  const target = pointAt(kart.progress + lookahead, Math.max(-56, Math.min(56, offset)));
  let diff = Math.atan2(target.y - kart.y, target.x - kart.x) - kart.angle;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  const steer = Math.max(-1, Math.min(1, diff * 2.3));

  // Brake for the sharpest curve in the next stretch.
  const curveAhead = maxCurveAhead(kart.progress);
  const top = aiTopSpeed(kart);
  const cornerSpeed = top * Math.max(0.42, Math.min(1, 1.14 - curveAhead * 1.0));
  const forward = kart.vx * Math.cos(kart.angle) + kart.vy * Math.sin(kart.angle);
  let throttle = 1;
  if (forward > cornerSpeed + 26) throttle = -0.85;
  else if (forward > cornerSpeed) throttle = 0;

  // Item brain: boost on straights, shield/star promptly, jam when chased.
  if (kart.item) {
    kart.itemTimer -= dt;
    if (kart.itemTimer <= 0) {
      const chased = karts.some((o) => o !== kart && !o.finished &&
        kart.progress - o.progress > 0 && kart.progress - o.progress < 300);
      if (kart.item === 'jam' && !chased) kart.itemTimer = 0.6;
      else if (kart.item === 'boost' && curveAhead > 0.55) kart.itemTimer = 0.5;
      else useItem(kart);
    }
  }
  // Unstick: if barely moving while trying to drive, hop back to the centerline.
  if (speed < 26 && throttle > 0) {
    kart.stuckTime += dt;
    if (kart.stuckTime > 2.2) { resetToTrack(kart); kart.stuckTime = 0; }
  } else kart.stuckTime = 0;
  return { throttle, steer, drift: false };
}

function aiTopSpeed(kart) {
  // Mild rubber-banding keeps the pack honest but beatable.
  const gap = player.progress - kart.progress;
  const rubber = Math.max(0.968, Math.min(1.032, 1 + gap / 15000));
  return PLAYER_TOP * kart.skill * rubber;
}

function updateKart(kart, controls, dt) {
  const fx = Math.cos(kart.angle), fy = Math.sin(kart.angle);
  let vf = kart.vx * fx + kart.vy * fy;
  let vl = -kart.vx * fy + kart.vy * fx;

  kart.steerVisual += (controls.steer - kart.steerVisual) * Math.min(1, dt * 10);
  kart.offTrack = kart.dist > TRACK_WIDTH / 2 + 6;

  const wantDrift = controls.drift && Math.abs(controls.steer) > 0.25 && vf > 185 && kart.spinTime <= 0;
  if (wantDrift && !kart.drifting) kart.driftCharge = 0;
  if (!wantDrift && kart.drifting && kart.isPlayer && kart.driftCharge > 0.75 && kart.spinTime <= 0) {
    kart.boostTime = Math.max(kart.boostTime, 0.55 + Math.min(0.8, kart.driftCharge * 0.45));
    sfx.boost();
    showMessage('Drift boost!', 0.9);
  }
  kart.drifting = wantDrift;
  if (kart.drifting) {
    kart.driftCharge += dt;
    if (kart.isPlayer && kart.driftCharge > 0.75 && Math.floor(kart.driftCharge * 6) !== Math.floor((kart.driftCharge - dt) * 6)) {
      sfx.driftCharge(Math.min(3, kart.driftCharge));
    }
    if (rng() < 0.75) {
      particles.push({
        x: kart.x - fx * 18, y: kart.y - fy * 18,
        vx: -kart.vx * 0.15 + (rng() - 0.5) * 60, vy: -kart.vy * 0.15 + (rng() - 0.5) * 60,
        life: 0.4, maxLife: 0.4, size: 4 + rng() * 4,
        color: kart.driftCharge > 0.75 ? '#ffd166' : '#cfd6de',
      });
    }
    skidMarks.push({ x: kart.x - fx * 16, y: kart.y - fy * 16, angle: kart.angle, life: 7 });
    if (skidMarks.length > 700) skidMarks.splice(0, skidMarks.length - 700);
  }

  if (kart.spinTime > 0) {
    kart.spinTime -= dt;
    kart.spinVisual += dt * 11;
    vf *= Math.exp(-2.6 * dt);
    vl *= Math.exp(-2.6 * dt);
    if (kart.spinTime <= 0) kart.spinVisual = 0;
  } else {
    const turnRate = kart.drifting ? 3.35 : 2.55;
    // Steering authority ramps in with speed; the sign flip in reverse falls out
    // of vf being negative, exactly like turning a real wheel while backing up.
    const speedFactor = Math.max(-1, Math.min(1, vf / 150));
    kart.angle += controls.steer * turnRate * speedFactor * dt;
    let top = kart.isPlayer ? PLAYER_TOP : aiTopSpeed(kart);
    if (kart.boostTime > 0) top += 155;
    if (kart.offTrack) top = Math.min(top, 218);
    const accel = kart.boostTime > 0 ? 430 : 318;
    if (controls.throttle > 0) {
      if (vf < top) vf += accel * controls.throttle * dt;
    } else if (controls.throttle < 0) {
      vf += (vf > 12 ? -520 : -215) * -controls.throttle * dt;
      vf = Math.max(vf, -148);
    }
    if (vf > top) vf += (top - vf) * Math.min(1, dt * 1.7);
    vf *= Math.exp(-(kart.offTrack ? 0.62 : 0.16) * dt);
    const grip = kart.drifting ? 2.1 : 8.5;
    vl *= Math.exp(-grip * dt);
  }

  const nfx = Math.cos(kart.angle), nfy = Math.sin(kart.angle);
  kart.vx = nfx * vf - nfy * vl;
  kart.vy = nfy * vf + nfx * vl;
  kart.x += kart.vx * dt;
  kart.y += kart.vy * dt;
  kart.x = Math.max(36, Math.min(WORLD.w - 36, kart.x));
  kart.y = Math.max(36, Math.min(WORLD.h - 36, kart.y));

  if (kart.offTrack && Math.abs(vf) > 90 && rng() < 0.5) {
    particles.push({
      x: kart.x - nfx * 16, y: kart.y - nfy * 16,
      vx: -kart.vx * 0.2 + (rng() - 0.5) * 70, vy: -kart.vy * 0.2 + (rng() - 0.5) * 70,
      life: 0.55, maxLife: 0.55, size: 5 + rng() * 6, color: '#9a7b4f',
    });
  }

  // Progress along the loop, clamped so infield shortcuts cannot gain distance.
  const near = nearestOnTrack(kart.x, kart.y, kart.hint);
  kart.hint = near.index;
  kart.lat = near.lat;
  kart.dist = near.dist;
  const delta = wrapDelta(near.s, kart.s);
  const maxDelta = Math.hypot(kart.vx, kart.vy) * dt + 26;
  kart.progress += Math.max(-maxDelta, Math.min(maxDelta, delta));
  kart.s = near.s;

  for (const key of ['boostTime', 'shieldTime', 'starTime']) {
    if (kart[key] > 0) kart[key] = Math.max(0, kart[key] - dt);
  }
  if (kart.bumpCooldown > 0) kart.bumpCooldown -= dt;

  // Lap crossings and the finish.
  const lapsDone = Math.floor(kart.progress / TRACK_LENGTH);
  if (lapsDone > kart.lapsDone && game.state === 'race') {
    kart.lapsDone = lapsDone;
    const lapTime = game.raceTime - kart.lapStart;
    kart.lapStart = game.raceTime;
    if (lapsDone >= 1 && lapTime > 5) {
      kart.lastLapTime = lapTime;
      if (!kart.bestLap || lapTime < kart.bestLap) kart.bestLap = lapTime;
    }
    if (lapsDone >= TOTAL_LAPS && !kart.finished) {
      kart.finished = true;
      kart.finishTime = game.raceTime;
      kart.finishOrder = karts.filter((k) => k.finished).length;
      burst(kart.x, kart.y, 34, kart.color, 260);
      if (kart.isPlayer) onPlayerFinished();
      else if (kart.finishOrder === 1) showMessage(`${kart.name} finished first — keep pushing!`, 2.4);
    } else if (kart.isPlayer && lapsDone >= 1) {
      const final = lapsDone === TOTAL_LAPS - 1;
      sfx.lap(final);
      showMessage(final ? 'FINAL LAP!' : `Lap ${lapsDone + 1} — ${formatTime(lapTime)}`, 2.2);
      announce(final ? 'Final lap!' : `Lap ${lapsDone + 1} of ${TOTAL_LAPS}.`);
    }
  }
  kart.lap = lapOf(kart);
}

function onPlayerFinished() {
  stopMusic();
  updatePositions();
  const pos = player.position;
  sfx.fanfare();
  game.finishDelay = 1.5;
  if (pos === 1) {
    showMessage('🏆 YOU WIN!', 3);
    spawnConfetti(220);
  } else {
    showMessage(`Finished ${ordinal(pos)}!`, 3);
    if (pos <= 3) spawnConfetti(110);
  }
  announce(`Finished ${ordinal(pos)} of 8 in ${formatTime(player.finishTime)}.`);
}

function spawnConfetti(count) {
  const colors = ['#ef476f', '#ffd166', '#06d6a0', '#4cc9f0', '#ff9f1c', '#cdb4f6'];
  for (let i = 0; i < count; i++) {
    confetti.push({
      x: rng() * view.w, y: -30 - rng() * view.h * 0.5,
      vx: (rng() - 0.5) * 90, vy: 130 + rng() * 190,
      rot: rng() * Math.PI, vr: (rng() - 0.5) * 9,
      w: 6 + rng() * 7, h: 9 + rng() * 9,
      color: colors[(rng() * colors.length) | 0],
    });
  }
}

function updateCollisions(dt) {
  for (let i = 0; i < karts.length; i++) {
    for (let j = i + 1; j < karts.length; j++) {
      const a = karts[i], b = karts[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d2 = dx * dx + dy * dy;
      if (d2 > 52 * 52 || d2 === 0) continue;
      const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, overlap = 52 - d;
      a.x -= nx * overlap / 2; a.y -= ny * overlap / 2;
      b.x += nx * overlap / 2; b.y += ny * overlap / 2;
      const push = 130;
      a.vx -= nx * push * dt * 8; a.vy -= ny * push * dt * 8;
      b.vx += nx * push * dt * 8; b.vy += ny * push * dt * 8;
      if (a.starTime > 0 && b.starTime <= 0) hitKart(b, 'star');
      else if (b.starTime > 0 && a.starTime <= 0) hitKart(a, 'star');
      else if ((a.isPlayer || b.isPlayer) && a.bumpCooldown <= 0 && b.bumpCooldown <= 0) {
        sfx.bump();
        game.shake = Math.max(game.shake, 3.5);
        a.bumpCooldown = b.bumpCooldown = 0.4;
      }
    }
  }
  // Item boxes.
  for (const box of itemBoxes) {
    if (!box.active) {
      box.respawn -= dt;
      if (box.respawn <= 0) box.active = true;
      continue;
    }
    for (const kart of karts) {
      if (kart.item || kart.finished) continue;
      if (Math.hypot(kart.x - box.x, kart.y - box.y) < 40) {
        box.active = false;
        box.respawn = 6;
        grantItem(kart);
        burst(box.x, box.y, 12, '#ffe66d', 150);
        break;
      }
    }
  }
  // Jam traps.
  for (const jam of jams) {
    jam.age += dt;
    for (const kart of karts) {
      if (kart === jam.owner && jam.age < 1.2) continue;
      if (Math.hypot(kart.x - jam.x, kart.y - jam.y) < 38) {
        if (hitKart(kart, 'jam')) jam.age = 999;
      }
    }
  }
  jams = jams.filter((j) => j.age < 26);
}

function formatTime(seconds) {
  if (!seconds && seconds !== 0) return '--:--.-';
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}
function ordinal(n) { return ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'][n - 1] || `${n}th`; }

function update(dt) {
  game.time += dt;
  if (game.messageTime > 0) game.messageTime -= dt;
  game.shake = Math.max(0, game.shake - dt * 26);
  for (const p of particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.92; p.vy *= 0.92; p.life -= dt; }
  particles = particles.filter((p) => p.life > 0);
  for (const m of skidMarks) m.life -= dt;
  skidMarks = skidMarks.filter((m) => m.life > 0);
  for (const c of confetti) {
    c.x += c.vx * dt + Math.sin(game.time * 3 + c.rot) * 40 * dt;
    c.y += c.vy * dt;
    c.rot += c.vr * dt;
    if (c.y > view.h + 40) { c.y = -30; c.x = rng() * view.w; }
  }

  if (game.state === 'countdown') {
    game.countdown -= dt;
    const whole = Math.ceil(game.countdown);
    if (whole !== game.lastCountBeep && whole >= 1 && whole <= 3) {
      game.lastCountBeep = whole;
      sfx.countBeep(false);
    }
    if (game.countdown <= 0) {
      game.state = 'race';
      game.goFlash = 0.9;
      sfx.countBeep(true);
      startMusic();
      showMessage('GO!', 0.9);
      for (const k of karts) k.lapStart = 0;
      announce('Go!');
    }
    updateCamera(dt, true);
    return;
  }
  if (game.state !== 'race') { updateCamera(dt, game.state === 'title'); return; }

  game.raceTime += dt;
  if (game.goFlash > 0) game.goFlash -= dt;
  for (const kart of karts) {
    const controls = kart.isPlayer ? playerControls() : aiControls(kart, dt);
    if (kart.finished && !kart.isPlayer) controls.throttle = 0.55; // victory cruise
    updateKart(kart, controls, dt);
  }
  updateCollisions(dt);
  updatePositions();

  if (player.finished && game.finishDelay > 0) {
    game.finishDelay -= dt;
    if (game.finishDelay <= 0) game.state = 'finished';
  }
  const speed01 = Math.min(1, Math.hypot(player.vx, player.vy) / (PLAYER_TOP + 140));
  engineSound(speed01, true, player.boostTime > 0);
  updateCamera(dt, false);
}

function updateCamera(dt, wide) {
  const targetZoom = wide
    ? Math.min(view.w / 1560, view.h / 900)
    : Math.min(view.w / 1180, view.h / 780);
  let tx = player.x, ty = player.y;
  if (game.state === 'title') {
    tx = 920 + Math.sin(game.time * 0.11) * 130;
    ty = 1440;
  } else {
    tx += player.vx * 0.34;
    ty += player.vy * 0.34;
  }
  const k = game.frozen ? 1 : Math.min(1, dt * 4.2);
  camera.x += (tx - camera.x) * k;
  camera.y += (ty - camera.y) * k;
  camera.zoom += (targetZoom - camera.zoom) * (game.frozen ? 1 : Math.min(1, dt * 2.4));
  const halfW = view.w / 2 / camera.zoom, halfH = view.h / 2 / camera.zoom;
  camera.x = Math.max(halfW - 160, Math.min(WORLD.w - halfW + 160, camera.x));
  camera.y = Math.max(halfH - 160, Math.min(WORLD.h - halfH + 160, camera.y));
}

// ---------- drawing ----------
function draw() {
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  ctx.fillStyle = '#2c6e3e';
  ctx.fillRect(0, 0, view.w, view.h);
  game.buttons = [];

  const shakeX = game.shake ? (rng() - 0.5) * game.shake : 0;
  const shakeY = game.shake ? (rng() - 0.5) * game.shake : 0;
  ctx.save();
  ctx.translate(view.w / 2 + shakeX, view.h / 2 + shakeY);
  ctx.scale(camera.zoom, camera.zoom);
  ctx.translate(-camera.x, -camera.y);

  ctx.drawImage(scenery, 0, 0);
  drawCloudShadows();
  for (const m of skidMarks) {
    ctx.save();
    ctx.translate(m.x, m.y);
    ctx.rotate(m.angle);
    ctx.fillStyle = `rgba(24,26,30,${Math.min(0.4, m.life * 0.09)})`;
    ctx.fillRect(-13, -13, 26, 7);
    ctx.fillRect(-13, 6, 26, 7);
    ctx.restore();
  }
  for (const jam of jams) drawJam(ctx, jam, game.time);
  for (const box of itemBoxes) drawItemBox(ctx, box, game.time);
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  const drawOrder = [...karts].sort((a, b) => a.y - b.y);
  for (const kart of drawOrder) drawKart(ctx, kart, game.time);
  ctx.restore();

  if (game.state !== 'title') drawHud();
  if (game.state === 'title') drawTitle();
  if (game.state === 'countdown') drawCountdown();
  if (game.state === 'paused') drawPaused();
  if (game.state === 'finished') drawResults();
  drawConfetti();
  if (game.messageTime > 0 && game.state !== 'finished') drawMessage();
}

function drawCloudShadows() {
  ctx.fillStyle = 'rgba(20,40,30,0.13)';
  for (let i = 0; i < 6; i++) {
    const x = ((i * 613 + game.time * 26) % (WORLD.w + 700)) - 350;
    const y = 240 + i * 290 + Math.sin(i * 2.1) * 70;
    ctx.beginPath();
    ctx.ellipse(x, y, 240, 86, 0.25, 0, Math.PI * 2);
    ctx.ellipse(x + 150, y + 26, 170, 64, 0.25, 0, Math.PI * 2);
    ctx.fill();
  }
}

function panel(x, y, w, h, fill = 'rgba(15,23,36,0.78)') {
  ctx.fillStyle = fill;
  roundRect(ctx, x, y, w, h, 16);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1.5;
  roundRect(ctx, x, y, w, h, 16);
  ctx.stroke();
}

function drawHud() {
  // Lap + position, top-left, big enough to read at a glance.
  panel(18, 16, 252, 104);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffd166';
  ctx.font = '900 44px system-ui, sans-serif';
  ctx.fillText(`LAP ${lapOf(player)}/${TOTAL_LAPS}`, 36, 66);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 30px system-ui, sans-serif';
  ctx.fillText(`${ordinal(player.position)}`, 36, 104);
  ctx.font = '600 16px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillText('of 8 karts', 96, 104);

  // Race clock + best lap, top-right.
  panel(view.w - 238, 16, 220, 84);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 32px system-ui, sans-serif';
  ctx.fillText(formatTime(game.raceTime), view.w - 38, 58);
  ctx.font = '600 16px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.78)';
  ctx.fillText(player.bestLap ? `best lap ${formatTime(player.bestLap)}` : 'best lap --:--.-', view.w - 38, 84);

  drawItemSlot();
  drawMinimap();
  drawSpeedometer();
  drawStandings();
  if (player.offTrack && game.state === 'race') {
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,209,102,0.95)';
    ctx.font = '800 19px system-ui, sans-serif';
    ctx.fillText('OFF TRACK — grass is slow!', view.w / 2, view.h - 26);
  }
  // Wrong-way warning: heading against the circuit while actually moving.
  if (game.state === 'race' && !player.finished) {
    const trackAngle = pointAt(player.s).angle;
    const headingDot = Math.cos(player.angle - trackAngle);
    const speed = Math.hypot(player.vx, player.vy);
    if (headingDot < -0.35 && speed > 70 && player.spinTime <= 0) {
      ctx.textAlign = 'center';
      ctx.font = '900 34px system-ui, sans-serif';
      ctx.lineWidth = 7;
      ctx.strokeStyle = 'rgba(15,23,36,0.85)';
      const label = '⚠ WRONG WAY!';
      ctx.strokeText(label, view.w / 2, view.h * 0.42);
      ctx.fillStyle = '#ff5964';
      ctx.fillText(label, view.w / 2, view.h * 0.42);
    }
  }
}

function drawItemSlot() {
  const size = 92;
  const x = view.w / 2 - size / 2, y = 16;
  game.itemSlotRect = { x, y, w: size, h: size };
  panel(x, y, size, size, player.item ? 'rgba(84,52,4,0.88)' : 'rgba(15,23,36,0.62)');
  ctx.textAlign = 'center';
  if (!player.item) {
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '900 34px system-ui, sans-serif';
    ctx.fillText('?', view.w / 2, y + 52);
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.fillText('ITEM', view.w / 2, y + 76);
    return;
  }
  const cx = view.w / 2, cy = y + 40;
  if (player.item === 'boost') {
    const grad = ctx.createLinearGradient(cx, cy - 26, cx, cy + 26);
    grad.addColorStop(0, '#ffe66d');
    grad.addColorStop(1, '#fb8500');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 28);
    ctx.quadraticCurveTo(cx + 22, cy + 4, cx + 9, cy + 24);
    ctx.lineTo(cx - 9, cy + 24);
    ctx.quadraticCurveTo(cx - 22, cy + 4, cx, cy - 28);
    ctx.fill();
  } else if (player.item === 'shield') {
    ctx.strokeStyle = '#8be0ff';
    ctx.lineWidth = 5;
    ctx.fillStyle = 'rgba(120,220,255,0.25)';
    ctx.beginPath(); ctx.arc(cx, cy, 25, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(cx, cy, 18, -2.4, -1.5); ctx.stroke();
  } else if (player.item === 'jam') {
    ctx.fillStyle = '#c2259b';
    ctx.beginPath(); ctx.ellipse(cx, cy + 6, 27, 19, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffd6f2';
    ctx.font = '900 15px system-ui, sans-serif';
    ctx.fillText('JAM', cx, cy + 12);
  } else if (player.item === 'star') {
    ctx.fillStyle = '#ffe66d';
    drawStar(ctx, cx, cy, 28, Math.sin(game.time * 4) * 0.18);
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 13px system-ui, sans-serif';
  ctx.fillText(ITEMS[player.item].label.toUpperCase(), cx, y + 82);
}

function drawMinimap() {
  const w = 236, h = 162, x = 18, y = view.h - h - 18;
  panel(x, y, w, h, 'rgba(13,34,24,0.72)');
  const sx = (wx) => x + 16 + (wx / WORLD.w) * (w - 32);
  const sy = (wy) => y + 14 + (wy / WORLD.h) * (h - 28);
  ctx.beginPath();
  // Sample the centerline coarsely for the map outline.
  for (let s = 0; s <= TRACK_LENGTH; s += TRACK_LENGTH / 90) {
    const p = pointAt(s);
    s === 0 ? ctx.moveTo(sx(p.x), sy(p.y)) : ctx.lineTo(sx(p.x), sy(p.y));
  }
  ctx.closePath();
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 7;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.strokeStyle = '#4a5058';
  ctx.lineWidth = 4;
  ctx.stroke();
  const start = pointAt(0);
  ctx.fillStyle = '#ffd166';
  ctx.fillRect(sx(start.x) - 3, sy(start.y) - 7, 6, 14);
  for (const kart of karts) {
    ctx.fillStyle = kart.color;
    ctx.strokeStyle = kart.isPlayer ? '#ffffff' : 'rgba(0,0,0,0.4)';
    ctx.lineWidth = kart.isPlayer ? 2.4 : 1.2;
    ctx.beginPath();
    ctx.arc(sx(kart.x), sy(kart.y), kart.isPlayer ? 6.5 : 5, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
  }
}

function drawSpeedometer() {
  const cx = view.w - 104, cy = view.h - 96, r = 74;
  panel(cx - r - 12, cy - r - 8, (r + 12) * 2, r + 62, 'rgba(15,23,36,0.66)');
  const speed = Math.hypot(player.vx, player.vy);
  const frac = Math.min(1, speed / (PLAYER_TOP + 160));
  ctx.lineWidth = 13;
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.beginPath(); ctx.arc(cx, cy, r - 14, Math.PI * 0.85, Math.PI * 2.15); ctx.stroke();
  ctx.strokeStyle = player.boostTime > 0 ? '#fb8500' : '#06d6a0';
  ctx.beginPath(); ctx.arc(cx, cy, r - 14, Math.PI * 0.85, Math.PI * (0.85 + 1.3 * frac)); ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 40px system-ui, sans-serif';
  ctx.fillText(String(Math.round(speed * 0.3)), cx, cy + 16);
  ctx.font = '700 13px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillText('km/h', cx, cy + 38);
  if (player.drifting) {
    ctx.fillStyle = player.driftCharge > 0.75 ? '#ffd166' : '#cfd6de';
    ctx.font = '900 15px system-ui, sans-serif';
    ctx.fillText(player.driftCharge > 0.75 ? 'DRIFT BOOST READY!' : 'DRIFTING…', cx, cy - r + 4);
  }
}

function drawStandings() {
  const sorted = updatePositions();
  const w = 168, rowH = 25, x = view.w - w - 18, y = 116;
  panel(x, y, w, rowH * 8 + 16, 'rgba(15,23,36,0.6)');
  sorted.forEach((kart, i) => {
    const ry = y + 12 + i * rowH;
    if (kart.isPlayer) {
      ctx.fillStyle = 'rgba(255,209,102,0.28)';
      roundRect(ctx, x + 6, ry - 3, w - 12, rowH - 2, 7);
      ctx.fill();
    }
    ctx.fillStyle = kart.color;
    ctx.beginPath(); ctx.arc(x + 22, ry + 10, 8, 0, Math.PI * 2); ctx.fill();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = kart.isPlayer ? '900 16px system-ui, sans-serif' : '600 15px system-ui, sans-serif';
    ctx.fillText(`${i + 1}. ${kart.name}${kart.finished ? ' 🏁' : ''}`, x + 38, ry + 16);
  });
}

function drawMessage() {
  const alpha = Math.min(1, game.messageTime / 0.4);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';
  ctx.font = '900 46px system-ui, sans-serif';
  ctx.lineWidth = 8;
  ctx.strokeStyle = 'rgba(15,23,36,0.85)';
  const y = view.h * 0.3;
  ctx.strokeText(game.message, view.w / 2, y);
  ctx.fillStyle = '#ffd166';
  ctx.fillText(game.message, view.w / 2, y);
  ctx.restore();
}

function drawCountdown() {
  const whole = Math.ceil(game.countdown);
  const cx = view.w / 2, cy = 168;
  panel(cx - 128, cy - 58, 256, 116, 'rgba(15,23,36,0.82)');
  for (let i = 0; i < 3; i++) {
    const lit = whole <= 3 - i;
    ctx.fillStyle = lit ? '#e63946' : 'rgba(255,255,255,0.18)';
    ctx.beginPath(); ctx.arc(cx - 68 + i * 68, cy - 18, 26, 0, Math.PI * 2); ctx.fill();
    if (lit) {
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.beginPath(); ctx.arc(cx - 76 + i * 68, cy - 27, 8, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 30px system-ui, sans-serif';
  ctx.fillText(whole >= 1 ? String(whole) : 'GO!', cx, cy + 44);
}

function button(x, y, w, h, label, action, primary = true) {
  ctx.fillStyle = primary ? '#ffb703' : 'rgba(255,255,255,0.14)';
  roundRect(ctx, x, y, w, h, 14);
  ctx.fill();
  ctx.strokeStyle = primary ? '#fff3c4' : 'rgba(255,255,255,0.4)';
  ctx.lineWidth = 2;
  roundRect(ctx, x, y, w, h, 14);
  ctx.stroke();
  ctx.fillStyle = primary ? '#3a2c00' : '#ffffff';
  ctx.font = '900 24px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2 + 1);
  ctx.textBaseline = 'alphabetic';
  game.buttons.push({ x, y, w, h, action });
}

function drawTitle() {
  const w = Math.min(620, view.w - 48);
  const x = 34, y = Math.max(28, view.h / 2 - 308);
  panel(x, y, w, 616, 'rgba(13,24,40,0.86)');
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffd166';
  ctx.font = '900 21px system-ui, sans-serif';
  ctx.fillText('★ STARLIGHT SPEEDWAY ★', x + 38, y + 58);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 76px system-ui, sans-serif';
  ctx.fillText('COMET', x + 34, y + 138);
  ctx.fillStyle = '#4cc9f0';
  ctx.fillText('KART', x + 34, y + 214);
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.font = '600 19px system-ui, sans-serif';
  ctx.fillText('8 karts · 3 laps · item boxes · one finish line.', x + 38, y + 252);
  ctx.fillText('Cross it first.', x + 38, y + 280);

  const lines = [
    ['W A S D / ←↑↓→', 'drive'],
    ['Shift + steer', 'drift — release for a mini-boost'],
    ['Space / click item', 'use the item you picked up'],
    ['Hold mouse', 'steer toward the pointer'],
    ['R', 'reset to track      P pause      M mute'],
  ];
  ctx.font = '700 17px system-ui, sans-serif';
  lines.forEach(([key, what], i) => {
    const ly = y + 326 + i * 31;
    ctx.fillStyle = '#ffd166';
    ctx.fillText(key, x + 38, ly);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText(what, x + 252, ly);
  });
  ctx.font = '600 16px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.fillText('Items: Solar Boost · Bubble Shield · Sticky Jam · Comet Star', x + 38, y + 496);
  button(x + 38, y + 522, 300, 62, '▶  START RACE', () => startCountdown());
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.font = '600 15px system-ui, sans-serif';
  ctx.fillText('or press Enter', x + 360, y + 560);
}

function drawPaused() {
  ctx.fillStyle = 'rgba(8,14,24,0.55)';
  ctx.fillRect(0, 0, view.w, view.h);
  panel(view.w / 2 - 210, view.h / 2 - 150, 420, 300, 'rgba(13,24,40,0.92)');
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 48px system-ui, sans-serif';
  ctx.fillText('PAUSED', view.w / 2, view.h / 2 - 66);
  ctx.font = '600 17px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.fillText(`Lap ${lapOf(player)}/${TOTAL_LAPS} · ${ordinal(player.position)} · ${formatTime(game.raceTime)}`, view.w / 2, view.h / 2 - 30);
  button(view.w / 2 - 140, view.h / 2 + 2, 280, 56, 'RESUME', () => { game.state = 'race'; });
  button(view.w / 2 - 140, view.h / 2 + 72, 280, 56, 'RESTART RACE', () => startCountdown(), false);
}

function drawResults() {
  const sorted = updatePositions();
  const w = 560, h = 560;
  const x = view.w / 2 - w / 2, y = Math.max(20, view.h / 2 - h / 2);
  panel(x, y, w, h, 'rgba(13,24,40,0.92)');
  ctx.textAlign = 'center';
  const pos = player.position;
  ctx.fillStyle = pos === 1 ? '#ffd166' : '#ffffff';
  ctx.font = '900 54px system-ui, sans-serif';
  ctx.fillText(pos === 1 ? '🏆 YOU WIN!' : `FINISHED ${ordinal(pos).toUpperCase()}`, view.w / 2, y + 72);
  ctx.font = '600 18px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillText(`Your time ${formatTime(player.finishTime)} · best lap ${formatTime(player.bestLap)}`, view.w / 2, y + 106);

  // Podium blocks for the top three.
  const podium = [sorted[1], sorted[0], sorted[2]];
  const heights = [58, 86, 42];
  podium.forEach((kart, i) => {
    if (!kart) return;
    const bx = view.w / 2 - 168 + i * 118, by = y + 266;
    ctx.fillStyle = ['#c0c8d4', '#ffd166', '#e0a370'][i];
    roundRect(ctx, bx, by - heights[i], 104, heights[i], 8);
    ctx.fill();
    ctx.fillStyle = kart.color;
    ctx.beginPath(); ctx.arc(bx + 52, by - heights[i] - 24, 19, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 17px system-ui, sans-serif';
    ctx.fillText(kart.name, bx + 52, by - heights[i] - 52);
    ctx.fillStyle = '#1d2735';
    ctx.font = '900 26px system-ui, sans-serif';
    ctx.fillText(String([2, 1, 3][i]), bx + 52, by - heights[i] / 2 + 10);
  });

  sorted.forEach((kart, i) => {
    const ry = y + 300 + i * 24;
    if (kart.isPlayer) {
      ctx.fillStyle = 'rgba(255,209,102,0.3)';
      roundRect(ctx, x + 42, ry - 20, w - 84, 26, 8);
      ctx.fill();
    }
    ctx.fillStyle = kart.color;
    ctx.beginPath(); ctx.arc(x + 74, ry - 6, 9, 0, Math.PI * 2); ctx.fill();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = kart.isPlayer ? '900 18px system-ui, sans-serif' : '600 17px system-ui, sans-serif';
    ctx.fillText(`${i + 1}. ${kart.name}`, x + 94, ry);
    ctx.textAlign = 'right';
    const gap = kart.finished
      ? formatTime(kart.finishTime)
      : `+${Math.max(0, (TOTAL_LAPS * TRACK_LENGTH - kart.progress) / 380).toFixed(1)}s`;
    ctx.fillText(gap, x + w - 58, ry);
    ctx.textAlign = 'center';
  });
  button(view.w / 2 - 160, y + h - 76, 320, 58, '↻  RACE AGAIN', () => startCountdown());
}

function drawConfetti() {
  for (const c of confetti) {
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(c.rot);
    ctx.fillStyle = c.color;
    ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
    ctx.restore();
  }
}

// ---------- screenshot staging ----------
// ?shot=start|play|finish|title&seed=1 arranges a real in-game scene (the game's own
// rendering and state) and freezes it, so screenshots are deterministic.
function stageShot(name) {
  game.frozen = true;
  game.time = 12.34;
  resetRace();
  if (name === 'title') {
    game.state = 'title';
    camera.x = 920; camera.y = 1440;
    camera.zoom = Math.min(view.w / 1560, view.h / 900);
    return;
  }
  if (name === 'start') {
    game.state = 'countdown';
    game.countdown = 1.4;
    game.raceTime = 0;
    camera.x = 880; camera.y = 1430;
    camera.zoom = Math.min(view.w / 1240, view.h / 820);
    updatePositions();
    return;
  }
  if (name === 'play') {
    game.state = 'race';
    game.raceTime = 20.6;
    // Mid-race on the east sweeper, lap 2: player boosting in 2nd, pack around,
    // an item row just ahead and a jam puddle behind.
    const base = TRACK_LENGTH * 1.285;
    const layout = [
      { kart: 1, ahead: 210, lat: -30 },  // Nova leads
      { kart: 0, ahead: 0, lat: 18 },     // player
      { kart: 2, ahead: -150, lat: -38 }, // Luna
      { kart: 3, ahead: -265, lat: 34 },  // Bolt
      { kart: 4, ahead: 330, lat: 42 },   // Miso further up (lapped traffic visual)
      { kart: 5, ahead: -430, lat: -12 },
      { kart: 6, ahead: -560, lat: 40 },
      { kart: 7, ahead: -700, lat: -44 },
    ];
    for (const spot of layout) {
      const kart = karts[spot.kart];
      kart.progress = base + spot.ahead - (spot.kart === 4 ? TRACK_LENGTH * 0 : 0);
      if (spot.kart === 4) kart.progress = base - 1180; // keep ordering honest: Miso is 5th
      const p = pointAt(kart.progress, spot.lat);
      kart.x = p.x; kart.y = p.y; kart.angle = p.angle;
      kart.s = ((kart.progress % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH;
      kart.hint = p.index;
      kart.vx = Math.cos(p.angle) * 430;
      kart.vy = Math.sin(p.angle) * 430;
      kart.lapsDone = 1;
      kart.lap = 2;
    }
    player.boostTime = 1.2;
    player.item = 'shield';
    player.bestLap = 14.8;
    player.shieldTime = 0;
    karts[2].shieldTime = 9;
    const jamP = pointAt(base - 330, 6);
    jams.push({ x: jamP.x, y: jamP.y, owner: karts[3], age: 2, phase: 1.3 });
    for (let i = 0; i < 26; i++) {
      particles.push({
        x: player.x - Math.cos(player.angle) * (30 + i * 4) + (rng() - 0.5) * 22,
        y: player.y - Math.sin(player.angle) * (30 + i * 4) + (rng() - 0.5) * 22,
        vx: 0, vy: 0, life: 0.8, maxLife: 1, size: 4 + rng() * 5,
        color: i % 2 ? '#ffb703' : '#ffe66d',
      });
    }
    camera.x = player.x + Math.cos(player.angle) * 90;
    camera.y = player.y + Math.sin(player.angle) * 90;
    camera.zoom = Math.min(view.w / 1180, view.h / 780);
    updatePositions();
    showMessage('LAP 2 — Solar Boost!', 99);
    return;
  }
  if (name === 'finish') {
    game.state = 'finished';
    game.raceTime = 44.8;
    // Player has just crossed the line first; rivals stream in behind.
    const order = [0, 1, 2, 3, 4, 5, 6, 7];
    order.forEach((kartIndex, i) => {
      const kart = karts[kartIndex];
      kart.progress = TOTAL_LAPS * TRACK_LENGTH + 130 - i * 175;
      const p = pointAt(kart.progress, (i % 2 ? 38 : -38));
      kart.x = p.x; kart.y = p.y; kart.angle = p.angle;
      kart.s = ((kart.progress % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH;
      kart.hint = p.index;
      kart.vx = Math.cos(p.angle) * 380;
      kart.vy = Math.sin(p.angle) * 380;
      kart.lapsDone = TOTAL_LAPS;
      kart.lap = TOTAL_LAPS;
      if (i < 4) {
        kart.finished = true;
        kart.finishOrder = i + 1;
        kart.finishTime = 44.8 + i * 0.9;
      }
    });
    player.bestLap = 14.1;
    player.finishTime = 44.8;
    camera.x = 980; camera.y = 1460;
    camera.zoom = Math.min(view.w / 1280, view.h / 840);
    spawnConfetti(190);
    for (const c of confetti) c.y = rng() * view.h;
    updatePositions();
  }
}

const params = new URLSearchParams(location.search);
const shot = params.get('shot');
resetRace();
if (shot) stageShot(shot);
else {
  game.state = 'title';
  camera.x = 920; camera.y = 1440;
  announce('Comet Kart. Press Enter or click Start Race.');
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!game.frozen) {
    if (game.state === 'paused') engineSound(0, false, false);
    else update(dt);
    if (game.state === 'title' || game.state === 'countdown' || game.state === 'finished') {
      engineSound(0, false, false);
    }
  }
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
