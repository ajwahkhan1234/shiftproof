<p align="center">
  <img src="public/brand/shiftproof-logo.png" width="320" alt="ShiftProof">
</p>

<p align="center">
  <b>A decentralized wage system that stops wage theft.</b><br>
  Wages locked in escrow before the shift. Released automatically after it. Hours nobody can edit.
</p>

---

## What it is

Before a shift starts, the employer locks the full wage in a smart-contract escrow.
Workers clock in and out with a **passkey on their own phone**, a **rotating QR code**
signed by a device at the site, and a **location check**. When a verified shift ends,
pay is **released automatically** after a short dispute window, and the hours **can't be
edited afterward by anyone**. It **works offline**: a scanned proof is saved on the phone
and submitted when signal returns — the contract records the site's signed time, so bad
signal never costs a worker a day's pay.

**Payday Panic** (`/play`, `/party`) is a retro arcade game on the same contracts.
Players dodge a shady boss whose tricks come from real wage-theft cases, and every
in-game clock-in and payment is a real blockchain transaction.

| | |
|---|---|
| Landing page | https://shiftproof-landing.vercel.app |
| App | https://shiftproof-landing.vercel.app/app/ |
| Game | https://shiftproof-landing.vercel.app/play/ · party mode `/party/` |
| Chain | Avalanche Fuji C-Chain testnet (chain 43113) |
| Contracts | see `api/_lib/chain/deployment.js` and the table below |

## Disclosure

ShiftProof is built on **PayPoint**, a time-clock and payroll app I built before this
hackathon and that runs real payroll for a small team. The PayPoint parts (accounts,
PIN clock, roster, invoices) existed before. **Built during the hackathon:** the
contracts (`contracts/`), passkey smart wallets and the gas relayer
(`api/_lib/chain/`, `api/_routes/chain.js`), every on-chain screen (`public/js/views/escrow.js`,
`workershift.js`, `public/site.html`, `public/arbiter.html`), offline mode (`public/sw.js`,
the outbox in `public/js/onchain.js`), Payday Panic (`public/play`, `public/party`,
`api/_routes/party.js`) and the landing page (`landing/`). The live PayPoint app is
untouched; this is a separate deployment with its own database.

## Architecture

```
 ┌──────────────── ShiftProof app (Vercel, ONCHAIN_MODE=on) ────────────────┐
 │  Worker phone        Site display        Employer          Payday Panic   │
 │  passkey · scan QR   holds site key      deposit · shifts  /play  /party  │
 │  offline outbox      signs QR /30 s      sites · disputes  guest wallets  │
 └───────┬──────────────────────────────────────────┬────────────────────────┘
         │ signed actions (WebAuthn / guest key)    │
         ▼                                          │
 ┌──────────────────────────────┐                   │
 │ Relayer (serverless function)│  pays the gas, only for ShiftProof's own
 │ simulate → send → receipt    │  contracts, rate-limited per wallet / IP / day
 └───────┬──────────────────────┘
         ▼
 ┌──────────── Avalanche Fuji ───────────┐   events   ┌──────────── Sync job ────────────┐
 │ ShiftWallet (passkey smart wallet)    │──────────▶ │ reads logs from the last block,  │
 │ PayrollEscrow  ·  tPKR  ·  Factory    │            │ re-reads each shift (chain wins) │
 └───────────────────────────────────────┘            └───────────────┬──────────────────┘
                                                                     ▼
                                       Neon Postgres: names, CNIC, phones, exact site
                                       coordinates, dispute text — never on-chain
```

**Passkey wallets without a wallet provider.** Each person's `ShiftWallet` is owned by
the P-256 key behind their phone's passkey. The wallet verifies the WebAuthn assertion
on-chain (OpenZeppelin `WebAuthn`/`P256`, the secp256r1 (P-256) precompile, with a Solidity fallback), so the
fingerprint or face unlock *is* the signature. The relayer only submits it and pays gas —
it cannot act for anyone. Wallet addresses are deterministic (CREATE2) and stored next
to the existing account; nobody re-registers. Guests in the game use a browser-held key
instead (`executeWithKey`), so a party of 50 needs no sign-up.

## The contracts

| Contract | Job |
|---|---|
| `TestRupee` (tPKR) | Mock stablecoin pegged 1:1 to PKR, testnet only. `faucet()` with a 1-hour cooldown. |
| `PayrollEscrow` | Deposits, minimum-wage lock, shifts, site-signed check-in/out, dispute window, release, arbiter resolution, pause. |
| `ShiftWallet` / `WalletFactory` | Passkey smart wallet; signature binds chain, wallet, nonce, target and calldata. |

Rules the escrow enforces, whatever the app does:

