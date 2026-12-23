import { useEffect, useState } from 'react'
import { initializeApp } from 'firebase/app'
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth'
import { App } from './App'
import './signin.css'

function client() {
  const config = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
  }
  if (Object.values(config).some((value) => !value?.trim())) throw new Error('Missing Firebase settings')
  return getAuth(initializeApp(config))
}

function GoogleIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.76h3.57c2.09-1.92 3.28-4.74 3.28-8.08Z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.67l-3.57-2.76c-.99.66-2.25 1.05-3.71 1.05-2.86 0-5.29-1.93-6.16-4.53H2.15v2.84A11 11 0 0 0 12 23Z"
      />
      <path fill="#FBBC05" d="M5.84 14.09a6.63 6.63 0 0 1 0-4.18V7.07H2.15a11.04 11.04 0 0 0 0 9.86Z" />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.2 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1a11 11 0 0 0-9.85 6.07l3.69 2.84C6.71 7.31 9.14 5.38 12 5.38Z"
      />
    </svg>
  )
}

export default function SignIn() {
  const [auth, setAuth] = useState<Auth>()
  const [user, setUser] = useState<User | null>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  useEffect(() => {
    try {
      const instance = client()
      setAuth(instance)
      return onAuthStateChanged(
        instance,
        (value) => {
          setUser(value)
          setError('')
        },
        () => setError('Could not restore your session. Reload to try again.'),
      )
    } catch {
      setError('Google sign-in is unavailable. Check the Firebase web configuration.')
    }
  }, [])
  useEffect(() => {
    if (!user) document.title = 'Sign in · RepoArena AI'
  }, [user])

  async function login() {
    if (!auth || pending) return
    setPending(true)
    setError('')
    try {
      await signInWithPopup(auth, new GoogleAuthProvider())
    } catch (err) {
      const code = err && typeof err === 'object' && 'code' in err ? err.code : ''
      if (code === 'auth/popup-blocked') setError('Allow pop-ups for this site and try again.')
      else if (code === 'auth/unauthorized-domain')
        setError('Add this site to the authorized domains in Firebase Authentication.')
      else if (code !== 'auth/popup-closed-by-user') setError('Google sign-in failed. Please try again.')
    } finally {
      setPending(false)
    }
  }
  if (auth && user) {
    return (
      <App
        key={user.uid}
        user={user}
        logout={async () => {
          await signOut(auth)
          window.history.replaceState(null, '', location.pathname + location.search)
        }}
      />
    )
  }
  return (
    <main className="signin">
      <section aria-label="Sign in">
        <img width="70" height="65" src="/arena.svg" alt="" />
        <h1>
          RepoArena <span>AI</span>
        </h1>
        <p>Sign in to audit a public GitHub repository and review your findings.</p>
        {user === null && (
          <button disabled={pending} onClick={login}>
            <GoogleIcon />
            {pending ? 'Signing in…' : 'Sign in with Google'}
          </button>
        )}
        {error ? (
          <p role="alert">{error}</p>
        ) : (
          user === undefined && <p role="status">Checking your session…</p>
        )}
      </section>
    </main>
  )
}
