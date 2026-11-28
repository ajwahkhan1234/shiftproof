/* Screenshots used here (src/assets/images/screens/):
   escrow.webp  desktop: employer escrow card (balance / locked / unlocked) and live shifts table */
import { Check, CloudOff, Fingerprint, Flag, Gavel, Lock, MapPin, QrCode, Scale, Timer, Wallet, X, type LucideIcon } from 'lucide-react'
import feature1 from '@/assets/images/brand/feature-1.webp'
import feature2 from '@/assets/images/brand/feature-2.webp'
import feature3 from '@/assets/images/brand/feature-3.webp'
import escrow from '@/assets/images/screens/escrow.webp'
import CountUp from '@/components/CountUp'
import { Avatar, RollButton, StatusPill, Tag } from '@/components/ui'
import { APP_URL } from '@/lib/site'

const chips: { Icon: LucideIcon; bg: string; label: string }[] = [
  { Icon: Fingerprint, bg: 'bg-primary', label: 'Passkey matched' },
  { Icon: QrCode, bg: 'bg-primary-ink', label: 'Site QR fresh' },
  { Icon: MapPin, bg: 'bg-primary', label: 'Inside the geofence' },
  { Icon: Flag, bg: 'bg-money', label: 'Flagged for review' },
  { Icon: CloudOff, bg: 'bg-primary-ink', label: 'Proof saved offline' },
  { Icon: Timer, bg: 'bg-primary', label: 'Dispute window open' },
  { Icon: Wallet, bg: 'bg-money', label: 'Released to wallet' },
]

const checks = [
  { label: 'Passkey', detail: 'Unlocked on the worker’s own phone', tone: 'ok' as const, state: 'Verified' },
  { label: 'Site QR', detail: 'Signed by the site, rotates constantly', tone: 'ok' as const, state: 'Verified' },
  { label: 'Location', detail: 'Can be faked, so it never blocks pay', tone: 'warn' as const, state: 'Flag only' },
]

const live = [
  { time: '08:02', who: 'Bilal Ahmed', right: 'Clocked in', done: true, flag: false },
  { time: '08:04', who: 'Ayesha Noor', right: 'Clocked in', done: true, flag: false },
  { time: '08:05', who: 'Imran Shah', right: 'Clocked in', done: true, flag: false },
  { time: '08:11', who: 'Kashif Ali', right: 'Flagged: location', done: true, flag: true },
  { time: '—', who: 'Sana Riaz', right: 'Shift at 14:00', done: false, flag: false },
]