- **Pay is locked up front** — `createShift` moves the full `rate × hours` from the unlocked balance into `locked`.
- **Minimum-wage lock** — the arbiter stores a minimum hourly rate per province (Punjab, Sindh, KP Rs 40,000/month → Rs 193/h; federal and Balochistan Rs 37,000 → Rs 178/h, at 208 h/month). Lower rates revert `BelowMinimumWage`. *Confirm current notified figures before a demo.*
- **Records are append-only** — there is no function that edits a check-in or check-out.
- **Site proof** — the QR carries `siteId`, `siteTime` and an EIP-191 signature over `keccak256(abi.encode("ShiftProof site", chainId, escrow, siteId, siteTime))`; another site, contract or chain can't replay it, and each proof is accepted once per shift. Proofs up to 12 h old are accepted (offline mode); the shift records the site's time, not the arrival time.
- **Pay is proportional** — `rate × verified hours`, capped at the scheduled shift; the rest returns to the employer's unlocked balance.
- **Dispute window** — 2 minutes in this demo deployment (constructor setting; 24 h in production). Then **anyone** can call `release`.
- **No hostage-taking** — `cancelShift` is blocked once a shift has started until a late offline proof could no longer arrive; `pause` stops new deposits and shifts but never `release`, `dispute` or `resolve`.
- **Separation of duties** — the arbiter can't be the deployer; the employer can't resolve.

`contracts/test/escrow.test.js` — 25 tests, including every case in the plan (happy path,
below minimum, insufficient balance, wrong worker, forged/expired/replayed QR, early and
double release, dispute split, locked funds, proportional pay, pause) plus passkey-wallet
signatures, replay and redirect.

```bash
cd contracts && npm install && npx hardhat test
```

## Running it locally

```bash
npm install && (cd contracts && npm install)
cd contracts && npx hardhat node                      # terminal 1
npx hardhat run scripts/deploy.js --network localhost  # writes api/_lib/chain/deployment.js
cd .. && cp .env.example .env.local                   # DATABASE_URL, APP_SECRET, keys below
node --env-file=.env.local scripts/migrate.js
node --env-file=.env.local scripts/seed.js            # demo crew, password shiftproof123
npm run build                                         # landing page → public/
node --env-file=.env.local scripts/dev-server.js      # http://localhost:3000 (app at /app/)
node --env-file=.env.local tests/chain-e2e.mjs        # full flow through the API
```

Environment (all secrets live only in env vars — never in the repo or the bundle):
`ONCHAIN_MODE=on`, `RPC_URL`, `RELAYER_KEY`, `ARBITER_KEY`, `DEMO_EMPLOYER_KEY`,
`GAME_SITE_KEY`, `ARBITER_PASSCODE`, `PARTY_PASSCODE`, `CRON_SECRET`, plus PayPoint's
`DATABASE_URL`, `APP_SECRET`.

Demo logins (seed): `owner@shiftproof.demo` (employer), `admin@shiftproof.demo`
(site manager), `bilal@shiftproof.demo` and four more workers — all `shiftproof123`.
Arbiter console: `/arbiter`. Site QR display: `/site?site=<id>`.

## Privacy: what lives where

| On-chain | In ShiftProof's database |
|---|---|
| Wallet addresses | Names, phone numbers, CNIC, photos |
| Shift times, rate, check-in / check-out times | Site names and exact coordinates |
| Hashes of rounded location and of dispute reasons | Full dispute text |
| Locked and released amounts | Mirrored shift and payout status |

## Honest limits

- **Testnet only; the contracts are not audited.** No real wages go through them.
- **The arbiter is one admin address** for now. A multi-signature panel or a DAO is the next step.
- **GPS can be faked**, so a failed geofence only flags a shift — it never blocks pay
  (blocking on GPS is how India's NMMS attendance app cost workers their wages).
- **Someone at the site could photograph the QR** and send it to an absent worker within
  30 seconds. The geofence flag and the supervisor's view cover this for now; Bluetooth
  or NFC proximity is the upgrade path.
- **The relayer is a stand-in for an ERC-4337 bundler and paymaster**: same user
  experience (passkey, no gas), but a single sponsor key.
- **Paying real wages in stablecoins in Pakistan needs a legal check first.**

## Security notes

ReentrancyGuard + SafeERC20 on every token move, checks-effects-interactions, a role check
on every function, locked funds tracked separately from withdrawable balance,
chain-id/contract-bound signatures, one-time site proofs, a pause that can't trap wages,
no upgradeability. The relayer only sponsors an allow-list of escrow/token functions
(approvals only to the escrow), simulates every call first, and rate-limits per wallet,
per IP and per day. Personal data never goes on-chain.
