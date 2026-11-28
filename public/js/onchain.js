/**
 * ShiftProof in the browser: passkey wallets, signing, the offline outbox and
 * the site-QR scanner.
 *
 * The phone's passkey signs every action (fingerprint / face unlock). The
 * biometric never leaves the phone; only the signature does. ShiftProof's
 * relayer submits the signed call and pays the gas.
 */
import { api } from './api.js';
import { icon, escapeHtml, toast, modal, closeModal } from './ui.js';

// --------------------------------------------------------------------- encoding
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const hexBytes = (hex) => Uint8Array.from(hex.slice(2).match(/.{2}/g).map((b) => parseInt(b, 16)));

export const rs = (n) => {
  const v = Number(n || 0);
  const frac = Math.round(v * 100) % 100 !== 0;
  return `Rs ${v.toLocaleString('en-PK', { minimumFractionDigits: frac ? 2 : 0, maximumFractionDigits: 2 })}`;
};
export const shortAddr = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');

let _config = null;
export async function chainConfig() {
  _config ??= await api.get('chain/config');
  return _config;
}

export const passkeySupported = () => Boolean(window.PublicKeyCredential && navigator.credentials?.create);

// --------------------------------------------------------------------- wallets
/** Create a passkey on this phone and the smart wallet it controls. */
export async function createPasskeyWallet(me) {
  if (!passkeySupported()) throw new Error('This browser cannot create passkeys. Use Chrome or Safari on your phone.');
  const cred = await navigator.credentials.create({
    publicKey: {
      rp: { name: 'ShiftProof', id: location.hostname },
      user: {
        id: new TextEncoder().encode(String(me.id)).slice(0, 64),
        name: me.email || me.name,
        displayName: me.name,
      },
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }], // P-256, verified on-chain
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      attestation: 'none',
      timeout: 60000,
    },
  });
  const spki = cred.response.getPublicKey?.();
  if (!spki) throw new Error('This browser did not share the passkey\'s public key. Update it and try again.');
  return api.post('chain/wallet', { publicKey: b64url(spki), credentialId: b64url(cred.rawId) });
}

// --------------------------------------------------------------------- acting
/**
 * Prepare → passkey signs → relayer submits. Returns { hash, url }.
 * `onStage` gets 'preparing' | 'signing' | 'sending'.
 */
export async function act(action, params = {}, { onStage } = {}) {
  onStage?.('preparing');
  const prepared = await api.post('chain/prepare', { action, params });
  onStage?.('signing');
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: hexBytes(prepared.digest),
      allowCredentials: prepared.credentialId
        ? [{ type: 'public-key', id: fromB64url(prepared.credentialId) }] : [],
      userVerification: 'required',
      timeout: 60000,
    },
  });
  onStage?.('sending');
  const r = assertion.response;
  return api.post('chain/submit', {
    ...prepared,
    auth: {
      authenticatorData: b64url(r.authenticatorData),
      clientDataJSON: b64url(r.clientDataJSON),
      signature: b64url(r.signature),
    },
  });
}

/** act() with a busy button and a toast that links to the transaction. */
export async function actWithUi(btn, action, params, okMessage) {
  const label = btn?.innerHTML;
  const stage = { preparing: 'Preparing…', signing: 'Confirm with your passkey…', sending: 'Recording on-chain…' };
  if (btn) btn.disabled = true;
  try {
    const out = await act(action, params, { onStage: (s) => { if (btn) btn.textContent = stage[s]; } });
    txToast(okMessage, out.url);
    return out;
  } catch (err) {
    const msg = err?.name === 'NotAllowedError' ? 'Passkey confirmation was cancelled.' : err.message;
    toast(msg, 'bad');
    throw err;
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = label; }
  }
}

export function txToast(message, url) {
  toast(message, 'ok');
  if (!url) return;
  const last = document.querySelector('#toasts > *:last-child');
  if (last) {
    const a = document.createElement('a');
    a.href = url; a.target = '_blank'; a.rel = 'noopener';
    a.textContent = ' View transaction ↗';
    a.style.cssText = 'color:inherit;font-weight:600;margin-left:6px;text-decoration:underline';
    last.appendChild(a);
  }
}

export const txLink = (url, label = 'tx') => (url
  ? `<a class="tx-link" href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(label)} ↗</a>`
  : label.startsWith('0x') ? `<code class="tiny">${escapeHtml(label)}</code>` : '');

// --------------------------------------------------------------------- location
export function getPosition(timeout = 8000) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout, maximumAge: 30000 },
    );
  });
}

