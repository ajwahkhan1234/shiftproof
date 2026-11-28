/* Screenshots used here (src/assets/images/screens/):
   create-shift.webp  desktop: create-shift form, provincial minimum shown next to the rate
   site-qr.webp       desktop/tablet: full-screen rotating signed site QR
   live-shifts.webp   desktop: live shifts, flagged rows, countdown to automatic payout */
import { Fingerprint, Lock, Wallet, type LucideIcon } from 'lucide-react'
import createShift from '@/assets/images/screens/create-shift.webp'
import liveShifts from '@/assets/images/screens/live-shifts.webp'
import siteQr from '@/assets/images/screens/site-qr.webp'
import { Tag } from '@/components/ui'

type Step = { n: string; Icon: LucideIcon; bg: string; title: string; text: string; points: string[]; image: string; alt: string }

const steps: Step[] = [
  {
    n: '01', Icon: Lock, bg: 'bg-money', title: 'Lock the wage',
    text: 'The employer creates the shift and the contract moves the full wage out of their balance into escrow. From that moment it is no longer theirs to hold back.',
    points: ['Rate and hours set up front', 'Rejected below the provincial minimum'],
    image: createShift, alt: 'ShiftProof create-shift form, with the provincial minimum wage shown next to the hourly rate',
  },
  {
    n: '02', Icon: Fingerprint, bg: 'bg-primary', title: 'Clock in, three ways at once',
    text: 'At the site the worker unlocks their wallet with a passkey on their own phone and scans a QR code that the site screen signs and rotates. The phone adds a location check.',
    points: ['Passkey: nobody else can clock your shift', 'Rotating QR: you have to be there'],
    image: siteQr, alt: 'The rotating, signed ShiftProof QR code shown full screen at a work site',
  },
  {
    n: '03', Icon: Wallet, bg: 'bg-primary-ink', title: 'Pay releases itself',
    text: 'When the verified shift ends, a short dispute window opens. If nobody disputes it, anyone can trigger the release and the wage goes straight to the worker’s wallet.',
    points: ['Rate × verified hours, capped at the shift', 'Recorded on-chain, never edited'],
    image: liveShifts, alt: 'ShiftProof live shifts table with flagged rows and a countdown to automatic payout',
  },
]

const HowItWorks = () => (
  <section id="how" className="relative z-10 pb-20 lg:pb-40">
    <div className="container">
      <div className="reveal mb-8 text-center md:mb-12.5">
        <Tag className="mb-2.5">How it works</Tag>
        <h2 className="text-3xl font-medium tracking-tight md:text-4xl lg:text-5xl">
          Lock, clock in,
          <br /> get paid
        </h2>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3 lg:gap-7.5">
        {steps.map(({ n, Icon, bg, title, text, points, image, alt }) => (
          <article key={n} className="reveal lift flex flex-col overflow-hidden rounded-3xl bg-white shadow-lg shadow-default-900/5">
            <div className="flex grow flex-col p-5 lg:p-7.5">
              <div className="mb-6 flex items-center justify-between lg:mb-10">
                <span className={`flex size-11 items-center justify-center rounded-full text-white md:size-12.5 ${bg}`}>
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <span className="text-default-300 text-3xl font-semibold tracking-tight md:text-4xl">{n}</span>
              </div>
              <h3 className="text-default-900 mb-2.5 text-xl font-semibold md:text-2xl">{title}</h3>
              <p className="text-default-600 mb-5 text-base leading-normal md:text-lg">{text}</p>
              <ul className="mt-auto space-y-2">
                {points.map((p) => (
                  <li key={p} className="text-default-800 flex items-start gap-2 text-sm font-medium md:text-base">
                    <i className="bg-primary mt-2 block size-1.5 shrink-0 rounded-full" />
                    {p}
                  </li>
                ))}
              </ul>
            </div>
            <div className="bg-default-100 px-5 pt-5 lg:px-7.5">
              <img src={image} alt={alt} loading="lazy" className="border-default-200 block aspect-[16/10] w-full rounded-t-xl border border-b-0 object-cover object-top-left shadow-md" />
            </div>
          </article>
        ))}
      </div>
    </div>
  </section>
)

export default HowItWorks
