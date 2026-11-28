// Payday Panic — a tiny hand-written tile/sprite engine. 256x224 internal
// pixels, 16px tiles, scaled up with nearest-neighbour.
import { drawText, textWidth } from './pixfont.js';
import { drawSprite, sprite } from './sprites.js';
import { sfx } from './audio.js';

export const W = 256;
export const H = 224;
const T = 16;
const TOP = 16; // HUD strip
const COLS = 16;
const ROWS = 13;

// ------------------------------------------------------------------ levels
export const LEVELS = {
  1: {
    name: 'BRICK KILN', place: 'Kiln, rural Sindh', boss: 'THE MUNSHI', item: 'brick', theme: 'kiln', quota: 5, time: 60,
    trickAt: 0.4, trickSay: ['LET ME JUST FIX', 'YOUR HOURS...'], trickName: 'Forges the ledger',
    bossPal: { w: '#f1ead6', h: '#f1ead6' },
    goal: 'Carry bricks from the moulds to the kiln. Dodge the fire vents.',
    map: [
      '################',
      '#L.B..#....KKKK#',
      '#.....#....KKKK#',
      '#..........KDDK#',
      '#...F.......F..#',
      '#..............#',
      '#PP.....F......#',
      '#PP............#',
      '#......##...F..#',
      '#..F...##......#',
      '#..............#',
      '#C........F....#',
      '################',
    ],
  },
  2: {
    name: 'KARACHI SITE', place: 'Construction site, Karachi', boss: 'THE THEKEDAR', item: 'cement', theme: 'site', quota: 6, time: 60,
    trickAt: 1.1, trickSay: ['PAYDAY? COME', 'BACK TOMORROW!'], trickName: 'Disappears on payday',
    bossPal: { w: '#ff8c42', h: '#f4f8ff' },
    goal: 'Haul cement bags up to the lift. Watch for falling debris.',
    map: [
      '################',
      '#SSSSSSSS.....X#',
      '#S..D..DS......#',
      '#S......S..B...#',
      '#SS.SS.SS......#',
      '#..............#',
      '#..............#',
      '#.....#####....#',
      '#..............#',
      '#PP............#',
      '#PP...........C#',
      '#..............#',
      '################',
    ],
  },
  3: {
    name: 'FACTORY', place: 'Garment factory floor', boss: 'THE MANAGER', item: 'box', theme: 'factory', quota: 6, time: 60,
    trickAt: 0.4, trickSay: ['HALF THE MINIMUM.', 'TAKE IT OR LEAVE.'], trickName: 'Offers half the minimum wage',
    bossPal: { w: '#3b4558', h: '#0b1020', y: '#ff4d5e' },
    goal: 'Move boxes from the belt to the loading dock. Mind the presses.',
    map: [
      '################',
      '#B..#..........#',
      '#...#.>>>>>>>v.#',
      '#...#........v.#',
      '#.......PP...v.#',
      '###.#........v.#',
      '#.....<<<<<<<<.#',
      '#..F...........#',
      '#.^.......F..DD#',
      '#.^..........DD#',
      '#.^....F.......#',
      '#C^............#',
      '################',
    ],
  },
  4: {
    name: 'VILLAGE ROAD', place: 'Rural road works, job scheme', boss: 'THE SUPERVISOR', item: 'basket', theme: 'village', quota: 6, time: 60,
    trickAt: 1.1, trickSay: ['NO SIGNAL,', 'NO ATTENDANCE!'], trickName: 'Signal dies at clock-out',
    bossPal: { w: '#7fbf6a', h: '#f4f8ff' },
    goal: 'Carry soil from the pit to the road repair. Cross traffic carefully.',
    map: [
      '################',
      '#TT...DDDD...TA#',
      '#T.....B......T#',
      '#..............#',
      '#==============#',
      '#==============#',
      '#..............#',
      '#==============#',
      '#==============#',
      '#..............#',
      '#T....PP......T#',
      '#C....PP...H..T#',
      '################',
    ],
  },
};

const SOLID = new Set(['#', 'K', 'S', 'L', 'T', 'H', 'A', 'C']);
const hash = (x, y, s = 0) => { let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };

// ------------------------------------------------------------------ tiles
const THEME = {
  kiln: { floor: ['#c9935f', '#b9814f', '#d8a674'], wall: '#8e3f1e', mortar: '#5a2a12', bg: '#2a1408' },
  site: { floor: ['#b8ad98', '#a89c86', '#c9bfac'], wall: '#0054d0', mortar: '#012255', bg: '#1b2433' },
  factory: { floor: ['#5d6b7f', '#56637a', '#66758a'], wall: '#2c3442', mortar: '#1b2029', bg: '#10141c' },
  village: { floor: ['#4f9a3f', '#468c37', '#5fb04c'], wall: '#2f6b2a', mortar: '#1d4a1a', bg: '#10240e' },
};

function px(ctx, c, x, y, w = 1, h = 1) { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); }

