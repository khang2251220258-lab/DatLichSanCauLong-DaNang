import { Navigate, Outlet, useLocation } from 'react-router';
import { useAuth } from './useAuth';
import { AuthLayout, Notice } from './AuthUI';
import { errorMessage } from '../../services/api';
import { authorizedReturnPath, exclusiveWorkspacePath } from './returnPath';
export function SessionBoundary({ children }) {
  const auth = useAuth();
  if (auth.status === 'loading') return <AuthLayout redesign="recovery" title="Đang kiểm tra phiên"><p role="status" className="center">Vui lòng chờ…</p></AuthLayout>;
  if (auth.status === 'error') return <AuthLayout title="Chưa thể kiểm tra phiên"><Notice>{errorMessage(auth.error)}</Notice><button className="primary" onClick={() => void auth.refresh()}>Thử lại</button></AuthLayout>;
  return children;
}
export function GuestOnly({ children }) {
  const auth = useAuth(), location = useLocation();
  // During an explicit logout/login handoff, LoginPage must choose the new
  // account landing page itself. Redirecting here would resurrect the prior
  // protected route before the fresh session is authoritative.
  return <SessionBoundary>{auth.status === 'authenticated' && !auth.logoutIntent ? <Navigate to={authorizedReturnPath(location.state?.from, auth.user)} replace state={null} /> : children}</SessionBoundary>;
}
export function RequireAuth({ capability, children }) {
  const auth = useAuth(), location = useLocation();
  return <SessionBoundary>{auth.status !== 'authenticated' ? <Navigate to="/login" replace state={auth.logoutIntent ? null : { from: location.pathname + location.search + location.hash }} />
    : capability && !auth.user.capabilities.includes(capability)
      ? <AuthLayout title="Không có quyền truy cập"><Notice>Tài khoản không có quyền truy cập trang này.</Notice></AuthLayout>
      : children || <Outlet />}</SessionBoundary>;
}

export function CustomerWorkspace({ publicBrowsing = false }) {
  const auth = useAuth();
  if (import.meta.env.VITE_EXCLUSIVE_ROLES !== '1') return <Outlet />;
  const target = auth.status === 'authenticated' ? exclusiveWorkspacePath(auth.user) : null;
  const content = target ? <Navigate to={target} replace /> : <Outlet />;
  return publicBrowsing ? content : <SessionBoundary>{content}</SessionBoundary>;
}
