// Test helpers: a software passkey (P-256 WebAuthn assertions) and a site device.
const crypto = require("node:crypto");
const { ethers } = require("hardhat");

const N = BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551");

function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A passkey that lives in memory — the same maths as a phone's authenticator. */
function softPasskey() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const qx = "0x" + Buffer.from(jwk.x, "base64url").toString("hex");
  const qy = "0x" + Buffer.from(jwk.y, "base64url").toString("hex");

  function sign(digestHex, { uv = true } = {}) {
    const challenge = b64url(Buffer.from(digestHex.slice(2), "hex"));
    const clientDataJSON = `{"type":"webauthn.get","challenge":"${challenge}","origin":"https://shiftproof.test","crossOrigin":false}`;
    const rpIdHash = crypto.createHash("sha256").update("shiftproof.test").digest();
    const flags = Buffer.from([uv ? 0x05 : 0x01]);
    const authenticatorData = Buffer.concat([rpIdHash, flags, Buffer.from([0, 0, 0, 1])]);
    const signed = Buffer.concat([authenticatorData, crypto.createHash("sha256").update(clientDataJSON).digest()]);
    const sig = crypto.sign("sha256", signed, { key: privateKey, dsaEncoding: "ieee-p1363" });
    let s = BigInt("0x" + sig.subarray(32).toString("hex"));
    if (s > N / 2n) s = N - s;
    return {
      r: "0x" + sig.subarray(0, 32).toString("hex"),
      s: ethers.toBeHex(s, 32),
      challengeIndex: clientDataJSON.indexOf('"challenge":"'),
      typeIndex: clientDataJSON.indexOf('"type":"webauthn.get"'),
      authenticatorData: "0x" + authenticatorData.toString("hex"),
      clientDataJSON,
    };
  }
  return { qx, qy, sign };
}

/** Deploy a passkey wallet and return a helper that sends calls through it. */
async function passkeyWallet(factory, relayer) {
  const key = softPasskey();
  await (await factory.connect(relayer).createWallet(key.qx, key.qy, ethers.ZeroAddress)).wait();
  const address = await factory.walletAddress(key.qx, key.qy, ethers.ZeroAddress);
  const wallet = await ethers.getContractAt("ShiftWallet", address);
  async function call(target, fn, args) {
    const data = target.interface.encodeFunctionData(fn, args);
    const to = await target.getAddress();
    const digest = await wallet.digest(to, data);
    return wallet.connect(relayer).execute(to, data, key.sign(digest));
  }
  return { address, wallet, key, call };
}

/** A supervisor device: secp256k1 key that signs (siteId, siteTime). */
function siteDevice() {
  const w = ethers.Wallet.createRandom();
  async function proof(escrow, siteId, siteTime) {
    const m = await escrow.siteMessage(siteId, siteTime);
    return w.signMessage(ethers.getBytes(m));
  }
  return { address: w.address, proof };
}

module.exports = { softPasskey, passkeyWallet, siteDevice };
