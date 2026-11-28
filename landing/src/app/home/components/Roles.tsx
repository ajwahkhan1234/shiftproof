/* Screenshots used here (src/assets/images/screens/):
   create-shift.webp  desktop: create-shift form, provincial minimum next to the rate
   sites.webp         desktop: registered work sites and the paired supervisor device
   site-qr.webp       desktop/tablet: full-screen rotating signed site QR
   arbiter.webp       desktop: dispute resolution */
import { Building2, Gavel, HardHat, QrCode, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import arbiter from '@/assets/images/screens/arbiter.webp'
import createShift from '@/assets/images/screens/create-shift.webp'
import siteQr from '@/assets/images/screens/site-qr.webp'
import sites from '@/assets/images/screens/sites.webp'
import { Tag } from '@/components/ui'

type Role = { id: string; label: string; Icon: LucideIcon; image: string; alt: string; description: string; stat: string; statLabel: string }

const roles: Role[] = [
  { id: 'employer', label: 'Employers', Icon: Building2, image: createShift, alt: 'ShiftProof create-shift form for an employer, with the provincial minimum next to the rate', description: 'Top up the escrow, create shifts and watch them happen. The form shows the provincial minimum beside the rate, because the contract will refuse anything below it.', stat: 'Rs 40,000', statLabel: 'monthly minimum in Punjab, Sindh and KP' },
  { id: 'supervisor', label: 'Supervisors', Icon: HardHat, image: sites, alt: 'ShiftProof registered work sites with a paired supervisor device', description: 'Register each work site and pair a supervisor device to it. The site’s QR codes are signed, so a code made anywhere else simply won’t verify.', stat: 'Signed', statLabel: 'every code the site shows' },
  { id: 'site', label: 'Site screen', Icon: QrCode, image: siteQr, alt: 'ShiftProof site screen showing a large rotating signed QR code', description: 'A tablet or laptop at the gate shows a QR code that keeps changing. Workers scan it to clock in and out; the signed time inside it is what the contract records.', stat: '12h', statLabel: 'an offline proof stays valid' },
  { id: 'arbiter', label: 'Arbiter', Icon: Gavel, image: arbiter, alt: 'ShiftProof dispute resolution screen for the arbiter', description: 'Only sees shifts that were disputed inside the window. One ruling, and the contract settles that shift. Every other shift pays out on its own.', stat: '1', statLabel: 'arbiter address today, multi-sig next' },
]

const tags = ['#Punjab Rs 40,000', '#Sindh Rs 40,000', '#KP Rs 40,000', '#Federal Rs 37,000']

const Roles = () => {
  const [active, setActive] = useState(roles[0].id)
  return (
    <section className="relative" id="roles">
      <div className="pointer-events-none absolute inset-0 z-0 opacity-60" style={{ backgroundImage: 'radial-gradient(#d3d9e6 1.5px, transparent 1.5px)', backgroundSize: '24px 24px' }} />

      <div className="reveal relative z-10 container rounded-2xl bg-white p-5 text-center md:p-8.5 lg:mx-auto lg:p-25">
        <Tag className="mb-3.5">One contract, different doors</Tag>
        <h2 className="text-default-900 mb-8 text-3xl leading-[1.1] font-medium tracking-tight md:mb-12.5 md:text-4xl lg:text-5xl">
          Everyone gets the screen
          <br className="hidden md:block" /> their part needs
        </h2>

        <div className="mb-7.5 flex flex-wrap justify-center gap-2.5 md:gap-5" aria-label="Roles" role="tablist">
          {roles.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setActive(id)}
              id={`tab-${id}`}
              role="tab"
              aria-selected={active === id}
              aria-controls={`panel-${id}`}
              className={`inline-flex items-center gap-x-2 rounded-xl border px-3.5 py-2 text-sm font-medium transition-all md:gap-x-2.5 md:px-5 md:py-2.5 md:text-lg ${active === id ? 'border-primary bg-primary-wash text-primary-ink' : 'border-default-200 text-default-500 hover:bg-default-100'}`}
            >
              <Icon className="size-4 md:size-5" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>

        <div className="relative mx-auto mt-8 max-w-5xl">
          {roles.map((r) => (
            <div key={r.id} id={`panel-${r.id}`} role="tabpanel" aria-labelledby={`tab-${r.id}`} hidden={active !== r.id} className="tab-in">
              <div className="border-default-200 relative overflow-hidden rounded-2xl border shadow-2xl shadow-default-900/10">
                <img src={r.image} alt={r.alt} loading="lazy" className="block h-72 w-full bg-default-50 object-cover object-top-left md:h-120 lg:h-138" />
                <div className="relative border-t border-white/10 bg-default-900/90 p-4 text-left backdrop-blur-md md:absolute md:right-4 md:bottom-4 md:w-100 md:rounded-3xl md:border md:p-5 lg:right-8 lg:bottom-8 lg:p-7">
                  <p className="mb-5 text-sm font-medium text-white/85 md:mb-6 md:text-base">{r.description}</p>
                  <div className="flex items-center justify-between gap-4">
                    <p className="text-2xl leading-none font-bold whitespace-nowrap text-white md:text-4xl">{r.stat}</p>
                    <p className="text-end text-sm font-medium text-white/65">{r.statLabel}</p>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-6 md:mt-12.5">
          <p className="text-default-800 mb-2.5 text-sm font-medium">Monthly minimum wages the contract already knows</p>
          <div className="flex flex-wrap justify-center gap-2.5 md:gap-6.5">
            {tags.map((t) => (
              <span key={t} className="text-default-900 text-sm font-medium">{t}</span>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}

export default Roles
