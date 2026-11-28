/* Screenshots used here (src/assets/images/screens/):
   m-offline.webp  phone: "Saved offline, will sync" */
import { CloudOff, QrCode, RefreshCw, ShieldCheck, type LucideIcon } from 'lucide-react'
import feature3 from '@/assets/images/brand/feature-3.webp'
import offline from '@/assets/images/screens/m-offline.webp'
import { Phone, Tag } from '@/components/ui'

const steps: { Icon: LucideIcon; title: string; text: string }[] = [
  { Icon: QrCode, title: 'Scan with no signal', text: 'The site QR still scans. The signed proof is saved on the worker’s phone.' },
  { Icon: RefreshCw, title: 'Sync when it’s back', text: 'Next time the phone is online, the proof is submitted by itself.' },
  { Icon: ShieldCheck, title: 'The site’s time counts', text: 'The contract records the time the site signed, not the time it arrived, and accepts proofs up to 12 hours old.' },
]

const Offline = () => (
  <section id="offline" className="pb-25 lg:pb-50">
    <div className="container">
      <div className="grid grid-cols-1 items-center gap-7.5 md:grid-cols-2 lg:gap-15">
        <div className="reveal relative order-2 mx-auto flex h-110 w-full items-end justify-center overflow-hidden rounded-2xl bg-cover bg-center shadow-2xl shadow-default-900/20 md:order-1 lg:h-142" style={{ backgroundImage: `url(${feature3})` }}>
          <div className="absolute inset-0 bg-gradient-to-b from-default-950/10 to-default-950/50" />
          <div className="absolute top-6 left-6 z-20 flex items-center gap-2 rounded-full bg-white px-3.5 py-2 text-sm font-medium text-default-800 shadow-lg">
            <CloudOff className="text-primary size-4" aria-hidden="true" />
            No bars on the village road
          </div>
          <Phone src={offline} alt="ShiftProof on a phone with no signal: the clock-out is saved offline and will sync later" className="relative z-10 -mb-40 w-64 md:-mb-36 lg:w-76" />
        </div>

        <div className="reveal order-1 md:order-2">
          <Tag className="mb-2.5">Offline mode</Tag>
          <h2 className="text-default-900 mb-2.5 text-3xl leading-tight font-medium tracking-tight md:text-4xl lg:text-5xl">Bad signal never costs a day’s pay</h2>
          <p className="text-default-500 mb-7.5 max-w-lg text-base leading-normal md:text-lg md:leading-relaxed">Brick kilns, building sites and village roads are where signal drops, and they are exactly where wages go missing. So ShiftProof treats offline as normal.</p>

          <ol className="reveal-stagger space-y-3.5">
            {steps.map(({ Icon, title, text }) => (
              <li key={title} className="flex items-start gap-3.5 rounded-2xl bg-white p-4 md:p-5">
                <span className="bg-primary-wash text-primary flex size-10 shrink-0 items-center justify-center rounded-full">
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <div>
                  <h3 className="text-default-900 text-base font-medium md:text-lg">{title}</h3>
                  <p className="text-default-600 mt-1 text-sm leading-normal md:text-base">{text}</p>
                </div>
              </li>
            ))}
          </ol>

          <p className="border-primary-line text-default-600 mt-6 border-s-2 ps-4 text-sm leading-normal md:text-base">The same thinking applies to GPS. India’s NMMS attendance app cost workers pay by blocking them when it couldn’t place them. In ShiftProof a failed location check only flags the shift.</p>
        </div>
      </div>
    </div>
  </section>
)

export default Offline
