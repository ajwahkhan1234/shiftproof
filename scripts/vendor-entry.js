// Browser bundle for ShiftProof: site-key signing, QR drawing and QR scanning.
// Build: npm run vendor  (writes public/js/vendor/chain.js)
export { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
export { keccak256, encodeAbiParameters, toHex, hexToBytes, getAddress } from 'viem';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
export { QRCode, jsQR };
