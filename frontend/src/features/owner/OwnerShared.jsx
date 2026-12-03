/* oxlint-disable react/only-export-components, react/set-state-in-effect, react-hooks/exhaustive-deps */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { WorkspaceIcon } from '../../components/WorkspaceIcon';
import { facilityStatusLabels } from '../../domain/statusLabels';
import { ownerFacilityImagesResponse } from '../../services/responseValidators';
import { Header } from '../facilities/PublicLayout';
import { useAuth } from '../auth/useAuth';
import { errorMessage } from '../../services/api';
import { protectedIdentity, readProtectedSnapshot, writeProtectedSnapshot } from '../../services/protectedReadCache';
import './owner.css';

export const ownerError = error => error?.status === 404
  ? 'Không tìm thấy dữ liệu hoặc bạn không có quyền truy cập.'
  : errorMessage(error || {});

export function OwnerLayout({ children }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();
  const active = pathname === '/owner' ? 'dashboard' : pathname.startsWith('/owner/analytics') ? 'analytics'
    : pathname.startsWith('/owner/bookings') || pathname.startsWith('/owner/booking-series') ? 'bookings'
    : pathname.startsWith('/owner/facilities') || pathname.startsWith('/owner/courts') ? 'facilities' : '';
  return <div className="ow-page"><Header variant="owner"/><div className="ow-shell">
    <aside className="ow-side"><div className="ow-owner-head"><div className="ow-owner"><span>Quản lý vận hành</span><small>Không gian chủ sân</small></div><button type="button" className="ow-menu-toggle" aria-expanded={menuOpen} aria-controls="owner-navigation" onClick={() => setMenuOpen(value => !value)}>{menuOpen ? 'Đóng menu' : 'Mở menu'}</button></div><nav id="owner-navigation" data-open={menuOpen} aria-label="Quản lý chủ sân">
      <Link onClick={() => setMenuOpen(false)} className={active === 'dashboard' ? 'active' : ''} aria-current={active === 'dashboard' ? 'page' : undefined} to="/owner"><span className="ow-nav-icon" aria-hidden="true"><WorkspaceIcon name="overview" /></span><span>Tổng quan</span></Link>
      <Link onClick={() => setMenuOpen(false)} className={active === 'facilities' ? 'active' : ''} aria-current={active === 'facilities' ? 'page' : undefined} to="/owner/facilities"><span className="ow-nav-icon" aria-hidden="true"><WorkspaceIcon name="facilities" /></span><span>Cơ sở của tôi</span></Link>
      <Link onClick={() => setMenuOpen(false)} className={active === 'bookings' ? 'active' : ''} aria-current={active === 'bookings' ? 'page' : undefined} to="/owner/bookings"><span className="ow-nav-icon" aria-hidden="true"><WorkspaceIcon name="bookings" /></span><span>Đơn đặt sân</span></Link>
      <Link onClick={() => setMenuOpen(false)} className={active === 'analytics' ? 'active' : ''} aria-current={active === 'analytics' ? 'page' : undefined} to="/owner/analytics"><span className="ow-nav-icon" aria-hidden="true"><WorkspaceIcon name="analytics" /></span><span>Thống kê</span></Link>
    </nav></aside><main className="ow-main" id="owner-workspace">{children}</main>
  </div></div>;
}

export function useOwnerRead(path, validate, { cache = false, syncOnFocus = false } = {}) {
  const auth = useOwnerApi(), { request } = auth, identity = protectedIdentity(auth.user);
  const requestRef = useRef(request), validateRef = useRef(validate), [state, setState] = useState(() => {
    const data = cache ? readProtectedSnapshot(identity, path) : null;
    return data ? { data, loading:false, busy:false, error:null } : { loading:true };
  }), generation = useRef(0), active = useRef(null);
  useEffect(() => { requestRef.current = request; }, [request]);
  useEffect(() => { validateRef.current = validate; }, [validate]);
  const refresh = useCallback(async () => {
    if (!path) { setState({ loading: false, busy: false, error: null, data: null }); return null; }
    const version = ++generation.current;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setState(current => ({ ...current, loading: !current.data, busy: true, error: null }));
    try {
      const value = await requestRef.current(path, { validate: validateRef.current, signal: controller.signal });
      if (!controller.signal.aborted && version === generation.current) {
        if (cache) writeProtectedSnapshot(identity, path, value);
        setState({ data: value, loading: false, busy: false, error: null });
      }
      return value;
    } catch (error) {
      if (!controller.signal.aborted && version === generation.current) setState(current => ({ ...current, loading: false, busy: false, error }));
      throw error;
    } finally {
      if (active.current === controller) active.current = null;
    }
  }, [path, cache, identity]);
  useEffect(() => {
    const cached = cache ? readProtectedSnapshot(identity, path) : null;
    if (cached) setState({ data:cached, loading:false, busy:true, error:null });
    // React StrictMode mounts, cleans up, then mounts again in development.
    // Defer the initial read so the discarded probe never reaches the API.
    let disposed = false;
    queueMicrotask(() => { if (!disposed) void refresh().catch(() => {}); });
    const focus = () => { if (document.visibilityState !== 'hidden') void refresh().catch(() => {}); };
    if (syncOnFocus) { window.addEventListener('focus', focus); document.addEventListener('visibilitychange', focus); }
    return () => {
      disposed = true; generation.current++; active.current?.abort(); active.current = null;
      window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', focus);
    };
  }, [refresh, cache, identity, path, syncOnFocus]);
  return { ...state, refresh };
}

