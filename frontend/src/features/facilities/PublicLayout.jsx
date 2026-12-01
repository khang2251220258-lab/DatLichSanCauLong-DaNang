import { BrandMark } from '../../components/BrandMark';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router';
import { errorMessage } from '../../services/api';
import { useAuth } from '../auth/useAuth';
import { exclusiveWorkspacePath } from '../auth/returnPath';
import './public-layout.css';
function Brand({ to = '/' }) { return <Link className="fl-brand" to={to}><span aria-hidden="true"><BrandMark /></span><span className="fl-wordmark">Cầu Lông <b>ĐN</b></span></Link>; }
export function Header({ variant: requestedVariant = 'public' }) {
  const auth = useAuth();
  const workspacePath = auth.status === 'authenticated' ? exclusiveWorkspacePath(auth.user) : null;
  const variant = workspacePath ? (workspacePath.startsWith('/admin') ? 'admin' : 'owner') : requestedVariant;
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const workspace = variant === 'owner' || variant === 'admin';
  const home = !workspace;
  async function logout() {
    if (busy) return;
    setBusy(true); setError('');
    try { await auth.request('/auth/logout', { method: 'POST' }); auth.clearSession('logout'); navigate('/login', { replace: true, state: null }); }
    catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }
  const context = variant === 'admin' ? 'Không gian quản trị' : 'Không gian chủ sân';
  return <header className={`fl-header${home ? ' home-header' : ''}${variant === 'owner' ? ' ow-header' : ''}${variant === 'admin' ? ' aw-header' : ''}`} data-menu-open={home ? menuOpen : undefined}><div className="ow-header-brand"><Brand to={workspacePath ?? '/'} />{workspace && <span className={variant === 'admin' ? 'aw-context' : 'ow-context'}>{context}</span>}</div>{home && <button type="button" className="home-menu-toggle" aria-label={menuOpen ? 'Đóng menu' : 'Mở menu'} aria-expanded={menuOpen} aria-controls="home-navigation" onClick={() => setMenuOpen(open => !open)}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg></button>}{!workspace && <nav id={home ? 'home-navigation' : undefined} aria-label="Điều hướng chính"><NavLink to="/" end onClick={home ? () => setMenuOpen(false) : undefined}>Trang chủ</NavLink><NavLink to="/facilities" onClick={home ? () => setMenuOpen(false) : undefined}>Tìm sân</NavLink>{auth.status === 'authenticated' && auth.user.capabilities.includes('CUSTOMER') && <NavLink to="/bookings">Lịch đặt sân</NavLink>}{auth.status === 'authenticated' && auth.user.capabilities.includes('OWNER') && <NavLink to="/owner/bookings">Quản lý đặt sân</NavLink>}{auth.status === 'authenticated' && auth.user.capabilities.includes('ADMIN') && <NavLink to="/admin/facilities">Quản lý cơ sở</NavLink>}</nav>}
    <div className="fl-account">
      {auth.status === 'guest' && <><Link to="/login">Đăng nhập</Link><Link to="/register">Đăng ký</Link></>}
      {auth.status === 'loading' && <span role="status">Đang kiểm tra phiên…</span>}
      {auth.status === 'error' && <><span role="alert">Chưa thể kiểm tra phiên</span><button onClick={auth.refresh}>Thử lại phiên</button></>}
      {auth.status === 'authenticated' && <AccountMenu user={auth.user} busy={busy} logout={logout}/>}
      {error && <span role="alert">{error}</span>}
    </div></header>;
}
function AccountMenu({user,busy,logout}) {
  const [open,setOpen]=useState(false), root=useRef(null), trigger=useRef(null);
  useEffect(()=>{if(!open)return;const outside=e=>{if(!root.current?.contains(e.target))setOpen(false)};const key=e=>{if(e.key==='Escape'){setOpen(false);trigger.current?.focus()}};document.addEventListener('pointerdown',outside);document.addEventListener('keydown',key);return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',key)}},[open]);
  const admin=user.capabilities.includes('ADMIN'), owner=user.capabilities.includes('OWNER');
  const workspace=admin?['/admin','Trang quản trị']:owner?['/owner','Quản lý sân']:['/owner-request','Đăng ký chủ sân'];
  return <div className="fl-account-menu" ref={root}><button ref={trigger} type="button" className="fl-profile-trigger" aria-haspopup="menu" aria-expanded={open} onClick={()=>setOpen(value=>!value)}><span className="fl-avatar" aria-hidden="true">{user.full_name?.trim().slice(0,1)}</span><span>{user.full_name}</span><span aria-hidden="true">⌄</span></button>{open&&<div className="fl-account-popover" role="menu"><Link role="menuitem" to="/profile" onClick={()=>setOpen(false)}>Hồ sơ cá nhân</Link><Link role="menuitem" to="/notifications" onClick={()=>setOpen(false)}>Thông báo</Link>{import.meta.env.VITE_EXCLUSIVE_ROLES!=='1'&&<Link role="menuitem" to={workspace[0]} onClick={()=>setOpen(false)}>{workspace[1]}</Link>}<button role="menuitem" disabled={busy} onClick={()=>{setOpen(false);logout()}}>{busy?'Đang đăng xuất…':'Đăng xuất'}</button></div>}</div>;
}
export function Footer() {
  const auth = useAuth();
  if (auth.status === 'authenticated' && exclusiveWorkspacePath(auth.user)) return null;
  return <footer className="fl-footer"><div className="fl-footer-grid"><div><Brand /><p>Tìm lịch sân cầu lông và kết nối trực tiếp với chủ sân tại Đà Nẵng.</p></div><div><h2>Liên kết nhanh</h2><Link to="/">Trang chủ</Link><Link to="/facilities">Tìm sân</Link></div><div><h2>Quy trình đặt sân</h2><p>Người chơi gửi yêu cầu đặt sân trực tuyến và liên hệ trực tiếp với chủ sân khi cần trao đổi thêm.</p></div><div><h2>Minh bạch dữ liệu</h2><p>Dữ liệu mô phỏng và ảnh minh họa phục vụ đồ án. Đặt sân mô phỏng không giữ sân ngoài thực tế.</p></div></div><div className="fl-footer-bottom">Cầu Lông ĐN — Đồ án website đặt sân cầu lông tại Đà Nẵng</div></footer>;
}
