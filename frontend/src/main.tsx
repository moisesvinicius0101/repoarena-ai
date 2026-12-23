import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'
import './visuals.css'
import './pages.css'

const SignIn = lazy(() => import('./SignIn'))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {import.meta.env.VITE_AUTH_ENABLED === 'true' ? (
      <Suspense fallback={<p role="status">Loading sign-in…</p>}>
        <SignIn />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
)
