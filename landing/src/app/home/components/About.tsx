/* Screenshots used here (src/assets/images/screens/):
   m-scan.webp  phone: scanning the site QR */
import { Banknote, Check, CloudOff, Fingerprint, Flag, Lock, MapPin, MonitorSmartphone, QrCode, Scale, Timer, Wallet, type LucideIcon } from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import cloud01 from '@/assets/images/locations/cloud-01.webp'
import cloud02 from '@/assets/images/locations/cloud-02.webp'
import cloud04 from '@/assets/images/locations/cloud-04.webp'
import qr from '@/assets/images/brand/qr.svg'
import scan from '@/assets/images/screens/m-scan.webp'
import { Avatar, Phone, RollButton, StatusPill } from '@/components/ui'
import { APP_URL } from '@/lib/site'

const ShiftBars = () => (
  <div className="w-full space-y-2.5">
    {[
      ['w-3/4', 'ms-[10%]', 'bg-primary-line'],
      ['w-2/3', 'ms-[12%]', 'bg-primary-line'],
      ['w-1/2', 'ms-[28%]', 'bg-warn-line'],
      ['w-3/4', 'ms-[8%]', 'bg-primary-line'],
    ].map(([w, m, c], i) => (
      <div key={i} className="bg-default-100 h-3 rounded-full">
        <div className={`h-3 rounded-full ${w} ${m} ${c}`} />
      </div>
    ))}
  </div>
)

const Tile = ({ children }: { children: ReactNode }) => <div className="flex size-32.5 flex-col items-center justify-center gap-2 rounded-3xl bg-white p-3.5 text-center shadow-lg shadow-default-900/5 md:size-37.5">{children}</div>

const mini: ReactNode[] = [
  <Tile key="passkey">
    <span className="bg-primary-wash text-primary flex size-12 items-center justify-center rounded-full"><Fingerprint className="size-7" /></span>
    <span className="text-default-700 text-xs font-medium">Passkey, no password</span>
  </Tile>,
  <Tile key="bars"><ShiftBars /></Tile>,
  <Tile key="qr">
    <img src={qr} alt="" loading="lazy" className="size-18 md:size-20" />
    <span className="text-default-500 text-xs">Signed, rotating</span>
  </Tile>,
  <Tile key="locked">
    <span className="text-default-500 text-xs">Locked in escrow</span>
    <span className="text-money text-xl font-semibold tracking-tight md:text-2xl">Rs 1,600</span>
    <span className="text-default-500 text-xs">1 shift, 8 hours</span>
  </Tile>,
  <Tile key="status">
    <Avatar initials="BA" />
    <StatusPill tone="ok">Clocked in</StatusPill>
  </Tile>,
  <Tile key="flag">
    <StatusPill tone="warn">Flagged</StatusPill>
    <span className="text-default-800 text-xs leading-tight font-medium">Outside the geofence. Pay still on track.</span>
  </Tile>,
  <Tile key="paid">
    <span className="bg-ok-wash text-ok flex size-9 items-center justify-center rounded-full"><Check className="size-5" /></span>
    <span className="text-default-800 text-xs leading-tight font-medium">Released, recorded on-chain</span>
  </Tile>,
  <Tile key="offline">
    <span className="text-default-500 text-xs">No signal at 17:00</span>
    <span className="text-default-900 text-base leading-tight font-semibold">Saved offline</span>
    <StatusPill tone="brand">Will sync</StatusPill>
  </Tile>,
]

type Feature = { Icon: LucideIcon; bg: string; label: string }

const features: Feature[] = [
  { Icon: Lock, bg: 'bg-money', label: 'Escrow before the shift' },
  { Icon: Fingerprint, bg: 'bg-primary', label: 'Passkey clock-in' },
  { Icon: QrCode, bg: 'bg-primary-ink', label: 'Rotating site QR' },
  { Icon: MapPin, bg: 'bg-primary', label: 'Location check' },
  { Icon: Scale, bg: 'bg-money', label: 'Minimum-wage lock' },
  { Icon: CloudOff, bg: 'bg-primary-ink', label: 'Works offline' },
  { Icon: Timer, bg: 'bg-primary', label: 'Dispute window' },
  { Icon: Wallet, bg: 'bg-money', label: 'Automatic release' },
]

const Row = ({ dir }: { dir: 'left' | 'right' }) => {
  const set = (offset: number) => (
    <div className="flex items-center gap-5">
      {features.map(({ Icon, bg, label }, i) => (
        <Fragment key={label}>
          <div className="inline-flex size-32.5 flex-col items-center justify-center gap-4 rounded-3xl bg-white p-4 shadow-lg shadow-default-900/5 md:size-37.5">
            <div className={`flex size-9 shrink-0 items-center justify-center rounded-full text-white md:size-12.5 ${bg}`}>
              <Icon className="size-4.5 md:size-6" aria-hidden="true" />
            </div>
            <span className="text-default-800 text-center text-sm leading-tight font-medium md:text-base">{label}</span>
          </div>
          {mini[(i + offset) % mini.length]}
        </Fragment>
      ))}
    </div>
  )
  return (
    <div className={`${dir === 'left' ? 'animate-marquee-left' : 'animate-marquee-right'} flex w-max gap-5`}>
      {set(dir === 'left' ? 0 : 4)}
      {set(dir === 'left' ? 0 : 4)}
    </div>
  )
}

