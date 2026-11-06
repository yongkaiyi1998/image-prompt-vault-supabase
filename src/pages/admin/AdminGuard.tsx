import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { Loading } from '../../components/Status'
import { useAuth } from '../../contexts/AuthContext'

export function AdminGuard() {
  const { session, isAdmin, loading } = useAuth()
  const location = useLocation()
  if (loading && !isAdmin) return <Loading label="正在驗證權限" />
  if (!session || !isAdmin) return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />
  return <Outlet />
}