function drawFloor(ctx, th, x, y, gx, gy) {
  const t = THEME[th];
  px(ctx, t.floor[0], x, y, T, T);
  for (let i = 0; i < 7; i++) {
    const a = hash(gx, gy, i), b = hash(gx, gy, i + 40);
    px(ctx, t.floor[i % 2 ? 1 : 2], x + Math.floor(a * 15), y + Math.floor(b * 15), i % 3 ? 1 : 2, 1);
  }
  if (th === 'factory') { px(ctx, '#4e5a6b', x, y, T, 1); px(ctx, '#4e5a6b', x, y, 1, T); }
  if (th === 'village' && hash(gx, gy, 9) > 0.7) { px(ctx, '#7dcf62', x + 5, y + 6, 1, 2); px(ctx, '#7dcf62', x + 7, y + 5, 1, 3); }
  if (th === 'kiln' && hash(gx, gy, 9) > 0.8) { px(ctx, '#a86b3c', x + 3, y + 9, 4, 2); }
}

function drawWall(ctx, th, x, y, gx, gy) {
  const t = THEME[th];
  if (th === 'village') {
    px(ctx, '#2f6b2a', x, y, T, T);
    for (let i = 0; i < 10; i++) px(ctx, i % 2 ? '#3f8a37' : '#1d4a1a', x + Math.floor(hash(gx, gy, i) * 14), y + Math.floor(hash(gx, gy, i + 9) * 14), 2, 2);
    return;
  }
  if (th === 'site') {
    // site hoarding in ShiftProof blue
    px(ctx, '#0054d0', x, y, T, T);
    px(ctx, '#007bfc', x, y + 2, T, 2);
    px(ctx, '#f4f8ff', x, y + 11, T, 1);
    px(ctx, '#012255', x + 15, y, 1, T);
    return;
  }
  if (th === 'factory') {
    px(ctx, '#2c3442', x, y, T, T);
    for (let i = 0; i < T; i += 4) { px(ctx, '#ffcc33', x + i, y + 12, 2, 4); px(ctx, '#0b1020', x + i + 2, y + 12, 2, 4); }
    px(ctx, '#7a8599', x + 3, y + 4, 1, 1); px(ctx, '#7a8599', x + 12, y + 4, 1, 1);
    return;
  }
  // brick
  px(ctx, t.mortar, x, y, T, T);
  for (let r = 0; r < 4; r++) {
    const off = r % 2 ? 4 : 0;
    for (let c = -1; c < 3; c++) {
      const bx = x + c * 8 + off;
      const x0 = Math.max(x, bx), x1 = Math.min(x + T, bx + 7);
      if (x1 > x0) px(ctx, hash(gx * 4 + c, gy * 4 + r) > 0.5 ? t.wall : '#a14a24', x0, y + r * 4, x1 - x0, 3);
    }
  }
}

function drawStatic(ctx, ch, th, x, y, gx, gy) {
  if (ch === '#') return drawWall(ctx, th, x, y, gx, gy);
  drawFloor(ctx, th, x, y, gx, gy);
  switch (ch) {
    case 'K': // kiln body with arches
      px(ctx, '#5a2a12', x, y, T, T);
      for (let r = 0; r < 4; r++) for (let c = 0; c < 2; c++) px(ctx, hash(gx + c, gy + r) > 0.5 ? '#7a3417' : '#8e3f1e', x + c * 8 + (r % 2) * 3, y + r * 4, 6, 3);
      if (gy === 2) { px(ctx, '#0b1020', x + 4, y + 7, 8, 9); px(ctx, '#ff8c42', x + 6, y + 11, 4, 5); }
      break;
    case 'L': // munshi's desk with ledger
      px(ctx, '#5a3a1a', x, y + 4, T, 10); px(ctx, '#8b5a2b', x, y + 4, T, 2);
      px(ctx, '#f4f8ff', x + 3, y + 1, 10, 5); px(ctx, '#ff4d5e', x + 7, y + 1, 1, 5);
      px(ctx, '#3b4558', x + 4, y + 2, 2, 1); px(ctx, '#3b4558', x + 9, y + 3, 3, 1);
      break;
    case 'S': // scaffold
      px(ctx, '#3b4558', x, y, T, T);
      px(ctx, '#9aa6b8', x + 1, y, 2, T); px(ctx, '#9aa6b8', x + 13, y, 2, T);
      px(ctx, '#c98f00', x, y + 6, T, 3); px(ctx, '#ffcc33', x, y + 6, T, 1);
      for (let i = 0; i < T; i++) if ((i + gy) % 8 < 2) px(ctx, '#7a8599', x + i, y + 10 + (i % 4), 1, 1);
      break;
    case 'T':
      px(ctx, '#5a3a1a', x + 6, y + 9, 4, 7);
      px(ctx, '#1d6b3c', x + 1, y + 1, 14, 10); px(ctx, '#3ddc84', x + 3, y + 2, 5, 3); px(ctx, '#145a2f', x + 2, y + 8, 12, 3);
      break;
    case 'H': // hut
      px(ctx, '#c4683a', x + 1, y + 6, 14, 10); px(ctx, '#e0c08a', x, y + 2, T, 5); px(ctx, '#8e3f1e', x + 6, y + 10, 4, 6);
      break;
    case 'A': // phone tower
      px(ctx, '#7a8599', x + 7, y + 2, 2, 14); px(ctx, '#7a8599', x + 4, y + 6, 8, 1); px(ctx, '#7a8599', x + 5, y + 10, 6, 1);
      break;
    case 'X': // gate barrier
      for (let i = 0; i < T; i += 4) { px(ctx, '#ff4d5e', x + i, y + 6, 2, 3); px(ctx, '#f4f8ff', x + i + 2, y + 6, 2, 3); }
      break;
    case '=': { // road
      px(ctx, '#6e5f4d', x, y, T, T);
      for (let i = 0; i < 6; i++) px(ctx, '#7f6f5b', x + Math.floor(hash(gx, gy, i) * 15), y + Math.floor(hash(gx, gy, i + 7) * 15), 2, 1);
      if (gy === 5 || gy === 8) px(ctx, '#e0c08a', x + 2, y + 15, 8, 1);
      break;
    }
    case 'P': {
      const it = th === 'kiln' ? 'brick' : th === 'site' ? 'cement' : th === 'factory' ? 'box' : 'basket';
      if (th === 'village') { px(ctx, '#5a3a1a', x + 1, y + 1, 14, 14); px(ctx, '#3d2610', x + 3, y + 3, 10, 10); }
      ctx.drawImage(sprite(it), x + 1, y + 6); ctx.drawImage(sprite(it), x + 7, y + 8); ctx.drawImage(sprite(it), x + 4, y + 2);
      break;
    }
    case 'D': // drop zone
      if (th === 'kiln') { px(ctx, '#2a1408', x, y, T, T); px(ctx, '#5a2a12', x + 1, y + 13, 14, 3); }
      else if (th === 'site') { px(ctx, '#3b4558', x, y, T, T); px(ctx, '#ffcc33', x, y, T, 2); px(ctx, '#ffcc33', x, y + 14, T, 2); px(ctx, '#7a8599', x + 2, y + 4, 12, 9); }
      else if (th === 'factory') { for (let i = 0; i < T; i += 4) { px(ctx, '#ffcc33', x + i, y, 2, T); px(ctx, '#2c3442', x + i + 2, y, 2, T); } px(ctx, '#5d6b7f', x + 2, y + 2, 12, 12); }
      else { px(ctx, '#6e5f4d', x, y, T, T); px(ctx, '#3d2610', x + 3 + Math.floor(hash(gx, gy) * 5), y + 5, 7, 5); px(ctx, '#e0c08a', x, y, T, 1); }
      break;
    default: break;
  }
}

