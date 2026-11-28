import { ArrowUpRight, Menu, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Logo } from '@/components/ui'
import { APP_URL } from '@/lib/site'

const navItems = [
  { label: 'How it works', link: '#how' },
  { label: 'The rules', link: '#rules' },
  { label: 'Offline', link: '#offline' },
  { label: 'Payday Panic', link: '#game' },
  { label: 'FAQ', link: '#faq' },
]

const Navbar = () => {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState('')
  const bar = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onScroll = () => {
      bar.current?.classList.toggle('nav-sticky-on', window.scrollY >= 100)
      const line = window.scrollY + window.innerHeight / 3
      let current = ''
      for (const item of navItems) {
        const el = document.querySelector<HTMLElement>(item.link)
        if (el && line >= el.getBoundingClientRect().top + window.scrollY) current = item.link
      }
      setActive(current)
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  return (
    <header>
      <div ref={bar} className="fixed inset-x-0 top-0 z-120 w-full">
        <div className="container py-3.5 md:py-5 lg:py-7.5">
          <div className="flex w-full items-center justify-between rounded-2xl bg-white lg:justify-center lg:bg-transparent">
            <a href="#top" aria-label="ShiftProof home" className="flex shrink-0 rounded-[20px] bg-white px-3 py-2 md:py-3 lg:px-4 lg:shadow-lg">
              <Logo />
            </a>

            <div className="nav-gap hidden h-2.5 w-full lg:flex" />

            <nav aria-label="Main" className="hidden rounded-[20px] bg-white p-1.5 whitespace-nowrap lg:block lg:shadow-lg">
              <ul className="flex items-center">
                {navItems.map((item) => (
                  <li key={item.link}>
                    <a
                      href={item.link}
                      className={`flex items-center justify-center rounded-2xl px-5 py-3 text-sm font-medium transition-all xl:px-6 ${active === item.link ? 'bg-primary-wash text-primary-ink' : 'text-default-700 hover:bg-default-100 hover:text-default-900'}`}
                    >
                      {item.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>

            <div className="nav-gap hidden h-2.5 w-full lg:flex" />

            <div className="flex shrink-0 items-center gap-1.25 rounded-[20px] bg-white p-1.5 lg:shadow-lg">
              <a href={APP_URL} className="bg-primary hover:bg-primary-hover flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-sm font-medium whitespace-nowrap text-white transition-colors md:h-11 md:rounded-2xl md:px-5">
                Open the app
                <ArrowUpRight className="size-4" aria-hidden="true" />
              </a>
              <button
                type="button"
                aria-expanded={open}
                aria-controls="mobile-menu"
                aria-label={open ? 'Close menu' : 'Open menu'}
                onClick={() => setOpen((v) => !v)}
                className="bg-default-200 text-default-900 flex size-9 items-center justify-center rounded-xl md:size-11 md:rounded-2xl lg:hidden"
              >
                {open ? <X className="size-5" /> : <Menu className="size-5" />}
              </button>
            </div>
          </div>

          {open && (
            <div id="mobile-menu" className="mt-2 flex flex-col rounded-2xl bg-white p-3 shadow-xl lg:hidden">
              {navItems.map((item) => (
                <a key={item.link} href={item.link} onClick={() => setOpen(false)} className="text-default-700 hover:bg-default-100 rounded-xl px-3 py-2.5 text-base font-medium">
                  {item.label}
                </a>
              ))}
            </div>
          )}
        </div>
      </div>
    </header>
  )
}

export default Navbar
