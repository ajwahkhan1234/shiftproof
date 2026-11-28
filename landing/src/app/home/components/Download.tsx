/* Screenshots used here (src/assets/images/screens/):
   m-clock.webp  phone, 390 wide: worker "Today's shift" with the big Clock in button */
import { Gamepad2 } from 'lucide-react'
import mark from '@/assets/images/brand/mark.png'
import qr from '@/assets/images/brand/qr.svg'
import cloud01 from '@/assets/images/locations/cloud-01.webp'
import cloud04 from '@/assets/images/locations/cloud-04.webp'
import clock from '@/assets/images/screens/m-clock.webp'
import { Phone, RollButton } from '@/components/ui'
import { APP_URL, PLAY_URL } from '@/lib/site'

const Download = () => (
  <section className="relative overflow-hidden pt-20 pb-20 lg:pt-30 lg:pb-36">
    <div className="relative z-10 container">
      <div className="grid grid-cols-1 items-center gap-10 md:grid-cols-3 md:gap-6 lg:gap-0">
        <div className="reveal order-1 flex flex-col items-center text-center md:items-start md:text-left lg:me-10">
          <h2 className="text-default-900 text-3xl leading-tight font-medium tracking-tight lg:text-4xl">Lock the next shift before it starts</h2>
          <p className="text-default-600 mt-2.5 text-lg lg:mt-5">Create a test shift, clock in from your phone and watch the pay release itself. It’s all testnet, so nothing real is at stake.</p>
          <div className="relative z-40 mt-5 flex flex-col gap-3 lg:mt-8">
            <RollButton href={APP_URL}>Open the app</RollButton>
            <RollButton href={PLAY_URL} variant="soft">
              <Gamepad2 className="size-4" aria-hidden="true" />
              Play Payday Panic
            </RollButton>
          </div>
        </div>

        <div className="reveal order-3 flex justify-center md:order-2">
          <Phone src={clock} alt="ShiftProof on a worker’s phone: today’s shift with a large Clock in button" className="float-slow relative z-10 w-64 lg:w-80" />
        </div>

        <div className="reveal order-2 flex flex-col items-center md:order-3 md:ms-6 lg:ms-10 lg:items-end">
          <div className="text-center md:text-start lg:max-w-xl">
            <h3 className="text-default-900 mb-5 text-2xl font-medium tracking-tight lg:text-4xl">Scan to open ShiftProof on your phone</h3>
            <div className="pop-in relative z-30 inline-block rounded-2xl bg-white p-2 shadow-2xl">
              <div className="bg-default-100 relative flex items-center justify-center rounded-2xl p-3">
                <img src={qr} alt="QR code that opens the ShiftProof app" className="size-36 lg:size-44" />
                <img src={mark} alt="" className="absolute size-9 rounded-lg bg-white p-0.5 ring-3 ring-white lg:size-11" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <img src={cloud04} alt="" loading="lazy" className="pointer-events-none absolute -bottom-12.5 -left-25 z-0 h-72.5 w-218" />
    <img src={cloud01} alt="" loading="lazy" className="pointer-events-none absolute inset-e-25 -bottom-25 z-0 h-72.5 w-224 -translate-x-1/2" />
    <img src={cloud04} alt="" loading="lazy" className="pointer-events-none absolute inset-e-0 top-auto -bottom-50 z-0 h-87.5 w-full" />
    <div className="from-body-bg pointer-events-none absolute inset-x-0 bottom-0 z-[1] h-28 bg-gradient-to-t to-transparent" />
  </section>
)

export default Download
