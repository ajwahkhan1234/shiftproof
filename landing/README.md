# ShiftProof landing page

Marketing page for ShiftProof, a decentralized wage system that stops wage theft, and
Payday Panic, the arcade game built on the same contracts. React 19 + Tailwind 4 + Vite.
Every link to the app, the game and the repo lives in `src/lib/site.ts`.

    npm install
    npm run dev       # local development
    npm run build     # type-check and build to dist/
    npm run lint

## Screenshots

The page imports app screenshots from `src/assets/images/screens/`. Drop real captures in
with these exact names and rebuild; each component lists the files it uses at the top.

| File | What it should show |
| --- | --- |
| escrow.webp | Employer escrow card (balance / locked / unlocked) and live shifts table |
| create-shift.webp | Create-shift form with the provincial minimum next to the rate |
| sites.webp | Registered work sites and the paired supervisor device |
| live-shifts.webp | Live shifts with flagged rows and the countdown to automatic payout |
| site-qr.webp | Full-screen rotating signed site QR |
| arbiter.webp | Dispute resolution |
| roster.webp | Daily roster |
| m-clock.webp | Phone, 390 wide: worker "Today's shift" with the Clock in button |
| m-scan.webp | Phone: scanning the site QR |
| m-paid.webp | Phone: pay history with "Recorded on-chain" and explorer links |
| m-offline.webp | Phone: "Saved offline, will sync" |
| game.webp | Payday Panic game screen |
| party.webp | Party mode big screen with the join QR and live transactions |

Desktop captures are shown at 16:10 and cropped from the top left; phone captures are
shown at 780×1688 (390 wide at 2x).

## Brand

Logo files are in `src/assets/images/brand/`: `logo.png` (transparent lockup),
`logo-white.png` (for dark backgrounds), `logo-full.png` (full-resolution lockup) and
`mark.png` (square S mark). Favicons are in `public/`.
