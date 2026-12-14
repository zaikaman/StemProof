import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './style.css'
import { Landing } from './landing/Landing'

function Site() {
  const [review, setReview] = useState(location.hash === '#verify')
  useEffect(() => {
    function route() {
      setReview(location.hash === '#verify')
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', route)
    return () => window.removeEventListener('hashchange', route)
  }, [])
  useEffect(() => {
    document.title = review ? 'StemProof verifier' : 'StemProof — Music licensing'
  }, [review])
  return review ? <App /> : <Landing />
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing application root')
createRoot(root).render(<Site />)
