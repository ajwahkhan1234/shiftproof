// 5x7 pixel font (column-major, bit 0 = top row), ASCII 0x20-0x5F + '|'.
// Lower-case text is drawn in capitals.
const RAW = [
  '0000000000', '00005f0000', '0007000700', '147f147f14', '242a7f2a12', '2313086462', '3649562050', '0000070000',
  '001c224100', '0041221c00', '2a1c7f1c2a', '08083e0808', '0040300000', '0808080808', '0060600000', '2010080402',
  '3e5149453e', '00427f4000', '7249494946', '2141494d33', '1814127f10', '2745454539', '3c4a494931', '4121110907',
  '3649494936', '464949291e', '0036360000', '0056360000', '0814224100', '1414141414', '0041221408', '0201510906',
  '3249794136', '7c1211127c', '7f49494936', '3e41414122', '7f4141413e', '7f49494941', '7f09090901', '3e41415173',
  '7f0808087f', '00417f4100', '2040413f01', '7f08142241', '7f40404040', '7f021c027f', '7f0408107f', '3e4141413e',
  '7f09090906', '3e4151215e', '7f09192946', '2649494932', '03017f0103', '3f4040403f', '1f2040201f', '3f4038403f',
  '6314081463', '0304780403', '61594d4543', '007f414100', '0204081020', '0041417f00', '0402010204', '4040404040',
];
const GLYPHS = new Map();
RAW.forEach((hex, i) => {
  const cols = [];
  for (let c = 0; c < 5; c++) cols.push(parseInt(hex.slice(c * 2, c * 2 + 2), 16));
  GLYPHS.set(String.fromCharCode(0x20 + i), cols);
});
GLYPHS.set('|', [0, 0, 0x7f, 0, 0]);
GLYPHS.set('`', [0, 0, 0x07, 0, 0]);

export const CHAR_W = 6;
export const CHAR_H = 7;

export function textWidth(text, scale = 1) {
  return Math.max(0, String(text).length * CHAR_W - 1) * scale;
}

/** Draw `text` with the pixel font. align: 'left' | 'center' | 'right'. */
export function drawText(ctx, text, x, y, color = '#fff', scale = 1, align = 'left', shadow = null) {
  const s = String(text).toUpperCase();
  let ox = Math.round(x);
  const w = textWidth(s, scale);
  if (align === 'center') ox = Math.round(x - w / 2);
  if (align === 'right') ox = Math.round(x - w);
  const oy = Math.round(y);
  const paint = (dx, dy, col) => {
    ctx.fillStyle = col;
    let cx = ox + dx;
    for (const ch of s) {
      const g = GLYPHS.get(ch) || GLYPHS.get('?');
      for (let c = 0; c < 5; c++) {
        const bits = g[c];
        if (!bits) continue;
        for (let r = 0; r < 7; r++) if (bits & (1 << r)) ctx.fillRect(cx + c * scale, oy + dy + r * scale, scale, scale);
      }
      cx += CHAR_W * scale;
    }
  };
  if (shadow) paint(scale, scale, shadow);
  paint(0, 0, color);
  return w;
}

/** A crisp canvas element with pixel text, for use in the DOM (titles, banners). */
export function pixelLabel(text, { scale = 4, color = '#fff', shadow = '#012255', pad = 0 } = {}) {
  const c = document.createElement('canvas');
  const w = textWidth(text, 1) + 1 + pad * 2;
  const h = CHAR_H + 1 + pad * 2;
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  drawText(ctx, text, pad, pad, color, 1, 'left', shadow);
  c.style.width = `${w * scale}px`;
  c.style.height = `${h * scale}px`;
  c.style.imageRendering = 'pixelated';
  c.className = 'pixel-label';
  c.setAttribute('role', 'img');
  c.setAttribute('aria-label', text);
  return c;
}
