// Drawing helpers: the static scenery is pre-rendered once to an offscreen canvas
// the size of the world, then each frame blits the camera window out of it and
// draws the moving parts (karts, items, particles) on top.

import { centerline, TRACK_WIDTH, TRACK_LENGTH, WORLD, pointAt, mulberry32 } from './track.js';

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function traceCenterline(ctx) {
  ctx.beginPath();
  centerline.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
}

function distToTrack(x, y) {
  let best = Infinity;
  for (let i = 0; i < centerline.length; i += 6) {
    const p = centerline[i];
    const d = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/** Pre-render grass, lake, asphalt, curbs, start line and scenery. Returns a canvas. */
export function buildScenery() {
  const c = document.createElement('canvas');
  c.width = WORLD.w;
  c.height = WORLD.h;
  const ctx = c.getContext('2d');
  const rng = mulberry32(20261222);

  // Grass with mowing stripes.
  const grad = ctx.createLinearGradient(0, 0, WORLD.w, WORLD.h);
  grad.addColorStop(0, '#4da653');
  grad.addColorStop(0.55, '#3f9a4b');
  grad.addColorStop(1, '#358544');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, WORLD.w, WORLD.h);
  ctx.save();
  ctx.translate(WORLD.w / 2, WORLD.h / 2);
  ctx.rotate(-0.5);
  for (let i = -24; i < 24; i++) {
    if (i % 2 === 0) continue;
    ctx.fillStyle = 'rgba(255,255,255,0.045)';
    ctx.fillRect(i * 130, -WORLD.h, 130, WORLD.h * 2);
  }
  ctx.restore();
  // Wildflower speckles.
  const petal = ['#ffd166', '#ff8fab', '#ffffff', '#cdb4f6'];
  for (let i = 0; i < 900; i++) {
    const x = rng() * WORLD.w, y = rng() * WORLD.h;
    if (distToTrack(x, y) < TRACK_WIDTH / 2 + 14) continue;
    ctx.fillStyle = petal[(rng() * petal.length) | 0];
    ctx.globalAlpha = 0.5 + rng() * 0.5;
    ctx.beginPath(); ctx.arc(x, y, 2 + rng() * 2.4, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Lake inside the loop, with a sandy rim and sparkle.
  const lake = { x: 1420, y: 1010, rx: 430, ry: 250, rot: -0.18 };
  ctx.save();
  ctx.translate(lake.x, lake.y);
  ctx.rotate(lake.rot);
  ctx.fillStyle = '#e8d9a0';
  ctx.beginPath(); ctx.ellipse(0, 0, lake.rx + 22, lake.ry + 18, 0, 0, Math.PI * 2); ctx.fill();
  const water = ctx.createRadialGradient(-90, -60, 60, 0, 0, lake.rx);
  water.addColorStop(0, '#7fd4e8');
  water.addColorStop(0.6, '#3aa7c9');
  water.addColorStop(1, '#247b9e');
  ctx.fillStyle = water;
  ctx.beginPath(); ctx.ellipse(0, 0, lake.rx, lake.ry, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 3;
  for (let i = 0; i < 26; i++) {
    const x = (rng() - 0.5) * lake.rx * 1.5, y = (rng() - 0.5) * lake.ry * 1.4;
    ctx.beginPath(); ctx.arc(x, y, 12 + rng() * 30, rng() * 3, rng() * 3 + 1.4); ctx.stroke();
  }
  ctx.restore();

  // Curbs: a wide red stroke, then white dashes over it, then the asphalt.
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  traceCenterline(ctx);
  ctx.strokeStyle = '#c93b3b';
  ctx.lineWidth = TRACK_WIDTH + 30;
  ctx.stroke();
  traceCenterline(ctx);
  ctx.strokeStyle = '#f4f1e8';
  ctx.lineWidth = TRACK_WIDTH + 30;
  ctx.setLineDash([46, 46]);
  ctx.stroke();
  ctx.setLineDash([]);
  traceCenterline(ctx);
  const asphalt = ctx.createLinearGradient(0, 0, 0, WORLD.h);
  asphalt.addColorStop(0, '#565d68');
  asphalt.addColorStop(1, '#454b55');
  ctx.strokeStyle = asphalt;
  ctx.lineWidth = TRACK_WIDTH;
  ctx.stroke();
  // Edge lines and a dashed center guide.
  for (const side of [-1, 1]) {
    ctx.beginPath();
    centerline.forEach((p, i) => {
      const x = p.x - Math.sin(p.angle) * side * (TRACK_WIDTH / 2 - 7);
      const y = p.y + Math.cos(p.angle) * side * (TRACK_WIDTH / 2 - 7);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 4;
    ctx.stroke();
  }
  traceCenterline(ctx);
  ctx.strokeStyle = 'rgba(255,214,90,0.35)';
  ctx.lineWidth = 5;
  ctx.setLineDash([34, 40]);
  ctx.stroke();
  ctx.setLineDash([]);

  drawStartLine(ctx);
  drawGridSlots(ctx);
  drawGrandstand(ctx, rng);
  drawTireStacks(ctx);
  drawTrees(ctx, rng);
  drawFlags(ctx);
  return c;
}

function drawStartLine(ctx) {
  const p = pointAt(0);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.angle);
  const rows = 3, cols = 10, cellW = 16, cellH = TRACK_WIDTH / cols;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      ctx.fillStyle = (r + col) % 2 === 0 ? '#15181d' : '#f7f7f2';
      ctx.fillRect(-rows * cellW / 2 + r * cellW, -TRACK_WIDTH / 2 + col * cellH, cellW, cellH);
    }
  }
  ctx.restore();
  // Start gantry: two posts and a banner across the track, set a little past the
  // line so the checker pattern stays visible.
  const g = pointAt(38);
  const a = pointAt(38, -TRACK_WIDTH / 2 - 26), b = pointAt(38, TRACK_WIDTH / 2 + 26);
  ctx.strokeStyle = '#2b3240';
  ctx.lineWidth = 14;
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  ctx.fillStyle = '#ffd166';
  for (const post of [a, b]) { ctx.beginPath(); ctx.arc(post.x, post.y, 17, 0, Math.PI * 2); ctx.fill(); }
  ctx.save();
  ctx.translate(g.x, g.y);
  ctx.rotate(g.angle + Math.PI / 2);
  ctx.fillStyle = '#1d2735';
  roundRect(ctx, -132, -25, 264, 50, 12); ctx.fill();
  ctx.fillStyle = '#ffd166';
  ctx.font = '900 29px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('★ STARLIGHT ★', 0, 2);
  ctx.restore();
}

/** Painted starting-grid boxes behind the line, matching makeKart's slots. */
function drawGridSlots(ctx) {
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  ctx.lineWidth = 4;
  for (let slot = 0; slot < 8; slot++) {
    const row = Math.floor(slot / 2);
    const lat = slot % 2 === 0 ? -44 : 44;
    const p = pointAt(-78 - row * 72, lat);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.strokeRect(-34, -27, 68, 54);
    ctx.restore();
  }
}

function drawGrandstand(ctx, rng) {
  // South of the start straight: tiered benches, a roof, and a crowd of dots.
  const x = 760, y = 1690, w = 620, h = 118;
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  roundRect(ctx, x - w / 2 + 10, y - h / 2 + 14, w, h, 14); ctx.fill();
  for (let tier = 0; tier < 4; tier++) {
    ctx.fillStyle = ['#8d99ae', '#7d8aa0', '#6d7b92', '#5d6c84'][tier];
    ctx.fillRect(x - w / 2, y - h / 2 + tier * (h / 4), w, h / 4 - 3);
  }
  const crowd = ['#ef476f', '#ffd166', '#06d6a0', '#4cc9f0', '#f8f9fa', '#ff9f1c'];
  for (let i = 0; i < 420; i++) {
    ctx.fillStyle = crowd[(rng() * crowd.length) | 0];
    ctx.beginPath();
    ctx.arc(x - w / 2 + 12 + rng() * (w - 24), y - h / 2 + 10 + rng() * (h - 20), 4.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#c93b3b';
  roundRect(ctx, x - w / 2 - 16, y + h / 2 - 6, w + 32, 26, 10); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 19px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('COMET KART GRAND PRIX', x, y + h / 2 + 8);
}

function drawTireStacks(ctx) {
  const spots = [0.10, 0.135, 0.30, 0.47, 0.58, 0.72, 0.86, 0.93];
  for (const f of spots) {
    for (const side of [-1, 1]) {
      const p = pointAt(TRACK_LENGTH * f, side * (TRACK_WIDTH / 2 + 42));
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = i % 2 ? '#f4f1e8' : '#c93b3b';
        ctx.beginPath(); ctx.arc(p.x, p.y, 21 - i * 2.5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#2b2f36';
        ctx.beginPath(); ctx.arc(p.x, p.y, 10 - i * 1.4, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
}

function drawTrees(ctx, rng) {
  let placed = 0, guard = 0;
  while (placed < 150 && guard++ < 4000) {
    const x = 50 + rng() * (WORLD.w - 100), y = 50 + rng() * (WORLD.h - 100);
    if (distToTrack(x, y) < TRACK_WIDTH / 2 + 66) continue;
    if (Math.hypot((x - 1420) / 470, (y - 1010) / 290) < 1.05) continue; // keep the lake clear
    if (Math.abs(x - 760) < 380 && Math.abs(y - 1690) < 110) continue; // grandstand
    const r = 24 + rng() * 26;
    ctx.fillStyle = 'rgba(0,0,0,0.20)';
    ctx.beginPath(); ctx.ellipse(x + r * 0.35, y + r * 0.4, r, r * 0.72, 0, 0, Math.PI * 2); ctx.fill();
    const greens = ['#2e7d43', '#35914e', '#43a35c', '#27703b'];
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = greens[(rng() * greens.length) | 0];
      ctx.beginPath();
      ctx.arc(x + (rng() - 0.5) * r, y + (rng() - 0.5) * r, r * (0.5 + rng() * 0.34), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.beginPath(); ctx.arc(x - r * 0.24, y - r * 0.3, r * 0.34, 0, Math.PI * 2); ctx.fill();
    placed++;
  }
}

function drawFlags(ctx) {
  const colors = ['#ef476f', '#ffd166', '#06d6a0', '#4cc9f0'];
  for (let i = 0; i < 28; i++) {
    const s = (TRACK_LENGTH * i) / 28 + 90;
    const side = i % 2 ? 1 : -1;
    const p = pointAt(s, side * (TRACK_WIDTH / 2 + 58));
    ctx.strokeStyle = '#e8e4d8';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x, p.y - 52); ctx.stroke();
    ctx.fillStyle = colors[i % colors.length];
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - 52);
    ctx.lineTo(p.x + 34, p.y - 42);
    ctx.lineTo(p.x, p.y - 32);
    ctx.closePath(); ctx.fill();
  }
}

/** A kart seen from above, nose pointing along +x before rotation. */
export function drawKart(ctx, kart, time) {
  ctx.save();
  ctx.translate(kart.x, kart.y);
  // Soft shadow stays on the ground even while the kart spins.
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath(); ctx.ellipse(5, 9, 30, 21, kart.angle, 0, Math.PI * 2); ctx.fill();
  ctx.rotate(kart.angle + (kart.spinVisual || 0));

  // Boost flames behind the exhausts.
  if (kart.boostTime > 0 || kart.starTime > 0) {
    const flick = 0.75 + Math.sin(time * 42 + kart.x) * 0.3;
    for (const oy of [-10, 10]) {
      const grad = ctx.createLinearGradient(-24, oy, -24 - 52 * flick, oy);
      grad.addColorStop(0, 'rgba(255,240,170,0.95)');
      grad.addColorStop(0.45, 'rgba(255,150,40,0.85)');
      grad.addColorStop(1, 'rgba(255,70,30,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(-22, oy - 7);
      ctx.lineTo(-24 - 54 * flick, oy);
      ctx.lineTo(-22, oy + 7);
      ctx.closePath(); ctx.fill();
    }
  }

  // Wheels (front pair steers).
  ctx.fillStyle = '#1b1e24';
  const wheel = (x, y, steer) => {
    ctx.save(); ctx.translate(x, y); ctx.rotate(steer || 0);
    roundRect(ctx, -9, -6, 18, 12, 4); ctx.fill();
    ctx.fillStyle = '#cfd6de';
    ctx.beginPath(); ctx.arc(0, 0, 3.4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1b1e24';
    ctx.restore();
  };
  wheel(17, -19, kart.steerVisual * 0.45);
  wheel(17, 19, kart.steerVisual * 0.45);
  wheel(-17, -20, 0);
  wheel(-17, 20, 0);

  // Body: nose cone, side pods, seat and rear wing in the kart's livery.
  ctx.fillStyle = kart.color;
  ctx.beginPath();
  ctx.moveTo(30, 0);
  ctx.quadraticCurveTo(28, -15, 8, -17);
  ctx.lineTo(-20, -17);
  ctx.quadraticCurveTo(-27, 0, -20, 17);
  ctx.lineTo(8, 17);
  ctx.quadraticCurveTo(28, 15, 30, 0);
  ctx.fill();
  ctx.fillStyle = kart.accent;
  ctx.beginPath();
  ctx.moveTo(30, 0);
  ctx.quadraticCurveTo(24, -8, 4, -8);
  ctx.lineTo(4, 8);
  ctx.quadraticCurveTo(24, 8, 30, 0);
  ctx.fill();
  // Racing stripe + number roundel.
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillRect(-24, -3.4, 34, 6.8);
  ctx.beginPath(); ctx.arc(14, 0, 8.6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#1d2735';
  ctx.font = '900 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(kart.number), 14, 0.5);
  // Seat, driver torso and helmet.
  ctx.fillStyle = '#23272f';
  roundRect(ctx, -18, -11, 20, 22, 6); ctx.fill();
  ctx.fillStyle = kart.accent;
  ctx.beginPath(); ctx.arc(-6, 0, 10.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = kart.color;
  ctx.beginPath(); ctx.arc(-4, 0, 8.6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(20,28,40,0.9)';
  ctx.beginPath(); ctx.arc(0.5, 0, 5.6, -1.15, 1.15); ctx.lineTo(-4, 0); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath(); ctx.arc(-7, -3.4, 2.6, 0, Math.PI * 2); ctx.fill();
  // Rear wing.
  ctx.fillStyle = kart.accent;
  roundRect(ctx, -29, -19, 8, 38, 3); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillRect(-27.5, -19, 3, 38);

  // Bubble shield.
  if (kart.shieldTime > 0) {
    const pulse = 1 + Math.sin(time * 6) * 0.04;
    ctx.strokeStyle = 'rgba(120,220,255,0.9)';
    ctx.lineWidth = 3.5;
    ctx.fillStyle = 'rgba(120,220,255,0.16)';
    ctx.beginPath(); ctx.arc(0, 0, 40 * pulse, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, 34 * pulse, -2.4, -1.5); ctx.stroke();
  }
  // Star power sparkle ring.
  if (kart.starTime > 0) {
    ctx.fillStyle = '#ffe66d';
    for (let i = 0; i < 6; i++) {
      const a = time * 7 + (i * Math.PI) / 3;
      drawStar(ctx, Math.cos(a) * 38, Math.sin(a) * 38, 7, a);
    }
  }
  ctx.restore();

  // Name tag (kept upright, player highlighted).
  ctx.save();
  ctx.translate(kart.x, kart.y - 44);
  ctx.font = kart.isPlayer ? '900 17px system-ui, sans-serif' : '700 14px system-ui, sans-serif';
  const label = kart.isPlayer ? '▼ YOU' : kart.name;
  const w = ctx.measureText(label).width + 16;
  ctx.fillStyle = kart.isPlayer ? 'rgba(255,209,102,0.95)' : 'rgba(18,24,34,0.62)';
  roundRect(ctx, -w / 2, -12, w, 24, 12); ctx.fill();
  ctx.fillStyle = kart.isPlayer ? '#1d2735' : '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 0, 1);
  ctx.restore();
}

export function drawStar(ctx, x, y, r, rot = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 ? r * 0.45 : r;
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    i === 0 ? ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad)
            : ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Floating item box: a glowing comet-crate with a question mark. */
export function drawItemBox(ctx, box, time) {
  if (!box.active) return;
  const bob = Math.sin(time * 3.2 + box.phase) * 5;
  ctx.save();
  ctx.translate(box.x, box.y + bob);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath(); ctx.ellipse(0, 26 - bob, 22, 8, 0, 0, Math.PI * 2); ctx.fill();
  const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 44);
  glow.addColorStop(0, 'rgba(255,230,140,0.55)');
  glow.addColorStop(1, 'rgba(255,230,140,0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(0, 0, 44, 0, Math.PI * 2); ctx.fill();
  ctx.rotate(Math.sin(time * 2.1 + box.phase) * 0.16);
  const grad = ctx.createLinearGradient(-20, -20, 20, 20);
  grad.addColorStop(0, '#ffe66d');
  grad.addColorStop(0.55, '#ffb703');
  grad.addColorStop(1, '#fb8500');
  ctx.fillStyle = grad;
  roundRect(ctx, -21, -21, 42, 42, 9); ctx.fill();
  ctx.strokeStyle = '#fff3c4';
  ctx.lineWidth = 3;
  roundRect(ctx, -21, -21, 42, 42, 9); ctx.stroke();
  ctx.strokeStyle = 'rgba(160,90,0,0.55)';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(-21, 0); ctx.lineTo(21, 0);
  ctx.moveTo(0, -21); ctx.lineTo(0, 21);
  ctx.stroke();
  ctx.fillStyle = '#7a3c00';
  ctx.font = '900 30px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('?', 0, 2);
  ctx.restore();
}

/** A dropped Sticky Jam puddle. */
export function drawJam(ctx, jam, time) {
  ctx.save();
  ctx.translate(jam.x, jam.y);
  ctx.fillStyle = 'rgba(150,40,120,0.88)';
  ctx.beginPath();
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const r = 24 + Math.sin(i * 2.7 + jam.phase) * 6;
    i === 0 ? ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r * 0.78)
            : ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r * 0.78);
  }
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,170,225,0.75)';
  ctx.beginPath(); ctx.ellipse(-7, -6, 9, 5, -0.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#ffd6f2';
  ctx.font = '900 15px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('JAM', 0, 3 + Math.sin(time * 4 + jam.phase) * 1.5);
  ctx.restore();
}
