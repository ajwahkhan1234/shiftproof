import { CloudOff, ExternalLink } from 'lucide-react'
import { type ReactNode } from 'react'
import feature1 from '@/assets/images/brand/feature-1.webp'
import feature3 from '@/assets/images/brand/feature-3.webp'
import hero from '@/assets/images/brand/hero.webp'
import sky from '@/assets/images/brand/sky.webp'
import { Avatar, StatusPill } from '@/components/ui'

type Moment = { when: string; who: string; bg: string; overlay: string; visual: ReactNode; text: string }

const Glass = ({ children }: { children: ReactNode }) => <div className="w-full rounded-2xl bg-white p-4 text-start whitespace-normal shadow-xl">{children}</div>

const moments: Moment[] = [
  {
    when: '07:40', who: 'The contractor', bg: `url(${hero})`, overlay: 'from-default-950/85 via-default-950/15 to-default-950/35',
    visual: <Glass><p className="text-default-500 text-xs">Shift created, 08:00–16:00</p><p className="text-money mt-1 text-2xl font-semibold tracking-tight">Rs 1,600 locked</p><div className="mt-3"><StatusPill tone="brand">Above the Sindh minimum</StatusPill></div></Glass>,
    text: 'The wage leaves the employer’s balance before the day begins.',
  },
  {
    when: '08:02', who: 'Bilal, at the Karachi site', bg: `url(${feature1})`, overlay: 'from-default-950/85 via-default-950/10 to-default-950/30',
    visual: <Glass><div className="flex items-center gap-3"><Avatar initials="BA" /><div><p className="text-default-900 text-sm font-semibold">Today’s shift</p><p className="text-default-500 text-xs">Passkey + site QR + location</p></div></div><div className="mt-3"><StatusPill tone="ok">Clocked in</StatusPill></div></Glass>,
    text: 'A fingerprint on his own phone and one scan of the code at the gate.',
  },
  {
    when: '08:11', who: 'Kashif, same site', bg: `url(${sky})`, overlay: 'from-default-950/80 via-transparent to-default-950/20',
    visual: <Glass><p className="text-default-500 text-xs">Location check</p><p className="text-default-900 mt-1 text-sm font-semibold">Outside the geofence by 140 m</p><div className="mt-3 flex flex-wrap gap-2"><StatusPill tone="warn">Flagged</StatusPill><StatusPill tone="ok">Pay not blocked</StatusPill></div></Glass>,
    text: 'GPS drifts and can be faked, so a miss is a note for later, never a lost day.',
  },
  {
    when: '16:03', who: 'Ayesha, on the village road', bg: `url(${feature3})`, overlay: 'from-default-950/85 via-default-950/10 to-default-950/25',
    visual: <Glass><p className="text-default-500 flex items-center gap-1.5 text-xs"><CloudOff className="size-3.5" aria-hidden="true" />No signal</p><p className="text-default-900 mt-1 text-2xl font-semibold tracking-tight">Saved offline</p><p className="text-default-500 mt-1 text-xs">Will sync when the phone is back online</p></Glass>,
    text: 'The clock-out proof waits on her phone with the time the site signed.',
  },
  {
    when: '16:05', who: 'Anyone', bg: `url(${feature1})`, overlay: 'from-default-950/85 via-default-950/10 to-default-950/30',
    visual: <Glass><p className="text-default-900 text-2xl font-semibold tracking-tight">Window closed</p><p className="text-default-500 mb-3 text-xs">2 minutes in the demo, no dispute</p><StatusPill tone="ok">Release triggered</StatusPill></Glass>,
    text: 'No approval step. Anyone can press release once the window is over.',
  },
  {
    when: '16:06', who: 'Bilal’s wallet', bg: `url(${hero})`, overlay: 'from-default-950/85 via-default-950/15 to-default-950/35',
    visual: <Glass><p className="text-default-500 text-xs">Paid</p><p className="text-money mt-1 text-3xl font-semibold tracking-tight">Rs 1,600 tPKR</p><p className="text-primary mt-1 flex items-center gap-1 text-xs font-semibold">Recorded on-chain <ExternalLink className="size-3" aria-hidden="true" /></p></Glass>,
    text: 'The payment and the hours behind it, on a public explorer for good.',
  },
]

const Card = ({ m }: { m: Moment }) => (
  <div className="lift relative flex h-110 w-78 shrink-0 flex-col justify-between overflow-hidden rounded-2xl bg-cover bg-center p-5 whitespace-normal md:h-128 md:w-95 md:p-7.5" style={{ backgroundImage: m.bg }}>
    <div className={`absolute inset-0 bg-gradient-to-t ${m.overlay}`} />
    <p className="relative z-10 text-lg font-medium text-white">
      {m.when}
      <span className="mt-0.5 block text-sm font-medium text-white/75">{m.who}</span>
    </p>
    <div className="relative z-10">
      <div className="mb-5">{m.visual}</div>
      <p className="text-lg leading-tight font-medium text-white">{m.text}</p>
    </div>
  </div>
)

const Week = () => (
  <section className="py-25 lg:py-50" id="day">
    <div className="container">
      <div className="reveal mb-8 flex flex-col items-start justify-between gap-4 md:mb-12.5 md:flex-row md:items-end md:gap-8">
        <h2 className="text-default-900 text-3xl leading-tight font-medium tracking-tight md:w-lg md:text-4xl lg:text-5xl">One shift on a ShiftProof site</h2>
        <p className="text-default-600 text-lg md:max-w-xs md:text-end">Six moments from a made-up crew, with the demo’s short dispute window.</p>
      </div>
    </div>

    <div className="marquee-pause relative flex gap-7.5 overflow-hidden">
      <div className="animate-marquee flex gap-7.5 py-4 whitespace-nowrap">
        {moments.map((m) => <Card key={m.when} m={m} />)}
      </div>
      <div aria-hidden="true" className="animate-marquee flex gap-7.5 py-4 whitespace-nowrap">
        {moments.map((m) => <Card key={m.when} m={m} />)}
      </div>
    </div>
  </section>
)

export default Week