const pills = [
  { c: 'animate-imageSwap', node: <span className="bg-money flex h-full items-center justify-center text-white"><Lock className="size-3.5 md:size-6" /></span> },
  { c: 'animate-imageSwap2', node: <span className="bg-primary flex h-full items-center justify-center text-white"><Fingerprint className="size-3.5 md:size-6" /></span> },
  { c: 'animate-imageSwap3', node: <span className="bg-primary-wash text-primary flex h-full items-center justify-center"><QrCode className="size-3.5 md:size-6" /></span> },
  { c: 'animate-imageSwap4', node: <span className="bg-ok-wash text-ok flex h-full items-center justify-center"><Flag className="size-3.5 md:size-6" /></span> },
]

const audiences = ['#DailyWages', '#ConstructionSites', '#Factories', '#BrickKilns']

const About = () => (
  <section className="relative pt-10 pb-20 text-center lg:pt-6 lg:pb-50">
    <div className="container">
      <div className="reveal md:mb-15">
        <h2 className="text-default-900 mx-auto mb-10 max-w-5xl text-center text-3xl leading-tight font-medium tracking-tight md:text-5xl">
          The money is locked before anyone picks up a tool{' '}
          <span className="relative inline-block h-6.5 w-12.5 overflow-hidden rounded-full align-middle md:h-11 md:w-22.5">
            {pills.map((p) => (
              <span key={p.c} className={`absolute inset-0 ${p.c}`}>{p.node}</span>
            ))}
          </span>{' '}
          the shift is proven on the worker’s own phone, and the pay{' '}
          <span className="bg-money-wash text-money mx-1 inline-flex size-7.5 items-center justify-center rounded-full align-middle md:size-13">
            <Banknote className="size-4 md:size-7" aria-hidden="true" />
          </span>{' '}
          arrives without anyone having to approve it.
        </h2>

        <p className="text-default-500 mb-3.5 text-base font-medium md:text-xl lg:text-2xl">Built for work that is paid by the shift.</p>

        <div className="reveal-stagger flex flex-wrap justify-center gap-3.5">
          {audiences.map((tag) => (
            <span key={tag} className="bg-default-200 text-default-800 rounded-full px-3.5 py-2 text-sm font-semibold">
              {tag}
            </span>
          ))}
        </div>
      </div>

      <div className="relative flex min-h-125 w-full flex-col items-center justify-center overflow-hidden py-8 md:min-h-210">
        <div className="bg-body-bg pointer-events-none absolute inset-y-0 -left-20 z-20 hidden w-37.5 blur-[20px] md:block" />
        <div className="bg-body-bg pointer-events-none absolute inset-y-0 -right-20 z-20 hidden w-37.5 blur-[30px] md:block" />

        <div className="overflow-hidden py-6"><Row dir="left" /></div>
        <div className="overflow-hidden pb-6"><Row dir="right" /></div>

        <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
          <Phone src={scan} alt="ShiftProof on a phone, scanning the rotating QR code shown at the work site" className="float-slow w-46 md:w-85" />
        </div>
      </div>

      <div className="reveal mx-auto mt-4 flex flex-col items-center gap-y-5 px-2 md:mt-12 md:px-6">
        <div className="border-default-200 flex items-center gap-2 rounded-full border bg-white px-3.5 py-2 md:px-5">
          <MonitorSmartphone className="text-primary size-4 shrink-0" aria-hidden="true" />
          <p className="text-default-500 text-sm font-medium"><span className="text-default-900 font-medium">Runs in the phone’s browser.</span> No crypto to buy, no seed phrase.</p>
        </div>

        <p className="text-default-700 mb-2.5 max-w-xl text-base leading-normal md:text-lg">Gas is sponsored and the wallet is a passkey, so a worker never touches a token exchange. They see a shift, a button and a payment.</p>

        <div className="relative z-10 flex w-full flex-col justify-center gap-3 sm:flex-row md:gap-5">
          <RollButton href={APP_URL}>Open the app</RollButton>
          <RollButton href="#how" variant="soft">See how it works</RollButton>
        </div>
      </div>
    </div>

    <div className="relative hidden lg:block">
      <img src={cloud04} loading="lazy" alt="" className="absolute inset-s-0 inset-e-0 -bottom-100 -z-5 h-148 w-full object-cover" />
      <img src={cloud02} loading="lazy" alt="" className="absolute inset-e-0 -bottom-38 -z-5 h-75" />
      <img src={cloud01} loading="lazy" alt="" className="absolute inset-s-0 -bottom-48 -z-5 h-75" />
    </div>
  </section>
)

export default About