// Isolates the auth dependency so Owner pages share one API/session boundary.
export function useOwnerApi() { return useAuth(); }

export function OwnerPager({ meta, onPage }) {
  const pages = Math.max(1, Math.ceil(meta.total / meta.page_size));
  return <nav className="ow-pager" aria-label="Phân trang"><button type="button" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>Trước</button><span><strong>Trang {meta.page}/{pages}</strong><small>{meta.total} kết quả</small></span><button type="button" disabled={meta.page >= pages} onClick={() => onPage(meta.page + 1)}>Sau</button></nav>;
}

export const termsResponse=response=>Boolean(response && Object.keys(response).length===2 &&
  typeof response.meta?.server_time==='string' && Number.isFinite(Date.parse(response.meta.server_time)) &&
  (response.data===null || (response.data && Object.keys(response.data).length===3
    && typeof response.data.text==='string' && response.data.text.trim().length>0
    && /^[0-9a-f-]{36}$/i.test(response.data.revision) && Number.isFinite(Date.parse(response.data.updated_at)))));

const facilitySections = [
  ['details', 'Thông tin cơ sở', id => `/owner/facilities/${id}`, 'overview'],
  ['presentation', 'Hình ảnh & tiện ích', id => `/owner/facilities/${id}/images-amenities`, 'amenities'],
  ['courts', 'Quản lý sân', id => `/owner/facilities/${id}/courts`, 'facilities'],
  ['pricing', 'Bảng giá', id => `/owner/facilities/${id}/pricing`, 'analytics'],
  ['cancellation', 'Chính sách hủy', id => `/owner/facilities/${id}/cancellation-policy`, 'bookings'],
  ['contact', 'Điện thoại & Zalo', id => `/owner/facilities/${id}/contact`, 'users'],
];
export function OwnerFacilityNav({ facilityId, active, facility, images, termsRead }) {
  const imagesPath = facility ? '/owner/facilities/' + encodeURIComponent(facility.id) + '/images' : null;
  const imagesRead = useOwnerRead(images === undefined ? imagesPath : null, ownerFacilityImagesResponse);
  const cover = (images ?? imagesRead.data?.data)?.[0];
  const termsPath = facilityId ? '/owner/facilities/' + encodeURIComponent(facilityId) + '/terms' : null;
  const exclusive = import.meta.env.VITE_EXCLUSIVE_ROLES === '1';
  const navTerms = useOwnerRead(exclusive && !termsRead ? termsPath : null, termsResponse);
  const terms = termsRead ?? navTerms;
  const sections = exclusive && terms.data && !terms.error && !terms.busy ? [...facilitySections, ['terms', 'Điều khoản đặt sân', () => termsPath, 'requests']] : facilitySections;
  const tabs = useRef(null);
  useEffect(() => {
    function showActiveTab() {
      const nav = tabs.current;
      const tab = nav?.querySelector('[aria-current="page"]');
      if (!tab || nav.scrollWidth <= nav.clientWidth) return;
      const frame = nav.getBoundingClientRect(), bounds = tab.getBoundingClientRect();
      if (bounds.left < frame.left + 4) nav.scrollLeft += bounds.left - frame.left - 4;
      else if (bounds.right > frame.right - 4) nav.scrollLeft += bounds.right - frame.right + 4;
    }
    showActiveTab();
    window.addEventListener('resize', showActiveTab);
    return () => window.removeEventListener('resize', showActiveTab);
  }, [active, sections.length]);
  return <>
    {facility && <header className="oba-summary">
      {cover && <img src={cover.url} alt="" />}
      <div className="oba-summary-copy">
        <h1>{facility.name}</h1>
        <p><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg><span>{facility.address}</span></p>
      </div>
      <span className={'om-status '+facility.status}>{facilityStatusLabels[facility.status] || facility.status}</span>
    </header>}
    <nav ref={tabs} className="oba-tabs" aria-label="Cấu hình cơ sở">{sections.map(([key, label, route, icon]) => route
      ? <Link key={key} className={active === key ? 'active' : ''} aria-current={active === key ? 'page' : undefined} to={route(facilityId)}><WorkspaceIcon name={icon}/>{label}</Link>
      : <span key={key} aria-disabled="true">{label}</span>)}</nav>
  </>;
}
