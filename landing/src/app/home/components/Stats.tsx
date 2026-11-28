import cloud01 from '@/assets/images/locations/cloud-01.webp'
import cloud06 from '@/assets/images/locations/cloud-06.webp'
import CountUp from '@/components/CountUp'
import { Tag } from '@/components/ui'

const stats = [
  { n: 3, start: 0, label: 'checks on every clock-in' },
  { n: 12, start: 0, label: 'hours an offline proof stays valid' },
  { n: 0, start: 24, label: 'edits to the hours, by anyone' },
]

const places = [
  { city: 'Punjab', state: 'Rs 40,000', dot: 'bg-ok', pos: 'top-16 left-6' },
  { city: 'Sindh', state: 'Rs 40,000', dot: 'bg-ok', pos: 'top-44 left-0' },
  { city: 'KP', state: 'Rs 40,000', dot: 'bg-ok', pos: 'top-10 right-14' },
  { city: 'Federal', state: 'Rs 37,000', dot: 'bg-primary', pos: 'top-38 right-0' },
]

const Stats = () => (
  <section className="relative overflow-hidden pb-20 md:pb-25 lg:pb-46">
    <div className="container">
      <div className="reveal mb-2 text-center">
        <Tag className="mb-3.5">Written into the contract</Tag>
        <h2 className="text-default-900 text-3xl font-medium tracking-tight md:text-4xl lg:text-5xl">
          A floor the boss
          <br /> can’t negotiate down
        </h2>
      </div>

      <div className="reveal relative z-20 mb-7.5 flex flex-col items-center justify-center">
        <div className="relative text-center lg:inline-flex lg:items-center">
          <p className="text-money mt-3 text-5xl leading-none font-semibold tracking-tight md:text-[100px] lg:text-[120px]"><CountUp to={40000} prefix="Rs " duration={1900} /></p>
          <div className="pop-in mt-3 inline-block rounded-2xl bg-white px-4 [--d:1.1s] py-2 shadow-xl lg:absolute lg:top-2 lg:-right-52 lg:mt-0 lg:rotate-6 lg:px-5 lg:whitespace-nowrap">
            <p className="text-default-800 text-xs font-bold md:text-sm">Monthly minimum, Punjab</p>
          </div>
        </div>
        <p className="text-default-600 mt-5 max-w-xl text-center text-base md:text-lg">A shift priced below the province’s minimum wage doesn’t get created at all. The contract reverts it.</p>
      </div>

      <div className="relative mx-auto flex flex-col items-center justify-start lg:h-138">
        <div className="h-72 w-full overflow-hidden md:h-115 lg:h-full">
          <div className="relative z-20 h-75 overflow-hidden mix-blend-multiply [mask-image:linear-gradient(#000_72%,transparent)] md:h-125 lg:h-200 lg:[mask-image:linear-gradient(#000_50%,transparent_68%)]">
            <video autoPlay loop muted playsInline preload="metadata" aria-hidden="true" className="absolute -inset-300 z-[-100] m-auto size-full object-cover [filter:brightness(1.1)_contrast(1.04)]">
              <source src="/assets/videos/hero-glob.mp4" type="video/mp4" />
            </video>
          </div>
          <img src={cloud06} alt="" loading="lazy" className="absolute -inset-s-20 inset-e-0 top-auto bottom-2 z-20 hidden h-62.5 w-full lg:block" />
          <img src={cloud01} alt="" loading="lazy" className="absolute -inset-s-7.5 inset-e-0 top-44 z-20 h-40 w-full md:top-72 md:h-60 lg:top-auto lg:-bottom-50 lg:h-112" />
          <img src={cloud01} alt="" loading="lazy" className="absolute inset-s-auto -inset-e-25 top-48 z-20 h-40 w-full md:top-76 md:h-60 lg:top-auto lg:-inset-e-62.5 lg:-bottom-25 lg:h-112" />
        </div>

        {places.map((p, i) => (
          <span key={p.city} style={{ transitionDelay: `${i * 120}ms` }} className={`reveal absolute z-30 hidden items-center gap-2 rounded-full bg-white px-3.5 py-2 text-sm font-medium text-default-800 shadow-lg shadow-default-900/10 lg:inline-flex ${p.pos}`}>
            <i style={{ '--d': `${i * 500}ms` } as React.CSSProperties} className={`live-dot block size-2 rounded-full ${p.dot}`} />
            {p.city}
            <span className="text-default-500 font-normal">{p.state}</span>
          </span>
        ))}

        <div className="relative z-40 mx-auto mt-2 grid grid-cols-3 items-start gap-3 text-center md:w-3xl md:gap-6 lg:mt-0 lg:gap-17.5">
          {stats.map((s) => (
            <div key={s.label} className="flex flex-col items-center">
              <p className="text-default-900 text-3xl font-medium md:text-5xl lg:text-7xl"><CountUp to={s.n} from={s.start} duration={1200} /></p>
              <p className="text-default-800 mt-2 text-sm leading-tight font-semibold md:text-lg">{s.label}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  </section>
)

export default Stats
