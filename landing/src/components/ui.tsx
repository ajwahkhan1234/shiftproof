import type { ReactNode } from 'react'
import logo from '@/assets/images/brand/logo.png'

export const Logo = ({ className = '' }: { className?: string }) => (
  <img src={logo} alt="ShiftProof" width={683} height={128} className={`h-7 w-auto md:h-8 ${className}`} />
)

export const Tag = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <span className={`border-default-200 text-default-800 inline-block rounded-full border bg-white px-5 py-1.5 text-sm font-medium ${className}`}>{children}</span>
)

type RollProps = {
  href: string
  children: ReactNode
  variant?: 'primary' | 'soft' | 'white' | 'glass'
  className?: string
  onClick?: (e: React.MouseEvent) => void
  external?: boolean
}

const variants = {
  primary: 'bg-primary text-white shadow-xl shadow-primary/20 hover:bg-primary-hover',
  soft: 'bg-default-200 text-default-900',
  white: 'bg-white text-default-900',
  glass: 'border border-white/20 bg-white/5 text-white backdrop-blur-md hover:bg-white/10',
}

/** The template's button: the label rolls upward on hover. */
export const RollButton = ({ href, children, variant = 'primary', className = '', onClick, external }: RollProps) => (
  <a
    href={href}
    onClick={onClick}
    {...(external ? { target: '_blank', rel: 'noopener' } : {})}
    className={`group relative inline-flex h-12 items-center justify-center overflow-hidden rounded-full px-6 text-sm font-medium whitespace-nowrap transition-all duration-300 hover:scale-[.97] md:h-14 md:px-8.5 md:text-base ${variants[variant]} ${className}`}
  >
    <span className="relative block overflow-hidden">
      <span className="flex items-center gap-2.5 transition-transform duration-300 group-hover:-translate-y-full">{children}</span>
      <span aria-hidden="true" className="absolute top-full left-0 flex items-center gap-2.5 transition-transform duration-300 group-hover:-translate-y-full">
        {children}
      </span>
    </span>
  </a>
)

export const Phone = ({ src, alt, className = '', eager = false, statusBar = 'bg-[#f7f8fb]' }: { src: string; alt: string; className?: string; eager?: boolean; statusBar?: string }) => (
  <div className={`relative rounded-[2.6rem] bg-default-950 p-2.5 shadow-2xl shadow-default-950/30 ring-1 ring-white/15 ${className}`}>
    <div className="relative overflow-hidden rounded-[2.05rem] bg-white">
      <div className={`h-9 ${statusBar}`} />
      <img src={src} alt={alt} loading={eager ? 'eager' : 'lazy'} className="block w-full" width={780} height={1688} />
    </div>
    <div className="absolute top-4.5 left-1/2 hidden h-5 w-18 -translate-x-1/2 rounded-full bg-default-950 sm:block" />
  </div>
)

export const Browser = ({ src, alt, className = '', url = 'shiftproof-landing.vercel.app/app' }: { src: string; alt: string; className?: string; url?: string }) => (
  <div className={`border-default-200 overflow-hidden rounded-2xl border bg-white shadow-2xl shadow-default-900/15 ${className}`}>
    <div className="border-default-200 bg-default-50 flex items-center gap-1.5 border-b px-4 py-2.5">
      <i className="bg-default-300 block size-2.5 rounded-full" />
      <i className="bg-default-300 block size-2.5 rounded-full" />
      <i className="bg-default-300 block size-2.5 rounded-full" />
      <span className="border-default-200 text-default-500 ms-3 hidden rounded-full border bg-white px-3 py-0.5 text-xs sm:block">{url}</span>
    </div>
    <img src={src} alt={alt} loading="lazy" className="block w-full" />
  </div>
)

export const Avatar = ({ initials, className = '' }: { initials: string; className?: string }) => (
  <span className={`bg-primary-wash text-primary inline-flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${className}`}>{initials}</span>
)

export const StatusPill = ({ tone, children, className = '' }: { tone: 'ok' | 'warn' | 'brand' | 'bad'; children: ReactNode; className?: string }) => {
  const tones = {
    ok: 'text-ok bg-ok-wash border-ok-line',
    warn: 'text-warn bg-warn-wash border-warn-line',
    brand: 'text-primary bg-primary-wash border-primary-line',
    bad: 'text-bad bg-[#fdeaea] border-[#f3c4c6]',
  }
  const dots = { ok: 'bg-ok', warn: 'bg-warn', brand: 'bg-primary', bad: 'bg-bad' }
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${tones[tone]} ${className}`}>
      <i className={`block size-1.5 rounded-full ${dots[tone]}`} />
      {children}
    </span>
  )
}