const Features = () => (
  <section id="features" className="relative pb-8 md:pb-25 lg:pb-50">
    <div className="container">
      <div className="reveal mb-12.5 grid grid-cols-1 items-center gap-3.5 md:grid-cols-2 lg:gap-8">
        <div>
          <Tag className="mb-3.5">Proof, then pay</Tag>
          <h2 className="text-3xl leading-tight font-medium tracking-tight md:text-4xl lg:w-lg lg:text-5xl">Every step leaves a record nobody can rewrite.</h2>
        </div>
        <p className="text-default-600 text-lg leading-normal md:ms-auto lg:w-md">Wage theft works because the boss holds the money and the ledger. ShiftProof moves both into a contract: the wage sits in escrow, the hours sit on-chain, and the rules decide what happens.</p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:gap-7.5">
        {/* Clock-in checks */}
        <div className="reveal bg-default-200 overflow-hidden rounded-3xl">
          <div className="p-5 lg:px-10 lg:pt-10 lg:pb-9">
            <h3 className="text-default-800 mb-2.5 text-xl font-semibold md:text-2xl">Every clock-in carries three checks</h3>
            <p className="text-default-600 max-w-md text-lg">Two of them prove it was really you, at the real site. The third is a hint, and it is treated like one.</p>
          </div>
          <div className="mx-5 mb-7.5 rounded-2xl bg-white p-5 shadow-sm md:mx-auto md:w-115 md:p-6">
            <div className="mb-4 flex items-center gap-3">
              <Avatar initials="BA" className="size-10 text-sm" />
              <div className="text-start">
                <p className="text-default-900 text-base font-semibold">Bilal Ahmed</p>
                <p className="text-default-500 text-sm">Clock-in, 08:02, Karachi site</p>
              </div>
            </div>
            <div className="reveal-stagger stagger-side divide-default-200 divide-y">
              {checks.map((o) => (
                <div key={o.label} className="flex items-center justify-between gap-3 py-3">
                  <div className="text-start">
                    <p className="text-default-900 text-sm font-semibold md:text-base">{o.label}</p>
                    <p className="text-default-500 text-sm">{o.detail}</p>
                  </div>
                  <StatusPill tone={o.tone}>{o.state}</StatusPill>
                </div>
              ))}
            </div>
          </div>
          <div className="relative overflow-hidden">
            <div className="chip-marquee flex w-max gap-3 pb-5 lg:pb-10">
              {[...chips, ...chips].map(({ Icon, bg, label }, i) => (
                <div key={i} className="flex items-center gap-3 rounded-full bg-white py-2 ps-2 pe-5">
                  <div className={`flex size-8 items-center justify-center rounded-full text-white ${bg}`}>
                    <Icon className="size-4" aria-hidden="true" />
                  </div>
                  <span className="text-default-800 text-sm font-medium whitespace-nowrap">{label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Live shifts */}
        <div className="reveal flex flex-col gap-y-5 rounded-3xl bg-cover bg-center p-5 lg:gap-y-10 lg:p-10" style={{ backgroundImage: `url(${feature1})` }}>
          <div>
            <h3 className="mb-2.5 text-xl font-semibold text-white md:text-2xl">One live view of the site</h3>
            <p className="text-lg text-white/70 lg:w-md">Who clocked in, when, and which shifts were flagged. A flag asks for a look. It does not stop the pay.</p>
          </div>
          <div className="w-full rounded-3xl border border-white/25 text-white backdrop-blur-xl lg:max-w-xl">
            <div className="mb-5 flex items-start justify-between gap-3 border-b border-white/25 p-5">
              <div>
                <p className="text-lg font-medium text-white">Live shifts</p>
                <p className="text-sm text-white/65">Karachi construction site</p>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-full border border-white/20 bg-default-950/60 px-3 py-1 text-sm font-bold">4</span>
                <span className="text-sm font-medium text-white/80">on shift</span>
              </div>
            </div>
            <div className="reveal-stagger stagger-side space-y-3 pe-4 pb-5 md:pe-8">
              {live.map((r) => (
                <div key={r.who} className="flex items-stretch gap-3">
                  <div className="flex w-16 shrink-0 items-center justify-end text-sm font-bold text-white/80">{r.time}</div>
                  <div className={`flex min-w-0 grow items-center justify-between gap-2 rounded-xl border p-3 ${r.flag ? 'border-[#f0b45c]/40 bg-[#f0b45c]/15' : r.done ? 'border-white/20 bg-white/10' : 'border-white/10 bg-default-950/50'}`}>
                    <span className="flex items-center gap-2 text-sm font-medium md:text-base">
                      {r.done && !r.flag && <Check className="size-3.5 text-[#6ddb9e]" aria-hidden="true" />}
                      {r.who}
                    </span>
                    <span className="text-end text-xs text-white/75 md:text-sm">{r.right}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Escrow */}
        <div className="reveal lg:col-span-2">
          <div className="relative overflow-hidden rounded-3xl bg-default-950 bg-cover bg-center" style={{ backgroundImage: `url(${feature2})` }}>
            <div className="absolute inset-0 bg-default-950/40" />
            <div className="relative z-10 grid grid-cols-1 items-center gap-6 p-5 pb-0 md:gap-10 lg:grid-cols-5 lg:p-10 lg:pb-0">
              <div className="flex h-full flex-col justify-between lg:col-span-2 lg:pb-10">
                <div>
                  <h3 className="mb-2.5 text-xl leading-tight font-semibold text-white md:text-2xl">An escrow the boss can’t quietly empty</h3>
                  <p className="mb-5 text-base leading-relaxed text-white/70 md:mb-7.5 md:text-lg">The employer tops up a balance in tPKR. Each shift they create locks its wage out of that balance. Unlocked money is still theirs. Locked money can only go where the contract says: to the worker when the shift is verified, or wherever the arbiter rules in a dispute.</p>
                  <RollButton href={APP_URL} variant="white">Open the app</RollButton>
                </div>
                <p className="mt-5 text-sm text-white/55 md:mt-14">*tPKR is a test rupee token (1 tPKR = Rs 1) on Avalanche Fuji. No real money moves.</p>
              </div>
              <div className="relative lg:col-span-3 lg:-mr-24">
                <div className="rise-in -mb-2 overflow-hidden rounded-t-2xl border border-b-0 border-white/20 bg-white">
                  <img src={escrow} alt="ShiftProof employer escrow card showing balance, locked and unlocked tPKR above a table of live shifts" loading="lazy" className="block h-70 w-full object-cover object-top-left md:h-105 lg:h-110" />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* The shift, added up */}
        <div className="reveal relative overflow-hidden rounded-3xl bg-cover bg-center p-5 lg:p-10" style={{ backgroundImage: `url(${feature3})` }}>
          <div className="absolute inset-0 bg-gradient-to-b from-default-950/20 via-default-950/40 to-default-950/75" />
          <div className="relative z-10">
            <div className="mb-6 max-w-2xl md:mb-10">
              <h3 className="mb-2.5 text-xl leading-tight font-semibold text-white md:text-2xl">The shift, added up</h3>
              <p className="text-base leading-relaxed text-white/80 md:w-sm md:text-lg">Pay is the rate times the verified hours, capped at the scheduled shift. One sum, done by the contract.</p>
            </div>
            <div className="reveal-stagger rounded-3xl bg-default-950/85 p-5 backdrop-blur-xl md:p-7">
              <p className="mb-5 text-center text-base font-semibold text-white md:text-lg">Example shift, 08:00–16:00</p>
              {[
                ['Hourly rate', 'Rs 200', 'text-white'],
                ['Verified hours', '8.20h', 'text-white'],
                ['Capped at the schedule', '8.00h', 'text-[#9dc4ff]'],
              ].map(([l, v, t]) => (
                <div key={l} className="flex items-center justify-between border-b border-white/10 py-3">
                  <span className="text-base text-white/75">{l}</span>
                  <span className={`text-base font-semibold ${t}`}>{v}</span>
                </div>
              ))}
              <div className="flex items-center justify-between pt-4">
                <span className="text-base font-semibold text-white">Released to Bilal</span>
                <span className="text-2xl font-semibold tracking-tight text-[#9dc4ff] md:text-3xl"><CountUp to={1600} prefix="Rs " /></span>
              </div>
            </div>
            <div className="reveal-stagger mt-4 grid grid-cols-2 gap-2 [--base:350ms] md:mt-7.5 md:gap-5">
              {[
                ['Dispute window', '2 min', 'In the demo. 24h in production.'],
                ['Then', 'Anyone', 'can trigger the release'],
              ].map(([t, v, f]) => (
                <div key={t} className="rounded-2xl border border-white/10 bg-default-950/40 p-4 backdrop-blur-xl md:p-5">
                  <p className="text-sm leading-snug text-white md:text-base">{t}</p>
                  <p className="mt-1.5 text-2xl font-semibold text-white md:text-3xl">{v}</p>
                  <p className="mt-2 text-sm text-white/65">{f}</p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Disputes */}
        <div className="reveal relative flex flex-col overflow-hidden rounded-3xl bg-default-900 p-5 lg:p-10">
          <div className="bg-primary/35 absolute top-1/2 left-1/2 size-125 -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl" />
          <div className="relative z-10 flex grow flex-col">
            <h3 className="mb-2.5 text-xl leading-tight font-semibold text-white md:text-2xl">A dispute pauses one shift, not the payroll</h3>
            <p className="max-w-md text-base leading-relaxed text-white/75 md:text-lg">A shift can be disputed inside the window. The arbiter rules on that one; everyone else is paid on time.</p>

            <div className="relative mx-auto my-auto w-full max-w-md py-12">
              <div className="absolute top-4 -left-1 z-10 -rotate-12 md:-left-5">
                <span className="relative flex size-14 items-center justify-center rounded-2xl bg-white shadow-xl">
                  <Gavel className="bell-ring text-primary size-7" aria-hidden="true" />
                  <span className="pop-in bg-money absolute -top-1.5 -right-1.5 flex size-6 items-center justify-center rounded-full text-xs font-bold text-white">1</span>
                </span>
              </div>
              <div className="float-card rounded-2xl border border-white/15 bg-white/10 p-5 ps-6 backdrop-blur-xl md:p-6">
                <p className="mt-5 text-sm text-white/65">Shift 08:00–16:00 · Kashif Ali</p>
                <p className="mt-1 text-xl font-medium text-white">Rs 1,600, held for review</p>
                <p className="mt-2 text-sm leading-snug text-white/75">Employer says he left at noon. The site QR says he clocked out at 16:03.</p>
                <div className="mt-5 grid grid-cols-2 gap-3">
                  <span className="flex items-center justify-center gap-1.5 rounded-xl bg-white py-2.5 text-sm font-semibold text-default-900"><Scale className="size-4" aria-hidden="true" />For worker</span>
                  <span className="flex items-center justify-center gap-1.5 rounded-xl bg-default-950/70 py-2.5 text-sm font-semibold text-white"><X className="size-4" aria-hidden="true" />For employer</span>
                </div>
              </div>
            </div>
            <p className="relative text-sm text-white/55"><Lock className="me-1.5 inline size-3.5 align-[-2px]" aria-hidden="true" />For now the arbiter is a single address. A multi-sig or DAO is the next step.</p>
          </div>
        </div>
      </div>
    </div>
  </section>
)

export default Features
