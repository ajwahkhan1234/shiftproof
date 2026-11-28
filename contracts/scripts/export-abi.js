// Copies contract ABIs into the app: node scripts/export-abi.js (after `npx hardhat compile`)
const fs = require("node:fs");
const a = (n, f = n) => require(`../artifacts/contracts/${f}.sol/${n}.json`).abi;
fs.writeFileSync(__dirname + "/../../api/_lib/chain/abi.js",
  "// Generated from contracts/artifacts by contracts/scripts/export-abi.js — do not edit.\n" +
  `export const escrowAbi = ${JSON.stringify(a("PayrollEscrow"))};\n` +
  `export const tokenAbi = ${JSON.stringify(a("TestRupee"))};\n` +
  `export const walletAbi = ${JSON.stringify(a("ShiftWallet"))};\n` +
  `export const factoryAbi = ${JSON.stringify(a("WalletFactory", "ShiftWallet"))};\n`);
