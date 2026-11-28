import { Logo, RollButton } from '@/components/ui'
import { APP_URL, EXPLORER_URL, GITHUB_URL, PARTY_URL, PLAY_URL } from '@/lib/site'

const product = [
  { label: 'How it works', link: '#how' },
  { label: 'The rules', link: '#rules' },
  { label: 'Offline mode', link: '#offline' },
  { label: 'What goes on-chain', link: '#privacy' },
  { label: 'Limits', link: '#limits' },
]
const more = [
  { label: 'Play Payday Panic', link: PLAY_URL },
  { label: 'Party mode', link: PARTY_URL },
  { label: 'Source on GitHub', link: GITHUB_URL },
  { label: 'Snowtrace (Fuji) explorer', link: EXPLORER_URL },
]

const linkClass = 'text-default-600 hover:text-default-900 text-base underline-offset-4 transition-colors hover:underline md:text-lg'

const Footer = () => (
  <footer className="bg-body-bg relative z-10 pt-16 pb-6 lg:pt-20 lg:pb-7.5">
    <div className="container">
      <div className="grid grid-cols-2 gap-7.5 md:grid-cols-4 md:gap-12.5 lg:gap-32">
        <div className="col-span-2">
          <a href="#top" className="mb-8 inline-block" aria-label="ShiftProof home">
            <Logo />
          </a>
          <h2 className="mb-2.5 text-xl font-medium md:text-2xl">The wage is locked before the work starts.</h2>
          <p className="text-default-500 mb-5 max-w-md text-base md:text-lg">A decentralized wage system that stops wage theft.</p>
          <RollButton href={APP_URL}>Open the app</RollButton>
        </div>
        <div className="flex flex-col gap-2">
          <h3 className="text-default-900 mb-3 text-base font-medium lg:mb-5">Product</h3>
          {product.map((l) => (
            <a key={l.link} href={l.link} className={linkClass}>
              {l.label}
            </a>
          ))}
        </div>
        <div className="flex flex-col gap-2">
          <h3 className="text-default-900 mb-3 text-base font-medium lg:mb-5">Try it</h3>
          {more.map((l) => (
            <a key={l.link} href={l.link} target="_blank" rel="noopener" className={linkClass}>
              {l.label}
            </a>
          ))}
        </div>
      </div>

      <div className="border-default-200 mt-10 flex flex-col gap-2 border-t pt-5 md:flex-row md:items-center md:justify-between lg:mt-16 lg:pt-7.5">
        <p className="text-default-500 text-sm md:text-base">© {new Date().getFullYear()} ShiftProof</p>
        <p className="text-default-500 text-sm md:text-base">Avalanche Fuji testnet only. tPKR is a test token. Screens show a made-up crew.</p>
      </div>
    </div>
  </footer>
)

export default Footer
