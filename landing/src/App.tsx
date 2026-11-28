import '@/assets/css/style.css'
import Footer from '@/components/Footer'
import Navbar from '@/components/Navbar'
import Home from '@/app/home'
import { useReveal } from '@/lib/useReveal'

function App() {
  useReveal()
  return (
    <>
      <Navbar />
      <main>
        <Home />
      </main>
      <Footer />
    </>
  )
}

export default App
