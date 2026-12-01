import { WorkspaceIcon } from '../../components/WorkspaceIcon';
import { useState } from 'react';
import { NavLink, useLocation } from 'react-router';
import { Header } from '../facilities/PublicLayout';
import './admin-reliability.css';
import './admin-shell.css';
import './admin-facilities.css';
import './admin-ui.css';

const navigation = [
  { to: '/admin/analytics', label: 'Thống kê', icon: 'analytics' },
  { to: '/admin', label: 'Tổng quan', icon: 'overview', end: true },
  { to: '/admin/facilities', label: 'Quản lý cơ sở', icon: 'facilities' },
  ...(import.meta.env.VITE_EXCLUSIVE_ROLES === '1' ? [] : [{ to: '/admin/owner-requests', label: 'Yêu cầu chủ sân', icon: 'requests' }]),
  { to: '/admin/amenities', label: 'Tiện ích', icon: 'amenities' },
  { to: '/admin/bookings', label: 'Hỗ trợ booking lịch sử', icon: 'bookings' },
  { to: '/admin/users', label: 'Người dùng', icon: 'users' },
];

export function AdminLayout({ children }) {
  const [menuOpen,setMenuOpen]=useState(false),location=useLocation();
  return <div className="af-page"><Header variant="admin"/><div className="af-shell">
    <aside className="af-admin-nav"><div className="af-admin-nav-head"><div className="af-admin-identity"><span>Điều hành hệ thống</span><small>Không gian quản trị</small></div><button type="button" className="af-admin-menu-toggle" aria-expanded={menuOpen} aria-controls="admin-navigation" onClick={()=>setMenuOpen(value=>!value)}>{menuOpen?'Đóng menu':'Mở menu'}</button></div>
      <nav id="admin-navigation" data-open={menuOpen} aria-label="Điều hướng quản trị">{navigation.map(item => <NavLink key={item.to} to={item.to} end={item.end} onClick={()=>setMenuOpen(false)} aria-current={location.pathname===item.to||(item.to!=='/admin'&&location.pathname.startsWith(item.to+'/'))?'page':undefined}>
        <span className="af-nav-icon" aria-hidden="true"><WorkspaceIcon name={item.icon} /></span><span>{item.label}</span>
      </NavLink>)}</nav>
    </aside>
    <main className="af-main" id="admin-workspace">{children}</main>
  </div></div>;
}

export function AdminPageHeader({ eyebrow, title, description, children }) {
  return <header className="aui-page-header"><div><span>{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>{children}</header>;
}

export function AdminBadge({ tone = 'neutral', children }) {
  return <span className={`aui-badge ${tone}`}>{children}</span>;
}

export function AdminPager({
  page,
  totalPages,
  total,
  itemLabel,
  onPrevious,
  onNext,
  disabled = false,
  ariaLabel = 'Phân trang',
  previousLabel = 'Trước',
  nextLabel = 'Sau',
}) {
  return <nav className="aui-pager" aria-label={ariaLabel}>
    <button type="button" disabled={disabled || page <= 1} onClick={onPrevious}>{previousLabel}</button>
    <span className="aui-pager-summary"><strong>Trang {page}/{totalPages}</strong><small>{total} {itemLabel}</small></span>
    <button type="button" disabled={disabled || page >= totalPages} onClick={onNext}>{nextLabel}</button>
  </nav>;
}

