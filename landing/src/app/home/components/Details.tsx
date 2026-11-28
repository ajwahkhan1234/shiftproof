import { Code2, FlaskConical, Gavel, History, Landmark, MapPinOff, type LucideIcon } from 'lucide-react'
import { Tag } from '@/components/ui'
import { GITHUB_URL } from '@/lib/site'

type Detail = { text: string; Icon: LucideIcon; title: string; sub: string; href?: string }

const columns: Detail[][] = [
  [
    { text: 'Everything runs on Avalanche Fuji, a testnet, with tPKR, a test token. The contracts have not been audited.', Icon: FlaskConical, title: 'Testnet only', sub: 'Limit' },
    { text: 'Paying real wages in stablecoins in Pakistan needs a legal check before anyone does it for real.', Icon: Landmark, title: 'Legal check first', sub: 'Limit' },
  ],
  [
    { text: 'Disputes are settled by one admin address for now. A multi-sig or a DAO is the next step.', Icon: Gavel, title: 'One arbiter', sub: 'Limit' },
    { text: 'GPS can be faked, so the location check only flags a shift. The passkey and the signed site QR do the proving.', Icon: MapPinOff, title: 'GPS is a hint', sub: 'Limit' },
  ],
  [
    { text: 'PayPoint, the time-clock and payroll app underneath, existed before the hackathon and runs real payroll for a small team. The blockchain layer, ShiftProof and Payday Panic are the hackathon work.', Icon: History, title: 'What was built when', sub: 'Disclosure' },
    { text: 'Source for the contracts and the app, including the tests.', Icon: Code2, title: 'Read the code', sub: 'On GitHub', href: GITHUB_URL },
  ],
]

const Details = () => (
  <section id="limits" className="relative overflow-hidden pt-10 pb-20 lg:pt-20 lg:pb-40">
    <div className="container">
      <div className="reveal mb-8 text-center md:mb-12.5">
        <Tag className="mb-2.5">Honest limits</Tag>
        <h2 className="text-3xl font-medium tracking-tight md:text-4xl lg:text-5xl">
          What it doesn’t do
          <br /> yet, said plainly
        </h2>
      </div>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 md:gap-5 lg:grid-cols-3 lg:gap-7.5">
        {columns.map((col, c) => (
          <div key={c} style={{ '--base': `${c * 110}ms` } as React.CSSProperties} className="reveal-stagger space-y-3.5 md:space-y-5 lg:space-y-7.5">
            {col.map(({ text, Icon, title, sub, href }) => {
              const body = (
                <>
                  <p className="text-default-800 mb-5 text-base leading-snug font-medium md:mb-7.5 md:text-lg">{text}</p>
                  <div className="flex items-center gap-2.5">
                    <span className="bg-primary flex size-10 shrink-0 items-center justify-center rounded-full text-white md:size-12">
                      <Icon className="size-5" aria-hidden="true" />
                    </span>
                    <div>
                      <h3 className="text-default-900 text-base leading-none font-medium md:text-lg">{title}</h3>
                      <p className="text-default-500 mt-1 text-xs md:text-sm">{sub}</p>
                    </div>
                  </div>
                </>
              )
              const cls = 'lift bg-default-200 flex flex-col justify-between rounded-2xl p-5 md:p-7.5'
              return href ? (
                <a key={title} href={href} target="_blank" rel="noopener" className={`${cls} hover:bg-primary-wash block`}>{body}</a>
              ) : (
                <div key={title} className={cls}>{body}</div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  </section>
)

export default Details
