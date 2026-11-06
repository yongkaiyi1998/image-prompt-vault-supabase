import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'

interface AuthValue {
  session: Session | null
  isAdmin: boolean
  loading: boolean
  adminStatus: 'checking' | 'authorized' | 'unauthorized' | 'error' | 'signed-out'
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthValue>({ session: null, isAdmin: false, loading: true, adminStatus: 'checking', signOut: async () => undefined })

const SESSION_ACTIVITY_KEY = 'image-prompt-vault:admin-session-v1'
const IDLE_TIMEOUT_MS = 30 * 60 * 1000
const MAX_SESSION_MS = 8 * 60 * 60 * 1000
const WARNING_BEFORE_MS = 2 * 60 * 1000

type SessionActivity = { userId: string; signedInAt: number; lastActiveAt: number }

function readSessionActivity(): SessionActivity | null {
  try {
    const stored = window.localStorage.getItem(SESSION_ACTIVITY_KEY)
    if (!stored) return null
    const value: unknown = JSON.parse(stored)
    if (!value || typeof value !== 'object') return null
    const activity = value as Partial<SessionActivity>
    if (typeof activity.userId !== 'string' || typeof activity.signedInAt !== 'number' || typeof activity.lastActiveAt !== 'number') return null
    if (!Number.isFinite(activity.signedInAt) || !Number.isFinite(activity.lastActiveAt)) return null
    if (activity.signedInAt > Date.now() || activity.lastActiveAt > Date.now() || activity.lastActiveAt < activity.signedInAt) return null
    return activity as SessionActivity
  } catch {
    return null
  }
}

function writeSessionActivity(activity: SessionActivity) {
  try { window.localStorage.setItem(SESSION_ACTIVITY_KEY, JSON.stringify(activity)) } catch { /* Missing storage cannot extend a session. */ }
}

function clearSessionActivity() {
  try { window.localStorage.removeItem(SESSION_ACTIVITY_KEY) } catch { /* Local sign-out still runs. */ }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [isAdmin, setIsAdmin] = useState(false)
  const [loading, setLoading] = useState(true)
  const [adminStatus, setAdminStatus] = useState<AuthValue['adminStatus']>('checking')
  const [expiryWarning, setExpiryWarning] = useState<'idle' | 'absolute' | null>(null)
  const verificationId = useRef(0)
  const authorizedUserId = useRef<string | null>(null)
  const verificationInFlight = useRef<string | null>(null)
  const signOutRef = useRef<() => Promise<void>>(async () => undefined)
  const keepAliveRef = useRef<() => void>(() => undefined)

  useEffect(() => {
    const client = supabase
    if (!client) {
      setAdminStatus('signed-out')
      setLoading(false)
      return
    }

    let currentSession: Session | null = null
    let adminAuthorized = false
    let signingOut = false
    let lastActivityWriteAt = 0

    const signedOutState = () => {
      verificationId.current += 1
      authorizedUserId.current = null
      verificationInFlight.current = null
      currentSession = null
      adminAuthorized = false
      setSession(null)
      setIsAdmin(false)
      setAdminStatus('signed-out')
      setExpiryWarning(null)
      setLoading(false)
    }

    const signOut = async () => {
      if (signingOut) return
      signingOut = true
      clearSessionActivity()
      signedOutState()
      try {
        const { error } = await client.auth.signOut()
        if (error) await client.auth.signOut({ scope: 'local' })
      } catch {
        try { await client.auth.signOut({ scope: 'local' }) } catch { /* The missing activity record blocks restoration on reload. */ }
      } finally {
        signingOut = false
      }
    }
    signOutRef.current = signOut

    const checkExpiry = () => {
      if (!currentSession || signingOut) return
      const activity = readSessionActivity()
      const now = Date.now()
      if (!activity || activity.userId !== currentSession.user.id || now >= activity.signedInAt + MAX_SESSION_MS || now >= activity.lastActiveAt + IDLE_TIMEOUT_MS) {
        void signOut()
        return
      }
      if (!adminAuthorized) return
      const nextWarning = now >= activity.signedInAt + MAX_SESSION_MS - WARNING_BEFORE_MS
        ? 'absolute'
        : now >= activity.lastActiveAt + IDLE_TIMEOUT_MS - WARNING_BEFORE_MS ? 'idle' : null
      setExpiryWarning(nextWarning)
    }

    const markActivity = () => {
      if (!currentSession || !adminAuthorized || signingOut) return
      const activity = readSessionActivity()
      const now = Date.now()
      if (!activity || activity.userId !== currentSession.user.id || now >= activity.signedInAt + MAX_SESSION_MS || now >= activity.lastActiveAt + IDLE_TIMEOUT_MS) {
        void signOut()
        return
      }
      if (now - lastActivityWriteAt < 3000) return
      lastActivityWriteAt = now
      writeSessionActivity({ ...activity, lastActiveAt: now })
      checkExpiry()
    }
    keepAliveRef.current = markActivity

    const checkAdmin = async (nextSession: Session | null) => {
      currentSession = nextSession
      setSession(nextSession)
      if (!nextSession) {
        signedOutState()
        return
      }

      const accessToken = nextSession.access_token
      const isAuthorizedUser = authorizedUserId.current === nextSession.user.id
      if (verificationInFlight.current === accessToken) return

      const currentVerification = ++verificationId.current
      verificationInFlight.current = accessToken
      if (!isAuthorizedUser) {
        adminAuthorized = false
        setIsAdmin(false)
        setAdminStatus('checking')
        setLoading(true)
      }
      const { data, error } = await client.rpc('is_admin')
      if (currentVerification !== verificationId.current) return
      if (verificationInFlight.current === accessToken) verificationInFlight.current = null
      if (error) {
        authorizedUserId.current = null
        adminAuthorized = false
        setAdminStatus('error')
        setIsAdmin(false)
        setLoading(false)
      } else if (data === true) {
        authorizedUserId.current = nextSession.user.id
        adminAuthorized = true
        setAdminStatus('authorized')
        setIsAdmin(true)
        setLoading(false)
        checkExpiry()
      } else {
        authorizedUserId.current = null
        adminAuthorized = false
        setAdminStatus('unauthorized')
        setIsAdmin(false)
        setLoading(false)
      }
    }

    const { data: listener } = client.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'SIGNED_OUT') {
        clearSessionActivity()
        void checkAdmin(null)
        return
      }
      if (nextSession) {
        const stored = readSessionActivity()
        if (event === 'SIGNED_IN' && !currentSession && (!stored || stored.userId !== nextSession.user.id)) {
          writeSessionActivity({ userId: nextSession.user.id, signedInAt: Date.now(), lastActiveAt: Date.now() })
        }
        const activity = readSessionActivity()
        const now = Date.now()
        if (!activity || activity.userId !== nextSession.user.id || now >= activity.signedInAt + MAX_SESSION_MS || now >= activity.lastActiveAt + IDLE_TIMEOUT_MS) {
          // Do not call Supabase signOut inside its auth-state callback.
          window.setTimeout(() => void signOut(), 0)
          return
        }
      }
      void checkAdmin(nextSession)
    })

