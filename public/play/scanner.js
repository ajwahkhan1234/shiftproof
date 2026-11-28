// Camera QR scanner: BarcodeDetector where available, jsQR otherwise.
// Always offers a paste box (desktop demos, or a phone without a camera).
import { jsQR } from '/js/vendor/chain.js';

export function scanQr({ title = 'Scan the site QR on the big screen', accept = (t) => /^SP1\|/.test(t) } = {}) {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'scanner';
    el.innerHTML = `
      <video playsinline muted></video>
      <div class="frame"></div>
      <div class="bar">
        <div class="msg">${title}</div>
        <textarea placeholder="No camera? Paste the code here (SP1|…)"></textarea>
        <div style="display:flex;gap:8px"><button class="pbtn" data-use type="button" style="flex:1">USE CODE</button><button class="pbtn ghost" data-cancel type="button" style="flex:1">CANCEL</button></div>
      </div>`;
    document.body.append(el);
    const video = el.querySelector('video');
    const msg = el.querySelector('.msg');
    const ta = el.querySelector('textarea');
    let stream = null;
    let done = false;
    let raf = 0;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const detector = 'BarcodeDetector' in window ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;

    function finish(value) {
      if (done) return;
      done = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      el.remove();
      resolve(value);
    }
    el.querySelector('[data-cancel]').onclick = () => finish(null);
    el.querySelector('[data-use]').onclick = () => {
      const v = ta.value.trim();
      if (accept(v)) finish(v); else msg.textContent = 'That is not a ShiftProof site code.';
    };

    let last = 0;
    async function tick(t) {
      if (done) return;
      raf = requestAnimationFrame(tick);
      if (t - last < 180 || video.readyState < 2) return;
      last = t;
      try {
        let text = null;
        if (detector) {
          const codes = await detector.detect(video);
          text = codes[0]?.rawValue || null;
        } else {
          const w = video.videoWidth, h = video.videoHeight;
          const s = Math.min(1, 640 / Math.max(w, h));
          canvas.width = Math.round(w * s); canvas.height = Math.round(h * s);
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          text = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data || null;
        }
        if (text && accept(text)) { navigator.vibrate?.(60); finish(text); }
        else if (text) msg.textContent = 'That QR is not the site code — aim at the SITE QR.';
      } catch { /* keep trying */ }
    }

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        video.srcObject = stream;
        await video.play();
        raf = requestAnimationFrame(tick);
      } catch {
        msg.textContent = 'Camera unavailable — paste the code instead.';
        video.style.display = 'none';
        el.querySelector('.frame').style.display = 'none';
      }
    })();
  });
}
