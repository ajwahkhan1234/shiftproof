/* Screenshots used here (src/assets/images/screens/):
   m-paid.webp  phone: pay history with "Recorded on-chain" and explorer links */
import { Calculator, FileLock2, Scale, TimerReset } from 'lucide-react'
import sky from '@/assets/images/brand/sky.webp'
import paid from '@/assets/images/screens/m-paid.webp'
import { Phone, RollButton, Tag } from '@/components/ui'
import { EXPLORER_URL } from '@/lib/site'

const lines = [
  { title: 'Shift at Rs 120/h', value: 'Reverted', chip: 'Below the minimum', dark: true },
  { title: 'Edit clock-out', value: 'Rejected', chip: 'Records are final', dark: false },
  { title: 'Release after window', value: 'Rs 1,600', chip: 'Anyone can trigger', dark: false },
]

const cards = [
  { Icon: Scale, bg: 'bg-money', title: 'Minimum-wage lock', text: 'createShift reverts below the province’s minimum: Rs 40,000 a month in Punjab, Sindh and KP, Rs 37,000 federal.' },
  { Icon: Calculator, bg: 'bg-primary', title: 'Pay by the proof', text: 'Rate × verified hours, capped at the scheduled shift. No rounding down, no “adjustments”.' },
  { Icon: FileLock2, bg: 'bg-primary-ink', title: 'Hours can’t be edited', text: 'Once a clock-in or clock-out is recorded, nobody can change it. Not the employer, not us.' },
  { Icon: TimerReset, bg: 'bg-money', title: 'Release is automatic', text: 'After the dispute window, the wage goes out. No approval queue for it to wait in.' },
]

const PayRules = () => (
  <section className="pb-25 lg:pb-50" id="rules">
    <div className="container">
      <div className="mb-14 grid grid-cols-1 items-center gap-7.5 md:mb-20 md:grid-cols-2">
        <div className="reveal">
          <Tag className="mb-2.5">The rules</Tag>
          <h2 className="text-default-900 mb-2.5 text-3xl leading-tight font-medium tracking-tight md:text-4xl lg:text-5xl">
            Rules the contract
            <br className="hidden md:block" /> enforces itself
          </h2>
          <p className="text-default-500 mb-6 max-w-lg text-base leading-normal md:text-lg md:leading-relaxed">A promise in a policy document depends on who is reading it. These rules are code on Avalanche Fuji: a transaction that breaks one simply fails, and anyone can check the result on the explorer.</p>
          <RollButton href={EXPLORER_URL} external>Open the explorer</RollButton>
        </div>

        <div className="reveal relative mx-auto flex h-110 w-full items-center justify-center overflow-hidden rounded-2xl bg-cover bg-center shadow-2xl shadow-default-900/20 lg:h-142 lg:max-w-4xl" style={{ backgroundImage: `url(${sky})` }}>
          <div className="absolute top-14 -right-20 w-72 -rotate-[14deg] md:top-16 md:-right-14 md:w-80">
            <Phone src={paid} alt="ShiftProof pay history on a phone, each payment marked Recorded on-chain with an explorer link" className="float-slow" />
          </div>
          <div className="absolute top-8 left-4 z-30 flex w-56 flex-col gap-3 md:top-14 md:left-8 md:w-64">
            {lines.map((l, i) => (
              <div key={l.title} style={{ '--d': `${i * -1900}ms` } as React.CSSProperties} className={`float-card rounded-2xl p-3.5 shadow-xl backdrop-blur-md md:p-4 ${i === 1 ? 'ms-3' : ''} ${l.dark ? 'bg-default-950/90 text-white' : 'bg-white/85 text-default-900'}`}>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm font-medium md:text-base">{l.title}</p>
                  <p className="text-base font-semibold">{l.value}</p>
                </div>
                <span className={`mt-2 inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${l.dark ? 'bg-primary text-white' : 'bg-default-900/10 text-default-800'}`}>{l.chip}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="reveal-stagger grid grid-cols-2 gap-2.5 md:gap-5 lg:grid-cols-4 lg:gap-7.5">
        {cards.map(({ Icon, bg, title, text }) => (
          <div key={title} className="lift flex flex-col justify-between gap-y-6.5 rounded-2xl bg-white p-3.5 md:gap-y-10 md:p-5 lg:gap-y-14 lg:p-7.5">
            <div className={`flex size-11 items-center justify-center rounded-full text-white md:size-12.5 ${bg}`}>
              <Icon className="size-5" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-default-900 mb-2 text-lg font-medium md:text-xl lg:text-[22px]">{title}</h3>
              <p className="text-default-700 text-sm leading-normal md:text-base">{text}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  </section>
)

export default PayRules
