import { Check, EyeOff, Link2, X } from 'lucide-react'
import { Tag } from '@/components/ui'

const onChain = ['Wallet addresses', 'Hashes of shift and site details', 'Wage amounts in tPKR', 'Signed clock-in and clock-out times', 'Disputes and how they were settled']
const offChain = ['Names', 'CNIC numbers', 'Phone numbers', 'Exact locations']

const Privacy = () => (
  <section id="privacy" className="pb-25 lg:pb-50">
    <div className="container">
      <div className="reveal mb-8 text-center md:mb-12.5">
        <Tag className="mb-2.5">Privacy</Tag>
        <h2 className="text-3xl font-medium tracking-tight md:text-4xl lg:text-5xl">
          Public proof,
          <br /> private people
        </h2>
        <p className="text-default-600 mx-auto mt-2.5 max-w-2xl text-base md:text-lg">A blockchain is public forever, so personal data never goes on it. The chain holds enough to prove a shift and a payment; who the worker is stays off it.</p>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:gap-7.5">
        <div className="reveal rounded-3xl bg-default-950 p-5 text-white md:p-7.5 lg:p-10">
          <div className="mb-6 flex items-center gap-3">
            <span className="bg-primary flex size-11 items-center justify-center rounded-full md:size-12.5">
              <Link2 className="size-5" aria-hidden="true" />
            </span>
            <h3 className="text-xl font-semibold text-white md:text-2xl">On-chain</h3>
          </div>
          <ul className="divide-y divide-white/10">
            {onChain.map((t) => (
              <li key={t} className="flex items-center gap-3 py-3 text-base text-white/85 md:text-lg">
                <Check className="size-4 shrink-0 text-[#6ddb9e]" aria-hidden="true" />
                {t}
              </li>
            ))}
          </ul>
        </div>

        <div className="reveal rounded-3xl bg-white p-5 md:p-7.5 lg:p-10">
          <div className="mb-6 flex items-center gap-3">
            <span className="bg-default-200 text-default-900 flex size-11 items-center justify-center rounded-full md:size-12.5">
              <EyeOff className="size-5" aria-hidden="true" />
            </span>
            <h3 className="text-default-900 text-xl font-semibold md:text-2xl">Never on-chain</h3>
          </div>
          <ul className="divide-default-200 divide-y">
            {offChain.map((t) => (
              <li key={t} className="text-default-700 flex items-center gap-3 py-3 text-base md:text-lg">
                <X className="text-bad size-4 shrink-0" aria-hidden="true" />
                {t}
              </li>
            ))}
          </ul>
          <p className="text-default-500 mt-6 text-sm md:text-base">Only a hash or a wallet address stands in for them.</p>
        </div>
      </div>
    </div>
  </section>
)

export default Privacy