// ------------------------------------------------------------------ the game
export function createGame(canvas, hooks = {}) {
  const ctx = canvas.getContext('2d');
  canvas.width = W;
  canvas.height = H;
  ctx.imageSmoothingEnabled = false;
  const bg = document.createElement('canvas');
  bg.width = W; bg.height = H;
  const bgx = bg.getContext('2d');

  const input = { up: false, down: false, left: false, right: false };
  let S = null; // level state
  let raf = 0;
  let last = 0;
  let running = false;

  function tileAt(px_, py_) {
    const gx = Math.floor(px_ / T), gy = Math.floor((py_ - TOP) / T);
    if (gy < 0 || gy >= ROWS || gx < 0 || gx >= COLS) return '#';
    return S.map[gy][gx];
  }
  const solidAt = (x, y) => SOLID.has(tileAt(x, y));
  function blocked(x, y) {
    return solidAt(x - 4, y - 5) || solidAt(x + 4, y - 5) || solidAt(x - 4, y) || solidAt(x + 4, y);
  }
  function moveBody(b, dx, dy) {
    if (dx && !blocked(b.x + dx, b.y)) b.x += dx; else if (dx) b.stuck = (b.stuck || 0) + 1;
    if (dy && !blocked(b.x, b.y + dy)) b.y += dy; else if (dy) b.stuck = (b.stuck || 0) + 1;
  }
  const center = (gx, gy) => ({ x: gx * T + 8, y: TOP + gy * T + 12 });

  function find(ch) {
    const out = [];
    S.map.forEach((row, gy) => [...row].forEach((c, gx) => { if (c === ch) out.push({ gx, gy, ...center(gx, gy) }); }));
    return out;
  }

  function start(levelNum) {
    const L = LEVELS[levelNum];
    S = {
      n: levelNum, L, map: L.map.slice(0, ROWS),
      phase: 'clockin', t: 0, workT: 0, timeLeft: L.time, delivered: 0, hearts: 3, inv: 0, carrying: false,
      score: 0, msgs: [], parts: [], hazards: [], vehicles: [], debris: [], debrisT: 1.2, vehT: 0,
      trickDone: false, trickWaiting: false, pausedUntil: 0, signal: true, endT: 0, win: false,
      clockedInAt: null, checkInTime: null, scanAnim: 0, bossGone: false, car: null, zap: 0, stats: {},
    };
    const C = find('C')[0];
    S.clock = { x: C.x, y: C.y - 4 };
    const spot = [[16, 0], [-16, 0], [0, -16], [0, 16], [16, -16], [-16, -16]].map(([ox, oy]) => ({ x: C.x + ox, y: C.y + oy })).find((q) => !blocked(q.x, q.y)) || { x: C.x, y: C.y - 16 };
    S.player = { x: spot.x, y: spot.y, face: 1, walk: 0 };
    const B = find('B')[0] || find('L')[0];
    S.bossHome = B;
    S.boss = { x: B.x, y: B.y, face: -1, walk: 0, mode: 'patrol', target: null, cd: 0, say: null, sayT: 0 };
    S.picks = find('P');
    S.drops = find('D');
    S.vents = [...find('F')].map((v, i) => ({ ...v, phase: hash(v.gx, v.gy) * 3 + i * 0.37 }));
    S.lanes = [];
    if (L.theme === 'village') S.lanes = [4, 5, 7, 8].map((gy, i) => ({ gy, dir: i % 2 ? -1 : 1, speed: [38, 52, 30, 46][i], next: i * 0.7 }));
    const exit = find('X')[0];
    if (exit) S.car = { x: exit.x - 18, y: exit.y + 18, vx: 0, gone: false };
    // static background
    bgx.fillStyle = THEME[L.theme].bg;
    bgx.fillRect(0, 0, W, H);
    S.map.forEach((row, gy) => [...row].forEach((ch, gx) => drawStatic(bgx, ch, L.theme, gx * T, TOP + gy * T, gx, gy)));
    say(`CLOCK IN AT THE QR POST`, 3);
    running = true;
    last = performance.now();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(loop);
  }

  function stop() { running = false; cancelAnimationFrame(raf); }

  function say(text, secs = 2, color = '#ffcc33') { S.msgs.push({ text, t: secs, color }); if (S.msgs.length > 2) S.msgs.shift(); }
  function burst(x, y, color, n = 8) {
    for (let i = 0; i < n; i++) S.parts.push({ x, y, vx: (Math.random() - 0.5) * 80, vy: -Math.random() * 70 - 10, t: 0.6 + Math.random() * 0.4, color });
  }

  function hurt() {
    if (S.inv > 0 || S.phase === 'done') return;
    S.hearts--;
    S.inv = 1.6;
    sfx('hit');
    burst(S.player.x, S.player.y - 8, '#ff4d5e', 10);
    if (S.carrying) { S.carrying = false; say('DROPPED IT!', 1.2, '#ff4d5e'); }
    if (S.hearts <= 0) {
      say('KNOCKED OUT!', 3, '#ff4d5e');
      S.win = false;
      if (S.phase === 'work' || S.phase === 'clockout') autoClockOut();
      else finish();
    }
  }

  function autoClockOut() {
    // Even a lost shift is clocked out: verified minutes are still paid.
    S.phase = 'done';
    S.endT = 2.2;
    hooks.onClockOut?.(S.n, { auto: true, signal: S.signal });
  }
  function finish() { S.phase = 'done'; S.endT = 2.2; }

  // public: called by main when the contract answered the boss trick
  function blocked_(res) {
    if (!S) return;
    S.zap = 2.4;
    S.boss.say = null;
    sfx('blocked');
    burst(S.boss.x, S.boss.y - 10, '#007bfc', 18);
    S.boss.mode = S.n === 2 ? 'gone' : 'patrol';
  }

  function pauseFor(sec) { if (S) S.pausedUntil = S.t + sec; }

  // ---------------------------------------------------------------- update
  function update(dt) {
    S.t += dt;
    if (S.t < S.pausedUntil) { updateParts(dt); return; }
    const p = S.player;
    const L = S.L;
    for (const m of S.msgs) m.t -= dt;
    S.msgs = S.msgs.filter((m) => m.t > 0);
    if (S.inv > 0) S.inv -= dt;
    if (S.zap > 0) S.zap -= dt;
    if (S.scanAnim > 0) S.scanAnim -= dt;

    // movement
    let dx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    let dy = (input.down ? 1 : 0) - (input.up ? 1 : 0);
    if (dx && dy) { dx *= 0.7071; dy *= 0.7071; }
    const sp = S.phase === 'done' ? 0 : 66;
    if (dx || dy) { p.walk += dt * 10; if (dx) p.face = dx > 0 ? 1 : -1; } else p.walk = 0;
    moveBody(p, dx * sp * dt, dy * sp * dt);

    // conveyors
    const under = tileAt(p.x, p.y - 2);
    const belt = { '>': [1, 0], '<': [-1, 0], '^': [0, -1], v: [0, 1] }[under];
    if (belt && S.phase !== 'done') moveBody(p, belt[0] * 36 * dt, belt[1] * 36 * dt);

    // clock post
    const nearClock = Math.hypot(p.x - S.clock.x, p.y - S.clock.y) < 20;
    if (nearClock && S.phase === 'clockin') {
      S.phase = 'work';
      S.scanAnim = 0.8;
      sfx('clock');
      const info = hooks.onClockIn?.(S.n) || {};
      S.checkInTime = info.siteTime || Math.floor(Date.now() / 1000);
      S.clockedInAt = S.t;
      say('CLOCKED IN - SHIFT STARTED', 2.2, '#3ddc84');
    } else if (nearClock && S.phase === 'clockout') {
      S.scanAnim = 0.8;
      sfx(S.signal ? 'clock' : 'nosignal');
      hooks.onClockOut?.(S.n, { auto: false, signal: S.signal });
      say(S.signal ? 'CLOCKED OUT!' : 'NO SIGNAL - PROOF SAVED', 3, S.signal ? '#3ddc84' : '#ffcc33');
      S.phase = 'done';
      S.endT = S.n === 2 ? 3.4 : 2.2;
      if (S.n === 2) { S.boss.mode = 'flee'; S.boss.say = L.trickSay; S.boss.sayT = 2.5; hooks.onTrick?.(S.n); }
    }

    if (S.phase === 'work') {
      S.workT += dt;
      S.timeLeft = Math.max(0, L.time - S.workT);
      // pick up / drop
      if (!S.carrying && S.picks.some((q) => Math.abs(q.x - p.x) < 13 && Math.abs(q.y - p.y) < 13)) { S.carrying = true; sfx('pick'); }
      if (S.carrying && S.drops.some((q) => Math.abs(q.x - p.x) < 13 && Math.abs(q.y - p.y) < 14)) {
        S.carrying = false; S.delivered++; S.score += 100; sfx('drop'); burst(p.x, p.y - 14, '#ffcc33', 10);
        say(`+1  ${S.delivered}/${L.quota}`, 1, '#ffcc33');
        if (S.delivered >= L.quota) { S.win = true; S.phase = 'clockout'; say('QUOTA DONE! CLOCK OUT', 3, '#3ddc84'); onClockoutPhase(); }
      }
      if (S.timeLeft <= 0) { S.win = S.delivered >= L.quota; S.phase = 'clockout'; say('SHIFT OVER! CLOCK OUT', 3, '#ffcc33'); onClockoutPhase(); }
      // the boss's trick
      if (!S.trickDone && L.trickAt < 1 && (S.workT > L.time * L.trickAt || S.delivered >= 2)) {
        S.trickDone = true;
        S.boss.mode = 'trick';
        S.boss.target = S.bossHome;
      }
    }

    updateBoss(dt);
    updateHazards(dt);
    updateParts(dt);

    if (S.phase === 'done') {
      S.endT -= dt;
      if (S.endT <= 0 && running) {
        running = false;
        hooks.onEnd?.({ level: S.n, win: S.win, delivered: S.delivered, quota: L.quota, hearts: S.hearts, score: S.score + (S.win ? S.hearts * 50 + Math.round(S.timeLeft) * 5 : 0) });
      }
    }
  }

  function onClockoutPhase() {
    if (S.L.trickAt < 1 && !S.trickCalled) {
      // finished before the boss got to it: he tries it right now
      S.trickDone = true; S.trickCalled = true;
      S.boss.mode = 'performing'; S.boss.say = S.L.trickSay; S.boss.sayT = 99;
      hooks.onTrick?.(S.n);
    }
    if (S.n === 4) { S.signal = false; sfx('nosignal'); say('SIGNAL LOST!', 2.5, '#ff4d5e'); }
  }

  function updateBoss(dt) {
    const b = S.boss;
    const p = S.player;
    if (b.sayT > 0) b.sayT -= dt;
    if (b.cd > 0) b.cd -= dt;
    if (b.mode === 'gone' || S.bossGone) return;
    let tx, ty, sp = 30;
    if (b.mode === 'trick' || b.mode === 'performing') {
      tx = S.bossHome.x; ty = S.bossHome.y + 14; sp = 55;
      if (b.mode === 'trick' && Math.hypot(b.x - tx, b.y - ty) < 6) {
        b.mode = 'performing'; b.say = S.L.trickSay; b.sayT = 99;
        if (!S.trickCalled) { S.trickCalled = true; hooks.onTrick?.(S.n); }
      }
      if (b.mode === 'performing') { b.walk = 0; return; }
    } else if (b.mode === 'flee') {
      if (S.car && !S.car.gone) {
        tx = S.car.x; ty = S.car.y; sp = 80;
        if (Math.hypot(b.x - tx, b.y - ty) < 10) { S.bossGone = true; S.car.vx = 120; sfx('steal'); }
      } else { S.bossGone = true; return; }
    } else {
      const d = Math.hypot(p.x - b.x, p.y - b.y);
      if (d < 80 && S.carrying && b.cd <= 0) { tx = p.x; ty = p.y; sp = 34; } else {
        if (!b.target || Math.hypot(b.x - b.target.x, b.y - b.target.y) < 6 || (b.stuck || 0) > 30) {
          b.stuck = 0;
          for (let i = 0; i < 20; i++) {
            const gx = 1 + Math.floor(Math.random() * 14), gy = 1 + Math.floor(Math.random() * 11);
            if (!SOLID.has(S.map[gy][gx])) { b.target = center(gx, gy); break; }
          }
        }
        tx = b.target.x; ty = b.target.y; sp = 26;
      }
      if (d < 10 && S.carrying && b.cd <= 0 && S.phase === 'work') {
        S.carrying = false; b.cd = 2.5; b.say = ['MINE!']; b.sayT = 1.2; sfx('steal');
        burst(p.x, p.y - 14, '#c4683a', 6);
      }
    }
    const ddx = tx - b.x, ddy = ty - b.y, dd = Math.hypot(ddx, ddy) || 1;
    if (dd > 2) {
      moveBody(b, (ddx / dd) * sp * dt, (ddy / dd) * sp * dt);
      b.walk += dt * 8; b.face = ddx > 0 ? 1 : -1;
    } else b.walk = 0;
  }

  function updateHazards(dt) {
    const p = S.player;
    const L = S.L;
    const active = S.phase !== 'clockin' && S.phase !== 'done';
    // vents / presses
    for (const v of S.vents) {
      const c = (S.t + v.phase) % 3.2;
      v.state = c < 0.6 ? 'warn' : c < 1.6 ? 'on' : 'off';
      if (active && v.state === 'on' && Math.abs(p.x - v.x) < 8 && Math.abs(p.y - 4 - (v.y - 4)) < 8) hurt();
    }
    // falling debris
    if (L.theme === 'site' && active) {
      S.debrisT -= dt;
      if (S.debrisT <= 0) {
        S.debrisT = 1.1 + Math.random() * 0.8;
        const x = Math.max(20, Math.min(W - 20, p.x + (Math.random() - 0.5) * 70));
        const y = Math.max(TOP + 20, Math.min(H - 20, p.y + (Math.random() - 0.5) * 60));
        if (!solidAt(x, y)) S.debris.push({ x, y, t: 1.1 });
      }
    }
    for (const d of S.debris) {
      d.t -= dt;
      if (d.t <= 0 && !d.hit) { d.hit = true; burst(d.x, d.y, '#9aa6b8', 6); if (Math.hypot(p.x - d.x, p.y - d.y) < 10) hurt(); }
    }
    S.debris = S.debris.filter((d) => d.t > -0.3);
    // traffic
    for (const ln of S.lanes) {
      ln.next -= dt;
      if (ln.next <= 0) {
        ln.next = 1.8 + Math.random() * 2.2;
        const kind = Math.random() < 0.35 ? 'cow' : Math.random() < 0.5 ? 'bike' : 'car';
        const speed = kind === 'cow' ? 16 : kind === 'bike' ? ln.speed * 1.3 : ln.speed;
        S.vehicles.push({ kind, x: ln.dir > 0 ? -16 : W + 16, y: TOP + ln.gy * T + 12, vx: ln.dir * speed });
      }
    }
    for (const v of S.vehicles) {
      v.x += v.vx * dt;
      const half = v.kind === 'car' ? 8 : 6;
      if (active && Math.abs(v.x - p.x) < half + 3 && Math.abs(v.y - p.y) < 7) hurt();
    }
    S.vehicles = S.vehicles.filter((v) => v.x > -30 && v.x < W + 30);
    if (S.car && S.car.vx) { S.car.x += S.car.vx * dt; if (S.car.x > W + 30) S.car.gone = true; }
  }

  function updateParts(dt) {
    for (const q of S.parts) { q.t -= dt; q.x += q.vx * dt; q.y += q.vy * dt; q.vy += 160 * dt; }
    S.parts = S.parts.filter((q) => q.t > 0);
  }

  // ---------------------------------------------------------------- draw
  function draw() {
    const L = S.L;
    ctx.drawImage(bg, 0, 0);
    const now = S.t;
    // animated tiles
    S.map.forEach((row, gy) => [...row].forEach((ch, gx) => {
      const x = gx * T, y = TOP + gy * T;
      if ('<>^v'.includes(ch)) {
        px(ctx, '#1b2029', x, y, T, T);
        const o = Math.floor(now * 16) % 8;
        ctx.fillStyle = '#3b4558';
        for (let i = -8; i < T + 8; i += 8) {
          const k = (i + (ch === '>' || ch === 'v' ? o : -o) + 16) % 16 - 0;
          if (ch === '>' || ch === '<') { const xx = x + ((k % 16) + 16) % 16; ctx.fillRect(xx, y + 3, 2, 10); }
          else { const yy = y + ((k % 16) + 16) % 16; ctx.fillRect(x + 3, yy, 10, 2); }
        }
        px(ctx, '#ffcc33', x, y, ch === '<' || ch === '>' ? T : 1, ch === '<' || ch === '>' ? 1 : T);
      }
      if (ch === 'D') {
        const it = L.item;
        px(ctx, S.carrying && Math.floor(now * 4) % 2 ? '#ffcc33' : 'rgba(255,255,255,0.25)', x + 1, y + 1, 14, 1);
        px(ctx, S.carrying && Math.floor(now * 4) % 2 ? '#ffcc33' : 'rgba(255,255,255,0.25)', x + 1, y + 14, 14, 1);
        const n = Math.min(6, Math.floor(S.delivered / Math.max(1, S.drops.length)) + (S.drops.findIndex((d) => d.gx === gx && d.gy === gy) < S.delivered % Math.max(1, S.drops.length) ? 1 : 0));
        for (let i = 0; i < n; i++) ctx.drawImage(sprite(it), x + 4, y + 9 - i * 4);
      }
    }));
    for (const v of S.vents) {
      const x = v.gx * T, y = TOP + v.gy * T;
      if (L.theme === 'factory') {
        px(ctx, '#3b4558', x + 1, y + 1, 14, 14); px(ctx, '#ffcc33', x + 1, y + 1, 14, 2);
        const drop = v.state === 'on' ? 10 : v.state === 'warn' ? 3 : 0;
        px(ctx, v.state === 'warn' ? '#ff4d5e' : '#9aa6b8', x + 3, y + 2, 10, 2 + drop);
        px(ctx, '#0b1020', x + 3, y + 4 + drop, 10, 2);
      } else {
        px(ctx, '#2a1408', x + 2, y + 3, 12, 11);
        for (let i = 0; i < 4; i++) px(ctx, '#5a3a1a', x + 3 + i * 3, y + 4, 1, 9);
        if (v.state === 'warn') px(ctx, Math.floor(now * 12) % 2 ? '#ff4d5e' : '#a3122a', x + 3, y + 12, 10, 2);
        if (v.state === 'on') {
          for (let i = 0; i < 6; i++) {
            const fh = 6 + Math.floor(hash(i, Math.floor(now * 12)) * 9);
            px(ctx, i % 2 ? '#ff8c42' : '#ffcc33', x + 3 + i * 2, y + 13 - fh, 2, fh);
          }
        }
      }
    }
    for (const d of S.debris) {
      if (d.t > 0) {
        const r = Math.round(2 + (1 - d.t / 1.1) * 5);
        ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(d.x - r, d.y - 2, r * 2, 3);
        const fy = d.y - d.t * 120;
        px(ctx, '#9aa6b8', d.x - 3, fy - 3, 6, 5); px(ctx, '#3b4558', d.x - 3, fy + 1, 6, 1);
      }
    }

    // clock post (QR)
    const cx = S.clock.x, cy = S.clock.y;
    drawSprite(ctx, 'clock', cx - 5, cy - 13);
    if (S.scanAnim > 0) { px(ctx, '#3ddc84', cx - 7, cy - 13 + Math.floor((0.8 - S.scanAnim) * 14), 14, 1); }

    // y-sorted entities
    const ents = [];
    ents.push({ y: S.player.y, draw: drawPlayer });
    if (!S.bossGone && S.boss.mode !== 'gone') ents.push({ y: S.boss.y, draw: drawBoss });
    for (const v of S.vehicles) ents.push({ y: v.y, draw: () => drawVehicle(v) });
    if (S.car && !S.car.gone) ents.push({ y: S.car.y, draw: () => drawSprite(ctx, 'car', S.car.x - 8, S.car.y - 7) });
    ents.sort((a, b) => a.y - b.y).forEach((e) => e.draw());

    for (const q of S.parts) px(ctx, q.color, q.x, q.y, 2, 2);

    // target arrow
    let tgt = null;
    if (S.phase === 'clockin' || S.phase === 'clockout') tgt = { x: cx, y: cy - 18 };
    else if (S.phase === 'work') tgt = S.carrying ? nearest(S.drops) : nearest(S.picks);
    if (tgt) {
      const bob = Math.floor(Math.sin(now * 8) * 2);
      const ax = Math.round(tgt.x), ay = Math.round(tgt.y - 16 + bob);
      px(ctx, '#0b1020', ax - 4, ay - 1, 9, 4); px(ctx, '#0b1020', ax - 2, ay + 3, 5, 2);
      px(ctx, '#ffcc33', ax - 3, ay, 7, 2); px(ctx, '#ffcc33', ax - 1, ay + 2, 3, 2);
    }

    drawHud();

    // messages
    S.msgs.forEach((m, i) => {
      const y = 40 + i * 12;
      const w = textWidth(m.text) + 8;
      ctx.fillStyle = 'rgba(1,34,85,0.85)';
      ctx.fillRect(Math.round(W / 2 - w / 2), y - 3, w, 13);
      drawText(ctx, m.text, W / 2, y, m.color, 1, 'center', '#000814');
    });
    if (S.zap > 0) {
      const a = Math.min(1, S.zap) * 0.25;
      ctx.fillStyle = `rgba(0,123,252,${a})`; ctx.fillRect(0, TOP, W, H - TOP);
    }
  }

  function nearest(list) {
    const p = S.player;
    let best = null, bd = 1e9;
    for (const q of list) { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = q; } }
    return best && { x: best.x, y: best.y - 10 };
  }

  function drawPlayer() {
    const p = S.player;
    if (S.inv > 0 && Math.floor(S.t * 12) % 2) return;
    const fr = p.walk ? 1 + (Math.floor(p.walk) % 2) : 0;
    const name = S.carrying ? (fr ? 'carry1' : 'carry0') : `worker${fr}`;
    px(ctx, 'rgba(0,0,0,0.3)', p.x - 5, p.y - 1, 10, 2);
    drawSprite(ctx, name, p.x - 6, p.y - 15, { flip: p.face < 0 });
    if (S.carrying) ctx.drawImage(sprite(S.L.item), Math.round(p.x - 4), Math.round(p.y - 22));
  }

  function drawBoss() {
    const b = S.boss;
    const fr = b.walk ? Math.floor(b.walk) % 2 : 0;
    px(ctx, 'rgba(0,0,0,0.3)', b.x - 6, b.y - 1, 12, 2);
    const over = S.zap > 0 && Math.floor(S.t * 16) % 2 ? { ...S.L.bossPal, w: '#007bfc', f: '#bfe3ff' } : S.L.bossPal;
    drawSprite(ctx, `boss${fr}`, b.x - 7, b.y - 17, { over, flip: b.face < 0 });
    if (S.zap > 0) {
      for (let i = 0; i < 3; i++) { const a = S.t * 6 + i * 2.1; px(ctx, '#ffcc33', b.x + Math.cos(a) * 9, b.y - 22 + Math.sin(a) * 3, 2, 2); }
      drawText(ctx, '?!', b.x, b.y - 30, '#ffcc33', 1, 'center', '#000814');
    }
    if (b.say && b.sayT > 0) {
      const lines = b.say;
      const w = Math.max(...lines.map((l) => textWidth(l))) + 8;
      const h = lines.length * 9 + 4;
      const x = Math.round(Math.max(2, Math.min(W - w - 2, b.x - w / 2)));
      const y = Math.round(Math.max(TOP + 2, b.y - 26 - h));
      px(ctx, '#0b1020', x - 1, y - 1, w + 2, h + 2);
      px(ctx, '#f4f8ff', x, y, w, h);
      px(ctx, '#f4f8ff', Math.round(b.x) - 1, y + h, 3, 3);
      lines.forEach((l, i) => drawText(ctx, l, x + 4, y + 3 + i * 9, '#012255'));
    }
  }

  function drawVehicle(v) {
    const flip = v.vx < 0;
    if (v.kind === 'cow') drawSprite(ctx, 'cow', v.x - 6, v.y - 8, { flip: !flip });
    else if (v.kind === 'bike') drawSprite(ctx, 'bike', v.x - 6, v.y - 6, { flip });
    else drawSprite(ctx, 'car', v.x - 8, v.y - 7, { flip, over: { y: v.vx > 0 ? '#ff8c42' : '#3ddc84' } });
  }

  function drawHud() {
    px(ctx, '#012255', 0, 0, W, TOP);
    px(ctx, '#0054d0', 0, TOP - 2, W, 1);
    px(ctx, '#007bfc', 0, TOP - 1, W, 1);
    for (let i = 0; i < 3; i++) drawSprite(ctx, i < S.hearts ? 'heart' : 'heartEmpty', 4 + i * 9, 5);
    ctx.drawImage(sprite(S.L.item), 34, 4);
    drawText(ctx, `${S.delivered}/${S.L.quota}`, 45, 5, '#f4f8ff');
    const tl = Math.ceil(S.timeLeft);
    const tcol = S.phase === 'work' && tl <= 10 ? (Math.floor(S.t * 4) % 2 ? '#ff4d5e' : '#f4f8ff') : '#f4f8ff';
    drawText(ctx, S.phase === 'clockin' ? 'CLOCK IN' : S.phase === 'work' ? `0:${String(tl).padStart(2, '0')}` : 'CLOCK OUT', 104, 5, S.phase === 'work' ? tcol : '#ffcc33', 1, 'center');
    const rate = hooks.rate?.() || 2400;
    const worked = S.clockedInAt != null ? Math.min(S.workT, S.L.time) : 0;
    const earned = (rate * worked) / 3600;
    drawSprite(ctx, 'coin', 150, 5);
    drawText(ctx, `RS ${earned.toFixed(2)}`, 159, 5, '#ffcc33');
    if (S.L.theme === 'village') {
      if (S.signal) drawSprite(ctx, 'signal', 240, 4, { over: { k: '#3ddc84' } });
      else { drawSprite(ctx, 'signal', 240, 4, { over: { k: '#3b4558' } }); drawText(ctx, 'X', 247, 4, '#ff4d5e'); }
    } else {
      drawText(ctx, `L${S.n}`, 250, 5, '#007bfc', 1, 'right');
    }
  }

  function loop(ts) {
    if (!running) return;
    const dt = Math.min(0.05, (ts - last) / 1000);
    last = ts;
    update(dt);
    draw();
    raf = requestAnimationFrame(loop);
  }

  return {
    start, stop, input, blocked: blocked_, pauseFor,
    say: (t, s, c) => S && say(t, s, c),
    get state() { return S; },
    restoreSignal() { if (S) S.signal = true; },
    drawFrame() { if (S) draw(); },
  };
}

