// Hand-drawn pixel sprites as strings. Each char is a palette key; '.' is clear.
export const PAL = {
  k: '#0b1020', n: '#012255', b: '#0054d0', s: '#007bfc', w: '#f4f8ff', y: '#ffcc33', Y: '#c98f00',
  f: '#e0a46e', F: '#a8693a', r: '#ff4d5e', R: '#a3122a', g: '#3ddc84', G: '#7a8599', D: '#3b4558',
  o: '#ff8c42', d: '#5a3a1a', c: '#c4683a', C: '#8e3f1e', t: '#e8d3a8', p: '#ff77a8', m: '#1d6b3c', l: '#bfe3ff',
};

const S = {};

S.worker0 = `
....kkkk....
...kyyyyk...
..kyyyyyyk..
..kkkkkkkk..
..kffffffk..
..kfkffkfk..
..kffffffk..
...kffffk...
..kbbsbbbk..
.kfbbsbbbfk.
.kfbbsbbbfk.
..kbbbbbbk..
..knnkknnk..
..knnkknnk..
..kkk..kkk..`;
S.worker1 = `
....kkkk....
...kyyyyk...
..kyyyyyyk..
..kkkkkkkk..
..kffffffk..
..kfkffkfk..
..kffffffk..
...kffffk...
..kbbsbbbk..
.kfbbsbbbfk.
.kfbbsbbbfk.
..kbbbbbbk..
..knnk.knnk.
.knnk...knk.
.kkk....kkk.`;
S.worker2 = `
....kkkk....
...kyyyyk...
..kyyyyyyk..
..kkkkkkkk..
..kffffffk..
..kfkffkfk..
..kffffffk..
...kffffk...
..kbbsbbbk..
.kfbbsbbbfk.
.kfbbsbbbfk.
..kbbbbbbk..
.knnk.knnk..
.knk...knnk.
.kkk....kkk.`;
// carrying: arms up
S.carry0 = `
....kkkk....
...kyyyyk...
..kyyyyyyk..
..kkkkkkkk..
.kkffffffkk.
.kfkfkkfkfk.
.kfkffffkfk.
.kbkkffkkbk.
..kbbsbbbk..
..kbbsbbbk..
..kbbsbbbk..
..kbbbbbbk..
..knnkknnk..
..knnkknnk..
..kkk..kkk..`;
S.carry1 = `
....kkkk....
...kyyyyk...
..kyyyyyyk..
..kkkkkkkk..
.kkffffffkk.
.kfkfkkfkfk.
.kfkffffkfk.
.kbkkffkkbk.
..kbbsbbbk..
..kbbsbbbk..
..kbbsbbbk..
..kbbbbbbk..
..knnk.knnk.
.knnk...knk.
.kkk....kkk.`;

S.boss0 = `
....kkkkkk....
...khhhhhhk...
..khhhhhhhhk..
..kkkkkkkkkk..
..kffffffffk..
..kkkkfkkkkk..
..kkkkfkkkkk..
..kffffffffk..
..kfddddddfk..
...kffffffk...
..kwwyyyywwk..
.kwwwwyywwwwk.
kfwwwwwwwwwwfk
kfwwwwwwwwwwfk
.kwwwwwwwwwwk.
..kGGk..kGGk..
..kkkk..kkkk..`;
S.boss1 = `
....kkkkkk....
...khhhhhhk...
..khhhhhhhhk..
..kkkkkkkkkk..
..kffffffffk..
..kkkkfkkkkk..
..kkkkfkkkkk..
..kffffffffk..
..kfddddddfk..
...kffffffk...
..kwwyyyywwk..
.kwwwwyywwwwk.
kfwwwwwwwwwwfk
kfwwwwwwwwwwfk
.kwwwwwwwwwwk.
.kGGk....kGGk.
.kkkk....kkkk.`;

S.brick = `
........
.kkkkkk.
kccccCck
kcCccccC
kCCCCCCk
.kkkkkk.`;
S.cement = `
.kkkkkk.
kwwwwwwk
kwGGGGwk
kwwwwwwk
kwGGGGwk
kwwwwwwk
.kkkkkk.`;
S.box = `
kkkkkkkk
kttdttdk
kttdttdk
kddddddk
kttdttdk
kttdttdk
kkkkkkkk`;
S.basket = `
.kkkkkk.
kddCddCk
kdCdddCk
.kdCddk.
.kdddCk.
..kkkk..`;
S.heart = `
.kk.kk.
krrkrrk
krrrrrk
.krrrk.
..krk..
...k...`;
S.heartEmpty = `
.kk.kk.
kDDkDDk
kDDDDDk
.kDDDk.
..kDk..
...k...`;
S.coin = `
.kkkk.
kyyyyk
kyYyyk
kyYyyk
kyyyyk
.kkkk.`;
S.clock = `
.kkkkkkkk.
kssssssssk
kswwwwwwsk
kswkkwkwsk
kswwkwwwsk
kswkwkkwsk
kswwwwwwsk
kssssssssk
.kkkkkkkk.
....kk....
....kk....
....kk....
...kkkk...`;
S.cow = `
k........kk.
kk.......kfk
.kwwwwwwwkwk
.kwkkwwwwwwk
.kwkkwwwkkk.
.kwwwwwwwk..
..kk.kk.kk..
..kk.kk.kk..`;
S.bike = `
....kkk.....
...kRRRk....
..kkRRRkkk..
.kGkkkkkkGk.
kGkGk..kGkGk
.kGk....kGk.`;
S.signal = `
.....k
....kk
...kkk
..kkkk
.kkkkk
kkkkkk`;
S.car = `
...kkkkkkk......
..kllkllllk.....
.kkkkkkkkkkkkk..
kyyyyyyyyyyyyyk.
kyyyykyyyyykyyk.
kkkDDkkkkkDDkkk.
...kk.....kk....`;

const cache = new Map();
function parse(str) {
  return str.split('\n').filter((l) => l.length);
}

/** Pre-render a sprite (with optional palette overrides) to an offscreen canvas. */
export function sprite(name, over = null, flip = false) {
  const key = `${name}|${over ? JSON.stringify(over) : ''}|${flip ? 1 : 0}`;
  let c = cache.get(key);
  if (c) return c;
  const rows = parse(S[name]);
  const w = Math.max(...rows.map((r) => r.length));
  const h = rows.length;
  c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  const pal = { ...PAL, h: '#3b4558', ...(over || {}) };
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === '.' || ch === ' ') continue;
      ctx.fillStyle = pal[ch] || '#f0f';
      ctx.fillRect(flip ? w - 1 - x : x, y, 1, 1);
    }
  });
  cache.set(key, c);
  return c;
}

export function drawSprite(ctx, name, x, y, { over = null, flip = false, scale = 1 } = {}) {
  const c = sprite(name, over, flip);
  ctx.drawImage(c, Math.round(x), Math.round(y), c.width * scale, c.height * scale);
  return c;
}

export const spriteSize = (name) => { const c = sprite(name); return { w: c.width, h: c.height }; };
