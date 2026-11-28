/**
 * Identity document capture.
 *
 * A phone photo of a passport page is routinely 4–8MB, and a serverless request
 * body caps out well below that. Everything is downscaled and re-encoded in the
 * browser before it is ever sent, which keeps uploads fast on a phone connection
 * and means the server never has to reject someone's photo for being too big.
 */

const escapeName = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch])).slice(0, 40);

const MAX_EDGE = 1600;      // plenty to read a passport number from
const TARGET_BYTES = 900_000;
const QUALITY_STEPS = [0.82, 0.7, 0.6, 0.5, 0.42];

export const DOC_TYPES = {
  passport: {
    label: 'Passport',
    hint: 'The photo page and the page opposite it.',
    pages: [
      ['page1', 'Photo page', 'The page with your photo and passport number'],
      ['page2', 'Second page', 'The facing page'],
    ],
  },
  cnic: {
    label: 'CNIC / National ID',
    hint: 'Both sides of the card.',
    pages: [
      ['front', 'Front', 'The side with your photo'],
      ['back', 'Back', 'The side with the address and expiry'],
    ],
  },
};

/**
 * Read a file, downscale it, and encode it small enough to send.
 * Returns a data URL, or throws with a message worth showing.
 */
export async function prepareImage(file) {
  if (!file) throw new Error('No file chosen.');

  // A PDF cannot be re-encoded in the browser the way a photo can, so it is
  // passed through as-is and only its size is checked.
  if (file.type === 'application/pdf') {
    if (file.size > 1_500_000) {
      throw new Error(
        `That PDF is ${(file.size / 1_000_000).toFixed(1)}MB, which is too big to store. `
        + 'Export it at a lower quality, or photograph the page instead.');
    }
    const dataUrl = await readAsDataUrl(file);
    return { dataUrl, isPdf: true, bytes: file.size, name: file.name };
  }

  if (!/^image\//.test(file.type)) {
    throw new Error('That is not an image or a PDF. Take a photo, or pick a JPG, PNG or PDF.');
  }
  if (file.size > 25_000_000) {
    throw new Error('That image is enormous. Take the photo again at a normal size.');
  }

  const bitmap = await loadBitmap(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  // A white ground, so a PNG with transparency does not come out black.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();

  // Step the quality down until it fits, rather than guessing once.
  for (const quality of QUALITY_STEPS) {
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (approxBytes(dataUrl) <= TARGET_BYTES) {
      return { dataUrl, width, height, bytes: approxBytes(dataUrl) };
    }
  }

  const last = canvas.toDataURL('image/jpeg', 0.38);
  if (approxBytes(last) > 1_500_000) {
    throw new Error('That photo will not compress small enough. Crop it to just the document.');
  }
  return { dataUrl: last, width, height, bytes: approxBytes(last) };
}

/**
 * Square, centre-cropped and small — for a profile photo.
 *
 * Cropped here rather than with CSS so the stored file is the shape it is
 * displayed in: a 4:3 photo squashed into a circle by object-fit still costs
 * the full rectangle in storage and bandwidth on every screen that shows it.
 */
export async function prepareAvatar(file, edge = 512) {
  if (!file) throw new Error('No file chosen.');
  if (!/^image\//.test(file.type)) {
    throw new Error('That is not an image. Choose a JPG or PNG photo.');
  }
  if (file.size > 25_000_000) {
    throw new Error('That image is enormous. Try a smaller one.');
  }

  const bitmap = await loadBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const sx = (bitmap.width - side) / 2;
  const sy = (bitmap.height - side) / 2;

  const canvas = document.createElement('canvas');
  canvas.width = edge;
  canvas.height = edge;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, edge, edge);
  ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, edge, edge);
  bitmap.close?.();

  for (const quality of [0.86, 0.76, 0.66, 0.55]) {
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (approxBytes(dataUrl) <= 260_000) return { dataUrl, bytes: approxBytes(dataUrl) };
  }
  const last = canvas.toDataURL('image/jpeg', 0.45);
  return { dataUrl: last, bytes: approxBytes(last) };
}

function approxBytes(dataUrl) {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return Math.floor((base64.length * 3) / 4);
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('That file could not be read.'));
    reader.readAsDataURL(file);
  });
}

async function loadBitmap(file) {
  if (window.createImageBitmap) {
    try {
      return await createImageBitmap(file);
    } catch { /* fall through to the img path */ }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That image could not be opened.')); };
    img.src = url;
  });
}

/**
 * Render the two-slot picker for one document type into `host`.
 *
 * `onChange(collected)` fires whenever a slot fills or empties, where
 * `collected` is [{ docType, page, dataUrl }] — the caller decides what to do
 * with them (send now, or hold until a form is submitted).
 */
export function mountDocumentPicker(host, { docType = 'passport', existing = {}, onChange } = {}) {
  const state = { docType, files: { ...existing } };

  function collected() {
    return Object.entries(state.files)
      .filter(([, v]) => v && v.dataUrl)
      .map(([page, v]) => ({ docType: state.docType, page, dataUrl: v.dataUrl }));
  }

  function isComplete() {
    return DOC_TYPES[state.docType].pages.every(([page]) => state.files[page]?.dataUrl);
  }

  function draw() {
    const spec = DOC_TYPES[state.docType];
    host.innerHTML = `
      <div class="seg" style="margin-bottom:12px">
        ${Object.entries(DOC_TYPES).map(([key, d]) => `
          <button type="button" data-type="${key}" aria-pressed="${key === state.docType}">
            ${d.label}</button>`).join('')}
      </div>
      <p class="tiny muted" style="margin:0 0 12px">${spec.hint}
        A photo or a PDF is fine. Both are needed, and they are visible only to your
        admin and the company's executive.</p>

      <div class="doc-slots">
        ${spec.pages.map(([page, label, hint]) => {
          const have = state.files[page];
          return `
            <label class="doc-slot ${have ? 'doc-slot--filled' : ''}" data-slot="${page}">
              <input type="file" accept="image/*,application/pdf" hidden data-input="${page}">
              ${have
                ? (have.isPdf
                    ? `<span class="doc-slot__pdf">PDF</span>
                       <span class="doc-slot__label">${label}</span>
                       <span class="doc-slot__hint">${escapeName(have.name)}</span>
                       <span class="doc-slot__badge">Replace</span>`
                    : `<img src="${have.dataUrl}" alt="${label}">
                       <span class="doc-slot__badge">Replace</span>`)
                : `<span class="doc-slot__label">${label}</span>
                   <span class="doc-slot__hint">${hint}</span>
                   <span class="doc-slot__cta">Photo or PDF</span>`}
            </label>`;
        }).join('')}
      </div>
      <div class="field__error" data-error style="margin-top:8px"></div>`;

    host.querySelectorAll('[data-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.type === state.docType) return;
        state.docType = btn.dataset.type;
        state.files = {};
        draw();
        onChange?.(collected(), isComplete());
      });
    });

    host.querySelectorAll('[data-input]').forEach((input) => {
      input.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const err = host.querySelector('[data-error]');
        err.textContent = '';

        const slot = host.querySelector(`[data-slot="${input.dataset.input}"]`);
        slot.classList.add('doc-slot--busy');
        try {
          const prepared = await prepareImage(file);
          state.files[input.dataset.input] = prepared;
          draw();
          onChange?.(collected(), isComplete());
        } catch (ex) {
          slot.classList.remove('doc-slot--busy');
          err.textContent = ex.message;
        }
      });
    });
  }

  draw();
  return { collected, isComplete, get docType() { return state.docType; } };
}
