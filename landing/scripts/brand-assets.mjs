// Usage (from the landing folder): node scripts/brand-assets.mjs "<ShiftProof logo.png>" src/assets/images/brand public
// The source PNG already has a transparent background (it only looks white in viewers).
// The arrow inside the S is negative space that opens to the outside at its tail, so on a dark
// background it would vanish. We seal the tail with a short wall, find the enclosed arrow and
// fill it white, then trim and write the lockups, the square mark and favicons.
import { createRequire } from 'module'
const require = createRequire(process.cwd() + '/')
const sharp = require('sharp')

const [src, outDir, pubDir] = process.argv.slice(2)
const { data, info } = await sharp(src).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
const W = info.width, H = info.height
const A = (k) => data[k * 4 + 3]
const wall = (x, y) => x >= 288 && x <= 291 && y >= 396 && y <= 466

const bg = new Uint8Array(W * H)
const stack = []
for (let x = 0; x < W; x++) stack.push(x, 0, x, H - 1)
for (let y = 0; y < H; y++) stack.push(0, y, W - 1, y)
while (stack.length) {
  const y = stack.pop(), x = stack.pop()
  if (x < 0 || y < 0 || x >= W || y >= H) continue
  const k = y * W + x
  if (bg[k] || wall(x, y) || A(k) >= 128) continue
  bg[k] = 1
  stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1)
}
const dilate = (mask, r) => {
  const o = new Uint8Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!mask[y * W + x]) continue
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const xx = x + dx, yy = y + dy
      if (xx >= 0 && yy >= 0 && xx < W && yy < H) o[yy * W + xx] = 1
    }
  }
  return o
}
const arrow = new Uint8Array(W * H)
let n = 0
for (let k = 0; k < W * H; k++) if (!bg[k] && A(k) < 128) { arrow[k] = 1; n++ }
console.log('arrow px:', n)
const nearArrow = dilate(arrow, 2), nearBg = dilate(bg, 2)
const out = Buffer.from(data)
for (let k = 0; k < W * H; k++) {
  const i = k * 4
  if (arrow[k] || (nearArrow[k] && !nearBg[k] && out[i + 3] < 255)) {
    const a = out[i + 3] / 255
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(data[i + c] * a + 255 * (1 - a))
    out[i + 3] = 255
  }
}

for (let k = 0; k < W * H; k++) if (out[k * 4 + 3] < 8) out[k * 4 + 3] = 0 // drop faint noise so trim is tight
const raw = (buf, w, h) => sharp(buf, { raw: { width: w, height: h, channels: 4 } })
const trimmedPng = await raw(out, W, H).png().toBuffer()
const { data: td, info: ti } = await sharp(trimmedPng).trim({ threshold: 0 }).raw().toBuffer({ resolveWithObject: true })
console.log('trimmed', ti.width, ti.height)
await raw(td, ti.width, ti.height).png({ compressionLevel: 9 }).toFile(`${outDir}/logo-full.png`)
await raw(td, ti.width, ti.height).resize({ height: 128 }).png({ compressionLevel: 9, palette: true, quality: 95, effort: 10 }).toFile(`${outDir}/logo.png`)

const colOpaque = (x) => { for (let y = 0; y < ti.height; y++) if (td[(y * ti.width + x) * 4 + 3] > 10) return true; return false }
let xs = 0; while (!colOpaque(xs)) xs++
let x0 = xs; while (colOpaque(x0)) x0++
let x1 = x0; while (!colOpaque(x1)) x1++
console.log('mark', xs, x0, 'text from', x1)

// white variant for dark backgrounds: "Shift" white, "Proof" lighter blue
const wd = Buffer.from(td)
for (let y = 0; y < ti.height; y++) for (let x = x1; x < ti.width; x++) {
  const i = (y * ti.width + x) * 4
  if (wd[i + 3] === 0) continue
  const blue = wd[i + 2] - wd[i] > 70
  const [r, g, b] = blue ? [0x4c, 0xa0, 0xff] : [255, 255, 255]
  wd[i] = r; wd[i + 1] = g; wd[i + 2] = b
}
await raw(wd, ti.width, ti.height).resize({ height: 200 }).png({ compressionLevel: 9 }).toFile(`${outDir}/logo-white.png`)

const mw = x0 - xs
const markBuf = await raw(td, ti.width, ti.height).extract({ left: xs, top: 0, width: mw, height: ti.height }).png().toBuffer()
const side = Math.max(mw, ti.height)
const pad = Math.round(side * 0.06)
const square = await sharp(markBuf)
  .extend({ top: Math.floor((side - ti.height) / 2) + pad, bottom: Math.ceil((side - ti.height) / 2) + pad, left: Math.floor((side - mw) / 2) + pad, right: Math.ceil((side - mw) / 2) + pad, background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .png().toBuffer()
await sharp(square).resize(180, 180).png().toFile(`${outDir}/mark.png`)
await sharp(square).resize(32, 32).png().toFile(`${pubDir}/favicon-32.png`)
await sharp(square).resize(512, 512).png().toFile(`${pubDir}/favicon-512.png`)
await sharp(square).resize(180, 180).flatten({ background: '#ffffff' }).png().toFile(`${pubDir}/favicon-180.png`)
console.log('done')

// QR code for the app link (shown in the closing section)
const QRCode = require('qrcode')
const qrSvg = await QRCode.toString('https://shiftproof-app.vercel.app/', { type: 'svg', errorCorrectionLevel: 'H', margin: 0, color: { dark: '#01102a', light: '#0000' } })
const { writeFileSync } = await import('fs')
writeFileSync(`${outDir}/qr.svg`, qrSvg)

// Open Graph card, 1200x630
const ogText = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
  <style>.h{font:600 64px Helvetica, Arial, sans-serif;fill:#fff}.p{font:400 30px Helvetica, Arial, sans-serif;fill:#c9d6ee}.s{font:600 22px Helvetica, Arial, sans-serif;fill:#7fb8ff;letter-spacing:1px}</style>
  <text x="80" y="300" class="h">The wage is locked</text>
  <text x="80" y="376" class="h">before the shift starts.</text>
  <text x="80" y="450" class="p">Escrow first. Passkey clock-in. Pay releases itself.</text>
  <text x="80" y="560" class="s">TESTNET DEMO · BASE SEPOLIA · PAYDAY PANIC</text>
</svg>`)
const whiteLogo = await sharp(`${outDir}/logo-white.png`).resize({ height: 84 }).toBuffer()
await sharp(`${outDir}/hero.webp`).resize(1200, 630, { fit: 'cover' })
  .composite([
    { input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="#01102a" fill-opacity="0.55"/></svg>') },
    { input: whiteLogo, top: 80, left: 80 },
    { input: ogText, top: 0, left: 0 },
  ])
  .jpeg({ quality: 86, mozjpeg: true })
  .toFile(`${pubDir}/og.jpg`)
console.log('qr + og written')
