import { Gamepad2, Plus } from 'lucide-react'
import { useState } from 'react'
import { RollButton, Tag } from '@/components/ui'
import { PLAY_URL } from '@/lib/site'

const faqs = [
  { q: 'Is this real money?', a: 'Not yet. ShiftProof runs on Avalanche Fuji, a test network, and pays in tPKR, a test rupee token where 1 tPKR counts as Rs 1. Nothing you do on it costs or earns real money, and the contracts have not been audited.' },
  { q: 'Does a worker need to buy crypto or keep a seed phrase?', a: 'No. Each worker’s wallet is a passkey smart wallet, unlocked with the same fingerprint or face check they use for their phone. Gas is sponsored, so they never need a coin to pay fees.' },
  { q: 'What stops the employer from just not paying?', a: 'The wage is locked in escrow when the shift is created, before anyone starts work. After a verified shift and the dispute window, anyone can trigger the release. There is no step where the employer has to agree to pay.' },
  { q: 'What if the location check fails?', a: 'The shift is flagged, and the pay still goes out. GPS drifts and can be faked, so it isn’t trusted to take a day’s pay away. The passkey and the signed site QR are what prove the shift.' },
  { q: 'What happens when there’s no signal?', a: 'The scan is saved on the phone and submitted when the phone is back online. The contract records the time the site signed, and accepts proofs up to 12 hours old.' },
  { q: 'Who settles a dispute?', a: 'A shift can be disputed during the window: 2 minutes in the demo, 24 hours in production. A single arbiter address rules on it for now. Moving that to a multi-sig or a DAO is the next step.' },
  { q: 'Can people see my name or CNIC on the blockchain?', a: 'No. Names, CNIC numbers, phone numbers and exact locations never go on-chain. The chain holds wallet addresses and hashes, which is enough to prove a shift without saying who worked it.' },
]

const Faq = () => {
  const [open, setOpen] = useState<number | null>(0)
  return (
    <section id="faq" className="py-6 md:pb-10 lg:py-25">
      <div className="container">
        <div className="grid grid-cols-1 items-start gap-7.5 lg:grid-cols-12 lg:gap-25">
          <div className="reveal space-y-8 lg:col-span-5 lg:space-y-20">
            <div className="space-y-4">
              <Tag className="mb-2.5">Common questions</Tag>
              <h2 className="text-default-950 text-3xl leading-tight font-medium tracking-tight md:text-4xl lg:text-5xl">Frequently asked questions</h2>
            </div>
            <div className="hidden space-y-6 rounded-2xl bg-white p-5 shadow-xl shadow-default-900/5 md:p-7.5 lg:block">
              <div className="bg-primary flex size-12.5 items-center justify-center rounded-full text-white shadow-lg">
                <Gamepad2 className="size-6" aria-hidden="true" />
              </div>
              <div className="space-y-5">
                <h3 className="text-default-950 text-xl font-medium md:text-2xl">Rather see it than read it?</h3>
                <RollButton href={PLAY_URL}>Play Payday Panic</RollButton>
              </div>
            </div>
          </div>

          <div className="reveal-stagger space-y-2.5 lg:col-span-7 lg:space-y-4">
            {faqs.map((item, i) => {
              const isOpen = open === i
              return (
                <div key={item.q} className={`border-default-100 rounded-2xl border bg-white shadow-sm transition-all duration-300 ${isOpen ? 'shadow-md' : ''}`}>
                  <button type="button" onClick={() => setOpen(isOpen ? null : i)} aria-expanded={isOpen} aria-controls={`faq-${i}`} className="hover:text-default-500 text-default-900 flex w-full items-center justify-between gap-3 p-3.5 text-start transition lg:p-5">
                    <span className="font-heading text-base font-medium md:text-xl">{item.q}</span>
                    <span className={`bg-default-200 flex size-7 shrink-0 items-center justify-center rounded-full transition-transform duration-300 md:size-8.5 ${isOpen ? 'rotate-45' : ''}`}>
                      <Plus className="text-default-800 size-3.5 md:size-5" aria-hidden="true" />
                    </span>
                  </button>
                  <div id={`faq-${i}`} className={`grid transition-[grid-template-rows] duration-300 ${isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
                    <div className="overflow-hidden" {...(isOpen ? {} : { inert: true })}>
                      <p className="text-default-500 px-3.5 pb-3.5 text-base leading-normal md:text-lg md:leading-relaxed lg:px-5 lg:pb-5">{item.a}</p>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </section>
  )
}

export default Faq
