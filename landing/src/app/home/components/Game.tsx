/* Screenshots used here (src/assets/images/screens/):
   game.webp   desktop: Payday Panic retro game screen
   party.webp  desktop: party mode big screen with the join QR and live transactions */
import { Gamepad2, ShieldCheck, Users } from 'lucide-react'
import heroImage from '@/assets/images/brand/hero.webp'
import game from '@/assets/images/screens/game.webp'
import party from '@/assets/images/screens/party.webp'
import { RollButton } from '@/components/ui'
import { PARTY_URL, PLAY_URL } from '@/lib/site'

const levels = [
  { n: '1', place: 'Brick kiln', trick: 'The munshi forges the ledger.', blocked: 'Records can’t be edited.' },
  { n: '2', place: 'Karachi construction site', trick: 'The thekedar disappears on payday.', blocked: 'Escrow releases automatically.' },
  { n: '3', place: 'Factory', trick: 'The boss offers half the minimum wage.', blocked: 'The minimum-wage lock reverts it.' },
  { n: '4', place: 'Village road', trick: 'The signal dies at clock-out.', blocked: 'The offline proof syncs later.' },
]

const partySteps = [
  'The audience scans a QR on the big screen and gets a guest wallet. No sign-up.',
  'Everyone clocks in to a demo shift from their own phone.',
  'The presenter plays the Shady Boss. Every trick fails live, with the contract’s real rejection on screen.',
  'The window closes and everyone’s tPKR arrives at once.',
]

const Game = () => (
  <section id="game" className="pb-25 lg:pb-50">
    <div className="container">
      <div className="reveal relative overflow-hidden rounded-3xl bg-default-950 bg-cover bg-center" style={{ backgroundImage: `url(${heroImage})` }}>
        <div className="absolute inset-0 bg-default-950/55" />
        <div className="relative z-10 p-5 md:p-8.5 lg:p-15">
          <div className="mb-8 grid grid-cols-1 items-end gap-5 md:mb-12.5 lg:grid-cols-2 lg:gap-10">
            <div>
              <span className="mb-3.5 inline-block rounded-full border border-white/20 bg-white/10 px-5 py-1.5 text-sm font-medium text-white backdrop-blur-md">The demo is a game</span>
              <h2 className="text-3xl leading-tight font-medium tracking-tight text-white md:text-4xl lg:text-5xl">Payday Panic</h2>
              <p className="mt-2.5 text-lg text-white/75 md:text-xl">A retro arcade game on the same contracts. You dodge a shady boss whose tricks come from real wage-theft cases, from 7-Eleven in Australia to migrant workers in Qatar.</p>
            </div>
            <div className="lg:text-end">
              <p className="mb-5 text-base text-white/70 md:text-lg">Every in-game payment is a real transaction on Avalanche Fuji.</p>
              <div className="flex flex-col gap-3 sm:flex-row lg:justify-end">
                <RollButton href={PLAY_URL} variant="white">
                  <Gamepad2 className="size-4" aria-hidden="true" />
                  Play Payday Panic
                </RollButton>
                <RollButton href={PARTY_URL} variant="glass">
                  <Users className="size-4" aria-hidden="true" />
                  Party mode
                </RollButton>
              </div>
            </div>
          </div>

          <div className="mb-8 overflow-hidden rounded-2xl border border-white/20 shadow-2xl md:mb-12.5">
            <img src={game} alt="Payday Panic, a retro arcade game: the worker dodges the shady boss on a construction site" loading="lazy" className="block aspect-[16/9] w-full bg-black object-cover object-top-left" />
          </div>

          <div className="reveal-stagger grid grid-cols-1 gap-3 sm:grid-cols-2 md:gap-5 lg:grid-cols-4">
            {levels.map((l) => (
              <div key={l.n} className="flex flex-col rounded-2xl border border-white/15 bg-white/5 p-4 backdrop-blur-xl md:p-5">
                <p className="text-sm font-medium text-white/60">Level {l.n}</p>
                <h3 className="mt-1 mb-3 text-lg font-semibold text-white md:text-xl">{l.place}</h3>
                <p className="text-base text-white/80">{l.trick}</p>
                <p className="mt-auto flex items-start gap-2 pt-4 text-sm font-semibold text-[#9dc4ff] md:text-base">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  {l.blocked}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 items-center gap-7.5 lg:mt-7.5 lg:grid-cols-5 lg:gap-10">
        <div className="reveal lg:col-span-2">
          <h3 className="text-default-900 mb-2.5 text-2xl font-medium tracking-tight md:text-3xl">Party mode, for a room full of people</h3>
          <ol className="mt-5 space-y-3">
            {partySteps.map((s, i) => (
              <li key={s} className="flex items-start gap-3.5">
                <span className="bg-primary flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white">{i + 1}</span>
                <p className="text-default-700 text-base leading-normal md:text-lg">{s}</p>
              </li>
            ))}
          </ol>
        </div>
        <div className="reveal lg:col-span-3">
          <div className="border-default-200 overflow-hidden rounded-2xl border bg-white shadow-2xl shadow-default-900/15">
            <img src={party} alt="Payday Panic party mode on a big screen: a join QR code and a live feed of transactions" loading="lazy" className="block aspect-[16/10] w-full object-cover object-top-left" />
          </div>
        </div>
      </div>
    </div>
  </section>
)

export default Game
