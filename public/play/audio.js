// Tiny Web Audio bleeps. Nothing loads from the network.
let ctx = null;
let on = true;
try { on = localStorage.getItem('pp_sound') !== 'off'; } catch { /* storage blocked */ }

export const soundOn = () => on;
export function setSound(v) {
  on = Boolean(v);
  try { localStorage.setItem('pp_sound', on ? 'on' : 'off'); } catch { /* ignore */ }
}
function ac() {
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    ctx = new C();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}
export function unlockAudio() { if (on) ac(); }

function tone(freq, dur, { type = 'square', vol = 0.08, at = 0, slide = 0 } = {}) {
  const a = ac();
  if (!a) return;
  const t = a.currentTime + at;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

const SFX = {
  pick: () => { tone(660, 0.06); tone(990, 0.08, { at: 0.05 }); },
  drop: () => { tone(523, 0.07); tone(784, 0.07, { at: 0.06 }); tone(1046, 0.1, { at: 0.12 }); },
  hit: () => { tone(220, 0.25, { type: 'sawtooth', slide: -160, vol: 0.1 }); },
  steal: () => { tone(400, 0.12, { type: 'triangle', slide: -200 }); },
  clock: () => { tone(880, 0.05); tone(1320, 0.12, { at: 0.07 }); },
  tx: () => { tone(1568, 0.05, { vol: 0.05 }); tone(2093, 0.08, { at: 0.05, vol: 0.05 }); },
  blocked: () => { tone(160, 0.5, { type: 'sawtooth', vol: 0.12, slide: -60 }); tone(1200, 0.08, { at: 0.5 }); tone(1600, 0.16, { at: 0.58 }); },
  coin: () => { tone(988, 0.06); tone(1319, 0.18, { at: 0.06 }); },
  win: () => { [523, 659, 784, 1046, 784, 1046].forEach((f, i) => tone(f, 0.12, { at: i * 0.1 })); },
  lose: () => { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.2, { at: i * 0.18, type: 'triangle' })); },
  select: () => tone(740, 0.05, { vol: 0.05 }),
  nosignal: () => { tone(300, 0.1, { type: 'square' }); tone(300, 0.1, { at: 0.18 }); },
};

export function sfx(name) {
  if (!on) return;
  try { SFX[name]?.(); } catch { /* audio unavailable */ }
}
