import { Images, Layers3, LogOut, Settings, SlidersHorizontal, FolderCog } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link, NavLink, Outlet, useLocation, useSearchParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { ThemeSelector } from './ThemeSelector'
import '../pages/admin/Admin.css'
import { GallerySearch } from './GallerySearch'
import { changeFilter } from '../lib/filterParams'
import { MobileMoreMenu } from './MobileMoreMenu'

export function Layout() {
  const { isAdmin, signOut } = useAuth()
  const { pathname } = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const gallery = pathname === '/', library = pathname === '/modules'
  const archive = gallery || library
  const builder = pathname === '/modules/builder'
  const admin = pathname === '/admin' || pathname.startsWith('/admin/')
  const archiveChrome = archive || builder || admin
  const header = useRef<HTMLElement>(null)
  useEffect(() => {
    const page = pathname === '/' ? '圖庫' : pathname === '/modules' ? '模組庫' : pathname === '/modules/builder' ? '提示詞組合' : pathname.startsWith('/prompts/') ? '提示詞詳情' : pathname.startsWith('/admin') ? '管理工作區' : ''
    document.title = page ? page + ' · 靈感匣' : '靈感匣 · 圖庫與模組庫'
  }, [pathname])
  useEffect(() => {
    const measure = () => document.documentElement.style.setProperty('--site-header-height', (header.current?.getBoundingClientRect().height ?? 72) + 'px')
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    if (header.current) observer?.observe(header.current)
    window.addEventListener('resize', measure)
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure) }
  }, [])
  return <div className="min-h-screen" data-gallery={archiveChrome || undefined} data-library={library || undefined} data-builder={builder || undefined} data-admin={admin || undefined}>
    <a className="skip-link" href="#main-content">跳至主要內容</a>
    <header ref={header} className="site-header">
      <div className="site-header-inner">
        <Link to="/" className="site-brand" aria-label="靈感匣首頁"><Images size={24} strokeWidth={1.4} aria-hidden="true" /><span>靈感匣</span></Link>
        {admin ? <nav className="admin-header-context" aria-label="工作區路徑"><Link to="/">靈感收藏</Link><span aria-hidden="true">/</span><span>{pathname === '/admin/login' ? '管理員登入' : '管理工作區'}</span></nav> : builder ? <nav className="builder-header-context" aria-label="工作區路徑"><Link to="/modules">模組庫</Link><span aria-hidden="true">/</span><span>提示詞組合</span></nav> : archive ? <GallerySearch label={library ? '搜尋模組' : undefined} placeholder={library ? '搜尋名稱、描述或完整內容…' : undefined} maxLength={library ? 200 : undefined} query={searchParams.get('q') ?? ''} onQuery={value => setSearchParams(changeFilter(searchParams, 'q', [value]), { replace: true })} /> : <nav aria-label="主要導覽" className="site-navigation">
          <NavLink to="/" end>圖庫</NavLink><NavLink to="/modules">模組庫</NavLink>
          <NavLink to="/modules/builder" className="mobile-builder-link" aria-label="提示詞組合">組合</NavLink>
          {isAdmin && <NavLink className="desktop-admin-action" to="/admin" aria-label="管理"><Settings size={17} aria-hidden="true" /><span className="hidden sm:inline">管理</span></NavLink>}
          {isAdmin && <button className="desktop-admin-action" type="button" onClick={() => void signOut()} title="登出" aria-label="登出"><LogOut size={17} aria-hidden="true" /></button>}
          <MobileMoreMenu isAdmin={isAdmin} signOut={signOut} />
        </nav>}
        <ThemeSelector key={archive ? pathname : 'other'} gallery={archiveChrome} />
      </div>
    </header>
    {archiveChrome && <aside className="archive-sidebar"><nav aria-label="主要導覽">
      <NavLink to="/" end><Images size={18} aria-hidden="true" />圖庫</NavLink>
      <NavLink to="/modules" end><Layers3 size={18} aria-hidden="true" />模組庫</NavLink>
      <NavLink to="/modules/builder" aria-label="提示詞組合"><SlidersHorizontal size={18} aria-hidden="true" /><span className="nav-full-label">提示詞組合</span><span className="nav-compact-label">組合</span></NavLink>
      {isAdmin && <><NavLink className="desktop-admin-action" to="/admin"><Settings size={18} aria-hidden="true" />管理</NavLink><button className="desktop-admin-action" type="button" title="登出" onClick={() => void signOut()}><LogOut size={18} aria-hidden="true" />登出</button></>}
      <MobileMoreMenu isAdmin={isAdmin} signOut={signOut} />
    </nav></aside>}
    {admin && isAdmin && pathname !== '/admin/login' && <nav className="admin-workspace-nav" aria-label="管理導覽"><Link to="/admin" aria-current={pathname === '/admin' || pathname.startsWith('/admin/prompts/') ? 'page' : undefined}>提示詞管理</Link><NavLink to="/admin/modules">模組管理</NavLink><NavLink to="/admin/taxonomy"><FolderCog size={16} aria-hidden="true" />分類與標籤</NavLink></nav>}
    <main id="main-content" tabIndex={-1}>
      <Outlet />
    </main>
    <footer className="site-footer">靈感匣 · 收集好靈感，也尊重每一次創作</footer>
  </div>
}
