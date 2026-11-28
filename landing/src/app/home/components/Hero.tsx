/* Screenshots used here (src/assets/images/screens/):
   m-clock.webp  phone, 390 wide: worker "Today's shift" with the big Clock in button */
import { Gamepad2, Lock, ShieldCheck } from 'lucide-react'
import heroImage from '@/assets/images/brand/hero.webp'
import clock from '@/assets/images/screens/m-clock.webp'
import vector01 from '@/assets/images/brand/vector.webp'
import { Phone, RollButton } from '@/components/ui'
import { APP_URL, PLAY_URL } from '@/lib/site'

const Hero = () => (
  <section id="top" className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-default-950 pt-30 md:pt-40 lg:pt-44">
    <img src={heroImage} alt="" fetchPriority="high" className="absolute inset-0 h-full w-full object-cover object-center" />
    <div className="absolute inset-0 bg-gradient-to-b from-default-950/45 via-default-950/20 to-transparent" />

    <div className="relative z-10 container mx-auto px-4">
      <div className="flex flex-col items-center text-center">
        <div className="hero-in mb-4.5 inline-flex max-w-full items-center gap-2 rounded-full border border-white/15 bg-white/10 p-1.5 pe-3 backdrop-blur-md">
          <span className="shrink-0 rounded-full bg-default-950 px-2.5 py-px text-sm font-medium text-white">ShiftProof</span>
          <span className="truncate text-sm text-white">A wage system that stops wage theft</span>
        </div>

        <h1 className="hero-in mb-5 [--d:80ms] text-[2.6rem] leading-[1.08] font-medium tracking-tight text-white md:text-6xl lg:mb-7 lg:text-[84px]">
          The wage is locked
          <br className="hidden sm:block" /> before the shift starts
        </h1>

        <p className="hero-in mb-6 max-w-2xl [--d:160ms] text-lg leading-normal text-white/90 md:text-xl lg:mb-9">The employer puts the pay in a smart-contract escrow first. Workers clock in with a passkey on their own phone, and when the verified shift ends the money releases itself. Nobody can edit the hours afterward.</p>

        <div className="hero-in flex flex-wrap items-center justify-center gap-2.5 [--d:240ms] md:gap-5">
          <RollButton href={APP_URL} variant="white">
            Open the app
          </RollButton>
          <RollButton href={PLAY_URL} variant="glass">
            <Gamepad2 className="size-4" aria-hidden="true" />
            Play Payday Panic
          </RollButton>
        </div>

        <div className="relative mt-10 flex w-full max-w-5xl items-start justify-center md:mt-16 lg:mt-18">
          <div className="hero-float absolute top-8 left-0 hidden w-48 [--d:700ms] rounded-2xl border border-white/15 bg-default-950/55 p-4 text-center backdrop-blur-xl md:block lg:left-24 lg:w-52">
            <span className="bg-primary mx-auto mb-2.5 flex size-11 items-center justify-center rounded-full text-white">
              <Lock className="size-5" aria-hidden="true" />
            </span>
            <p className="text-base leading-snug font-medium text-white">Rs 1,600 locked</p>
            <p className="mt-0.5 text-sm text-white/65">in escrow before 08:00</p>
          </div>

          <Phone src={clock} alt="ShiftProof on a worker’s phone: today’s shift with a large Clock in button" eager className="hero-phone w-72 lg:w-80" />

          <div className="hero-float absolute top-8 right-0 hidden w-56 [--d:850ms] rounded-2xl border border-white/15 bg-default-950/55 p-4 backdrop-blur-xl md:block lg:right-14 lg:w-60">
            <p className="mb-3 flex items-center justify-center gap-2 text-base font-medium text-white">
              <ShieldCheck className="size-4" aria-hidden="true" />
              Clock-in checked
            </p>
            <div className="grid grid-cols-3 gap-1 text-center">
              {[
                ['Passkey', 'own phone'],
                ['QR', 'at the site'],
                ['GPS', 'flag only'],
              ].map(([n, l]) => (
                <div key={l}>
                  <div className="text-base font-semibold text-white">{n}</div>
                  <div className="text-xs leading-tight text-white/65">{l}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>

    <div className="bg-body-bg absolute bottom-0 z-20 h-18 w-full md:h-40" />
    <img src={vector01} alt="" className="pointer-events-none absolute top-auto -bottom-7.5 z-20 h-70 w-full md:h-100 lg:h-110" />
  </section>
)

export default Hero