    const onActivity = () => markActivity()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkExpiry()
        if (currentSession && !signingOut) void checkAdmin(currentSession)
      }
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === SESSION_ACTIVITY_KEY || event.key === null) checkExpiry()
    }
    const timer = window.setInterval(checkExpiry, 5000)
    window.addEventListener('pointerdown', onActivity)
    window.addEventListener('keydown', onActivity)
    window.addEventListener('touchstart', onActivity)
    window.addEventListener('scroll', onActivity, { passive: true })
    window.addEventListener('focus', onVisibility)
    window.addEventListener('storage', onStorage)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      verificationId.current += 1
      verificationInFlight.current = null
      listener.subscription.unsubscribe()
      window.clearInterval(timer)
      window.removeEventListener('pointerdown', onActivity)
      window.removeEventListener('keydown', onActivity)
      window.removeEventListener('touchstart', onActivity)
      window.removeEventListener('scroll', onActivity)
      window.removeEventListener('focus', onVisibility)
      window.removeEventListener('storage', onStorage)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const value = useMemo<AuthValue>(() => ({
    session,
    isAdmin,
    loading,
    adminStatus,
    signOut: () => signOutRef.current(),
  }), [session, isAdmin, loading, adminStatus])

  return <AuthContext.Provider value={value}>
    {children}
    {isAdmin && expiryWarning && <div role="alert" className="fixed bottom-5 left-5 right-5 z-50 mx-auto max-w-md rounded-2xl border border-amber-200 bg-white p-5 shadow-card">
      <p className="font-medium">管理員登入即將到期</p>
      <p className="mt-2 text-sm text-stone-600">{expiryWarning === 'absolute'
        ? '本次登入即將達到 8 小時上限，請儲存尚未完成的內容，之後需要重新登入。'
        : '已接近 30 分鐘閒置期限。請儲存尚未完成的內容，或繼續使用以延長登入。'}</p>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={() => void signOutRef.current()}>立即登出</button>
        {expiryWarning === 'idle' && <button type="button" className="btn-primary" onClick={() => keepAliveRef.current()}>保持登入</button>}
      </div>
    </div>}
  </AuthContext.Provider>
}

// The hook intentionally shares the provider module so context identity stays singular.
// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext)
