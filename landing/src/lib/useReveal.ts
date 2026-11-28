import { useEffect } from 'react'

/**
 * Adds .is-in to each .reveal / .reveal-stagger the first time it reaches the
 * viewport. The interval is a safety net for devices too slow to deliver
 * observer callbacks: anything at or above the fold is shown regardless, while
 * sections further down still wait so their animation plays when reached.
 */
export function useReveal() {
  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll('.reveal, .reveal-stagger'))
    const show = (n: Element) => n.classList.add('is-in')

    if (!('IntersectionObserver' in window)) {
      nodes.forEach(show)
      return
    }

    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            show(e.target)
            io.unobserve(e.target)
          }
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.01 },
    )
    nodes.forEach((n) => io.observe(n))

    const safety = window.setInterval(() => {
      const pending = nodes.filter((n) => !n.classList.contains('is-in'))
      if (!pending.length) return window.clearInterval(safety)
      for (const n of pending) if (n.getBoundingClientRect().top < window.innerHeight) show(n)
    }, 700)

    return () => {
      io.disconnect()
      window.clearInterval(safety)
    }
  }, [])
}
