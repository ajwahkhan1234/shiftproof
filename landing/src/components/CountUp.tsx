import { useEffect, useRef, useState } from 'react'

type Props = { to: number; from?: number; decimals?: number; prefix?: string; duration?: number }

/**
 * Counts to a figure when it scrolls into view. The state starts on the real
 * value, and a hidden copy reserves the width, so the number is always correct
 * if the animation never runs and the layout never shifts when it does.
 */
const CountUp = ({ to, from = 0, decimals = 0, prefix = '', duration = 1500 }: Props) => {
  const ref = useRef<HTMLSpanElement>(null)
  const [value, setValue] = useState(to)
  const format = (n: number) => prefix + n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })

  useEffect(() => {
    const el = ref.current
    if (!el || !('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let frame = 0
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        io.disconnect()
        const start = performance.now()
        const tick = (now: number) => {
          const t = Math.min(1, (now - start) / duration)
          const eased = 1 - Math.pow(1 - t, 4)
          setValue(t === 1 ? to : from + (to - from) * eased)
          if (t < 1) frame = requestAnimationFrame(tick)
        }
        frame = requestAnimationFrame(tick)
      },
      { threshold: 0.5 },
    )
    io.observe(el)
    return () => {
      io.disconnect()
      cancelAnimationFrame(frame)
      setValue(to)
    }
  }, [to, from, duration])

  return (
    <span ref={ref} className="relative inline-block whitespace-nowrap tabular-nums">
      <span className="sr-only">{format(to)}</span>
      <span aria-hidden="true" className="invisible">{format(to)}</span>
      <span aria-hidden="true" className="absolute inset-0 text-center">{format(value)}</span>
    </span>
  )
}

export default CountUp
