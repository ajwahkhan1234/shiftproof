/* Screenshots used here (src/assets/images/screens/):
   escrow.webp        desktop: employer escrow card (balance / locked / unlocked) + live shifts table
   create-shift.webp  desktop: create-shift form with the provincial minimum next to the rate
   sites.webp         desktop: registered work sites + paired supervisor device
   live-shifts.webp   desktop: live shifts with flagged rows and countdown to automatic payout
   site-qr.webp       desktop/tablet: full-screen rotating signed QR
   arbiter.webp       desktop: dispute resolution
   roster.webp        desktop: the daily roster */
import { CalendarClock, ChevronLeft, ChevronRight, Gavel, LayoutGrid, Lock, MapPinned, PlusCircle, QrCode, type LucideIcon } from 'lucide-react'
import { Navigation } from 'swiper/modules'
import { Swiper, SwiperSlide } from 'swiper/react'
import arbiter from '@/assets/images/screens/arbiter.webp'
import createShift from '@/assets/images/screens/create-shift.webp'
import escrow from '@/assets/images/screens/escrow.webp'
import liveShifts from '@/assets/images/screens/live-shifts.webp'
import roster from '@/assets/images/screens/roster.webp'
import siteQr from '@/assets/images/screens/site-qr.webp'
import sites from '@/assets/images/screens/sites.webp'
import { Tag } from '@/components/ui'

const slides: { Icon: LucideIcon; title: string; note: string; image: string }[] = [
  { Icon: Lock, title: 'Escrow', note: 'Balance, locked and unlocked, and the shifts behind them', image: escrow },
  { Icon: PlusCircle, title: 'Create a shift', note: 'The provincial minimum sits next to the rate', image: createShift },
  { Icon: MapPinned, title: 'Work sites', note: 'Registered sites and their paired supervisor device', image: sites },
  { Icon: CalendarClock, title: 'Live shifts', note: 'Flags, and the countdown to automatic payout', image: liveShifts },
  { Icon: QrCode, title: 'Site QR', note: 'Signed and rotating, shown full screen at the gate', image: siteQr },
  { Icon: Gavel, title: 'Arbiter', note: 'Disputed shifts, settled once', image: arbiter },
  { Icon: LayoutGrid, title: 'Daily roster', note: 'Who is working, right now', image: roster },
]

const ClosedLook = () => (
  <section id="closer" className="relative overflow-hidden pb-30">
    <div className="container">
      <div className="reveal mx-auto mb-8 text-center md:mb-12.5">
        <Tag className="mb-2.5">A closer look</Tag>
        <h2 className="mb-2.5 text-3xl font-medium tracking-tight md:text-4xl lg:text-5xl">
          The real product,
          <br /> screen by screen
        </h2>
        <p className="text-default-600 text-base md:text-lg">Screens from the ShiftProof app on Avalanche Fuji, with a made-up crew.</p>
      </div>

      <div className="reveal relative">
        <Swiper
          modules={[Navigation]}
          loop
          speed={700}
          spaceBetween={20}
          slidesPerView={1.08}
          centeredSlides
          navigation={{ nextEl: '.story-next', prevEl: '.story-prev' }}
          breakpoints={{ 768: { slidesPerView: 1.35 }, 1200: { slidesPerView: 1.5, spaceBetween: 28 } }}
          className="overflow-visible!"
        >
          {slides.map(({ Icon, title, note, image }) => (
            <SwiperSlide key={title}>
              <figure className="story-slide border-default-200 w-full overflow-hidden rounded-2xl border bg-white text-start shadow-xl shadow-default-900/10">
                <figcaption className="border-default-200 flex items-center gap-3 border-b p-3.5 md:p-4">
                  <span className="bg-primary-wash text-primary flex size-9 shrink-0 items-center justify-center rounded-full">
                    <Icon className="size-4.5" aria-hidden="true" />
                  </span>
                  <span>
                    <span className="text-default-900 block text-sm font-semibold md:text-base">{title}</span>
                    <span className="text-default-500 block text-xs md:text-sm">{note}</span>
                  </span>
                </figcaption>
                <img src={image} alt={`ShiftProof ${title} screen`} loading="lazy" className="block aspect-[16/10] w-full object-cover object-top-left" />
              </figure>
            </SwiperSlide>
          ))}
        </Swiper>

        <div className="mt-7 flex justify-center gap-3">
          <button aria-label="Previous screen" className="story-prev bg-default-200 hover:bg-primary-line flex size-11 items-center justify-center rounded-full transition-colors">
            <ChevronLeft className="text-default-800 size-6" />
          </button>
          <button aria-label="Next screen" className="story-next bg-default-200 hover:bg-primary-line flex size-11 items-center justify-center rounded-full transition-colors">
            <ChevronRight className="text-default-800 size-6" />
          </button>
        </div>
      </div>
    </div>
  </section>
)

export default ClosedLook