// ------------------------------------------------------------------ title backdrop
export function drawTitle(ctx, t) {
  t = Math.max(0, t);
  ctx.imageSmoothingEnabled = false;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#000814'); g.addColorStop(0.6, '#012255'); g.addColorStop(1, '#0054d0');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // stars
  for (let i = 0; i < 40; i++) { if (Math.floor(t * 2 + i) % 7 === 0) continue; px(ctx, '#bfe3ff', Math.floor(hash(i, 1) * W), Math.floor(hash(i, 2) * 110), 1, 1); }
  // skyline
  for (let i = 0; i < 16; i++) {
    const h = 20 + Math.floor(hash(i, 5) * 40);
    px(ctx, '#011a40', i * 16, 170 - h, 15, h);
    for (let y = 170 - h + 4; y < 166; y += 6) for (let x = 3; x < 13; x += 5) if (hash(i * 7 + x, y) > 0.55) px(ctx, '#ffcc33', i * 16 + x, y, 2, 2);
  }
  px(ctx, '#c4683a', 0, 170, W, 54);
  for (let i = 0; i < 30; i++) px(ctx, '#a14a24', Math.floor(hash(i, 8) * W), 172 + Math.floor(hash(i, 9) * 50), 3, 1);
  // chase: worker running with coins, boss behind
  const x = ((t * 40) % (W + 80)) - 40;
  drawSprite(ctx, `worker${1 + (Math.floor(t * 10) % 2)}`, x, 156);
  drawSprite(ctx, `boss${Math.floor(t * 8) % 2}`, x - 34, 154, { over: LEVELS[1 + (Math.floor(t / 6) % 4)].bossPal });
  for (let i = 0; i < 3; i++) drawSprite(ctx, 'coin', x + 18 + i * 9, 150 + Math.round(Math.sin(t * 6 + i) * 3));
}