// --------------------------------------------------------------------- offline outbox (IndexedDB)
const DB_NAME = 'shiftproof';
function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('outbox', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function store(mode, fn) {
  const d = await idb();
  return new Promise((resolve, reject) => {
    const tx = d.transaction('outbox', mode);
    const out = fn(tx.objectStore('outbox'));
    tx.oncomplete = () => resolve(out?.result ?? out);
    tx.onerror = () => reject(tx.error);
  });
}
export const outbox = {
  add: (item) => store('readwrite', (s) => s.put({ id: `${item.action}:${item.params.shiftId}`, savedAt: Date.now(), ...item })),
  all: () => store('readonly', (s) => s.getAll()),
  remove: (id) => store('readwrite', (s) => s.delete(id)),
};

export const isOnline = () => navigator.onLine !== false;

// --------------------------------------------------------------------- QR scanner
let vendor = null;
export async function vendorLib() {
  vendor ??= await import('./vendor/chain.js');
  return vendor;
}

/** Opens the camera and resolves with the first ShiftProof site code it sees. */
export function scanSiteQr({ title = 'Scan the site QR code' } = {}) {
  return new Promise((resolve, reject) => {
    let stream = null;
    let stopped = false;
    const stop = () => {
      stopped = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
    modal({
      title,
      size: 'sm',
      body: `
        <div class="scan">
          <video class="scan__video" playsinline muted></video>
          <div class="scan__frame"></div>
        </div>
        <p class="tiny muted" id="scanHint" style="margin-top:10px">
          Point your camera at the code on the supervisor's screen. It changes every 30 seconds.</p>
        <details style="margin-top:10px">
          <summary class="tiny muted">Camera not working? Paste the code</summary>
          <div class="btn-row" style="margin-top:8px">
            <input class="input" id="scanPaste" placeholder="SP1|…">
            <button class="btn btn--sm" id="scanUse" type="button">Use</button>
          </div>
        </details>`,
      footer: '<button class="btn" data-close type="button">Cancel</button>',
      async onMount(wrap) {
        const finish = (text) => { stop(); closeModal(); resolve(text); };
        wrap.addEventListener('click', (e) => { if (e.target.closest('[data-close]') || e.target === wrap) { stop(); reject(new Error('cancelled')); } });
        wrap.querySelector('#scanUse').addEventListener('click', () => {
          const v = wrap.querySelector('#scanPaste').value.trim();
          if (v.startsWith('SP1|')) finish(v); else toast('That is not a ShiftProof site code.', 'bad');
        });
        const video = wrap.querySelector('video');
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        } catch {
          wrap.querySelector('#scanHint').textContent = 'Camera permission was refused. Paste the code instead.';
          wrap.querySelector('details').open = true;
          return;
        }
        video.srcObject = stream;
        await video.play().catch(() => {});
        const detector = 'BarcodeDetector' in window ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;
        const { jsQR } = detector ? {} : await vendorLib();
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const tick = async () => {
          if (stopped) return;
          try {
            if (video.readyState >= 2) {
              let text = null;
              if (detector) {
                const codes = await detector.detect(video);
                text = codes[0]?.rawValue || null;
              } else {
                canvas.width = video.videoWidth; canvas.height = video.videoHeight;
                ctx.drawImage(video, 0, 0);
                const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
                text = jsQR(img.data, img.width, img.height)?.data || null;
              }
              if (text && text.startsWith('SP1|')) return finish(text);
            }
          } catch { /* keep scanning */ }
          requestAnimationFrame(tick);
        };
        tick();
      },
    });
  });
}

// --------------------------------------------------------------------- live countdowns
let countdownTimer = null;
export function startCountdowns() {
  clearInterval(countdownTimer);
  const paint = () => {
    const els = document.querySelectorAll('[data-countdown]');
    if (!els.length) { clearInterval(countdownTimer); return; }
    els.forEach((el) => {
      const left = Math.max(0, new Date(el.dataset.countdown).getTime() - Date.now());
      const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
      const h = Math.floor(m / 60);
      el.textContent = left === 0 ? (el.dataset.done || 'now')
        : h ? `${h}h ${m % 60}m` : `${m}:${String(s).padStart(2, '0')}`;
    });
  };
  paint();
  countdownTimer = setInterval(paint, 1000);
}

export const STATUS_PILL = {
  Scheduled: ['pill--sched', 'Locked · scheduled'],
  CheckedIn: ['pill--in', 'Checked in'],
  CheckedOut: ['pill--pending', 'Payout pending'],
  Disputed: ['pill--rejected', 'Disputed'],
  Paid: ['pill--approved', 'Paid'],
  Resolved: ['pill--paid', 'Resolved'],
  Cancelled: ['pill--off', 'Cancelled'],
};

export function statusPill(s) {
  const [cls, label] = STATUS_PILL[s.status] || ['pill--off', s.status];
  return `<span class="pill ${cls}">${escapeHtml(label)}</span>${s.flagged
    ? ` <span class="pill pill--late" title="Location check failed. Flagged for review — pay is not blocked.">${icon('alert')}Flagged</span>` : ''}`;
}

export { b64url, fromB64url, hexBytes };
