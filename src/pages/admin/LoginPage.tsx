import { LockKeyhole } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { isSupabaseConfigured, requireSupabase } from '../../lib/supabase'

export function LoginPage() {
  const { session, isAdmin, loading, adminStatus } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const location = useLocation()
  const submissionLocked = useRef(false)

  useEffect(() => {
    if (!session || loading) return
    if (adminStatus === 'unauthorized' || adminStatus === 'error') {
      submissionLocked.current = false
      setSubmitting(false)
      setError(adminStatus === 'unauthorized' ? '此帳號沒有管理員權限。' : '管理員權限驗證失敗，請稍後重試。')
      void requireSupabase().auth.signOut()
    }
  }, [adminStatus, loading, session])

  if (!loading && session && isAdmin) return <Navigate to={(location.state as { from?: string } | null)?.from ?? '/admin'} replace />

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (submissionLocked.current) return
    submissionLocked.current = true
    setSubmitting(true)
    setError('')
    try {
      const { data, error: signInError } = await requireSupabase().auth.signInWithPassword({ email, password })
      if (signInError) throw signInError
      if (!data.session) throw new Error('登入工作階段建立失敗，請重試。')
    } catch (reason) {
      submissionLocked.current = false
      setSubmitting(false)
      setError(reason instanceof Error ? reason.message : '登入失敗')
    }
  }

  return <div className="admin-login"><form onSubmit={(event) => void submit(event)} className="admin-login-card"><span className="mb-6 grid size-12 place-items-center rounded-full bg-ink text-white"><LockKeyhole size={20} /></span><h1 className="admin-title">管理員登入</h1><p className="mt-2 text-sm text-stone-500">僅限已授權的管理帳號</p>{!isSupabaseConfigured && <p className="mt-5 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">請先設定 Supabase 環境變數。</p>}<div className="mt-7"><label className="label" htmlFor="email">電子郵件</label><input className="field" id="email" name="email" spellCheck={false} type="email" required autoComplete="email" value={email} onChange={(event) => { setEmail(event.target.value); setError('') }} /></div><div className="mt-5"><label className="label" htmlFor="password">密碼</label><input className="field" id="password" name="password" type="password" required autoComplete="current-password" value={password} onChange={(event) => { setPassword(event.target.value); setError('') }} /></div>{error && <p role="alert" className="mt-4 text-sm text-red-600">{error}</p>}<button className="btn-primary mt-7 w-full" disabled={submitting || loading || !isSupabaseConfigured}>{submitting || loading ? '正在驗證…' : '登入'}</button></form></div>
}
