import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { api, errorMessage } from '../../services/api';
import { useAuth } from './useAuth';
import { AuthIcon, AuthLayout, BackToLogin, Field, Notice } from './AuthUI';
import { passwordHint, validateFields } from './validation';
import { authResponse } from '../../services/responseValidators';
import { authorizedReturnPath } from './returnPath';

const googleMessages = {
  google_cancelled: 'Bạn đã hủy đăng nhập bằng Google.',
  account_exists: 'Email này đã được đăng ký. Vui lòng đăng nhập bằng phương thức hiện có.',
  account_inactive: 'Tài khoản đang bị khóa.',
  google_failed: 'Không thể hoàn tất đăng nhập bằng Google. Vui lòng thử lại.',
};

function GoogleLogin() {
  const [navigating, setNavigating] = useState(false);
  const base = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '');
  const href = base ? `${base}/auth/google` : undefined;
  const begin = event => {
    if (!href || navigating) { event.preventDefault(); return; }
    setNavigating(true);
  };
  return <div className="google-login">
    <div className="google-separator" aria-hidden="true"><span/>Hoặc<span/></div>
    <a className="google-button" href={href} onClick={begin} aria-disabled={!href || navigating}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285f4" d="M21.35 12.23c0-.71-.06-1.4-.19-2.05H12v3.88h5.24a4.48 4.48 0 0 1-1.94 2.94v2.52h3.15c1.84-1.7 2.9-4.2 2.9-7.29Z"/><path fill="#34a853" d="M12 21.75c2.62 0 4.82-.87 6.43-2.36l-3.15-2.52c-.87.59-1.99.94-3.28.94-2.52 0-4.66-1.7-5.42-3.99H3.34v2.6A9.72 9.72 0 0 0 12 21.75Z"/><path fill="#fbbc05" d="M6.58 13.82A5.86 5.86 0 0 1 6.28 12c0-.63.11-1.24.3-1.82v-2.6H3.34A9.75 9.75 0 0 0 2.25 12c0 1.57.38 3.06 1.09 4.42l3.24-2.6Z"/><path fill="#ea4335" d="M12 6.19c1.43 0 2.71.49 3.72 1.45l2.79-2.79C16.81 3.26 14.62 2.25 12 2.25a9.72 9.72 0 0 0-8.66 5.33l3.24 2.6C7.34 7.89 9.48 6.19 12 6.19Z"/></svg>
      {navigating ? 'Đang chuyển đến Google…' : 'Tiếp tục với Google'}
    </a>
  </div>;
}

function useForm(mode, action) {
  const [values, setValues] = useState({ email: '', password: '', full_name: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const active = useRef(null);
  useEffect(() => () => active.current?.abort(), []);
  const change = event => {
    const { name, value } = event.target;
    setValues(previous => ({ ...previous, [name]: value }));
    setErrors(previous => ({ ...previous, [name]: undefined }));
    setError('');
  };
  const submit = async event => {
    event.preventDefault();
    if (active.current) return;
    const nextErrors = validateFields(values, mode);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      event.currentTarget.querySelector('[name="' + Object.keys(nextErrors)[0] + '"]')?.focus();
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setPending(true); setError('');
    try { await action(values, controller.signal); }
    catch (failure) { if (!controller.signal.aborted) setError(errorMessage(failure)); }
    finally {
      active.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  };
  const field = name => ({ name, value: values[name], onChange: change, error: errors[name], disabled: pending });
  return { field, submit, pending, error };
}
function Submit({ pending, children, arrow = false }) {
  return <button className="primary" type="submit" disabled={pending}>{pending ? 'Đang xử lý…' : children}{arrow && !pending && <AuthIcon name="arrow"/>}</button>;
}
const portalLabels = { customer:'Cổng khách hàng', owner:'Cổng chủ sân', admin:'Cổng quản trị' };
const gatewayRoles = [
  ['customer', 'Khách hàng', 'Người chơi', 'Tìm kiếm sân trống tại Đà Nẵng, đặt lịch lẻ hoặc cố định và quản lý lịch hẹn.'],
  ['owner', 'Chủ sân', 'Quản lý cơ sở', 'Quản lý cụm sân, cập nhật bảng giá, duyệt yêu cầu đặt sân và theo dõi lịch vận hành.'],
];

export function LoginGateway() {
  const { state, search } = useLocation();
  const googleCode = new URLSearchParams(search).get('google');
  const googleNotice = Object.hasOwn(googleMessages, googleCode) ? googleMessages[googleCode] : '';
  return <AuthLayout redesign="gateway" title="Chọn cổng đăng nhập"
    subtitle="Vui lòng chọn vai trò của bạn để tiếp tục truy cập hệ thống đặt sân cầu lông tại Đà Nẵng."
    strip={<><span>Chưa có tài khoản đặt sân?</span><Link to="/register" state={state?.from ? {from:state.from} : null}>Đăng ký khách hàng <span aria-hidden="true">→</span></Link></>}>
    {googleNotice && <Notice>{googleNotice}</Notice>}
    <nav className="auth-roles" aria-label="Cổng đăng nhập">
      {gatewayRoles.map(([role, title, tag, description]) => <Link key={role} className="auth-role"
        to={'/' + role + '/login' + (role === 'customer' && googleNotice ? '?google=' + googleCode : '')}
        replace={role === 'customer' && Boolean(state?.from)}
        state={role === 'customer' ? state : null} aria-labelledby={'auth-role-' + role} aria-describedby={'auth-description-' + role}>
        <span className={'auth-mark auth-mark-' + role}><AuthIcon name={role}/></span>
        <span className="auth-role-copy"><span className="auth-role-title"><span id={'auth-role-' + role}>{title}</span><span className="auth-role-tag">{tag}</span></span>
          <span className="auth-role-description" id={'auth-description-' + role}>{description}</span></span>
        <span className="auth-role-arrow"><AuthIcon name="arrow"/></span>
      </Link>)}
    </nav>
  </AuthLayout>;
}
export function LoginPage({portal='customer'} = {}) {
  const auth = useAuth(), navigate = useNavigate(), location = useLocation();
  const [requestedDestination] = useState(location.state?.from);
  const [registered] = useState(location.state?.registered === true);
  const [passwordNotice] = useState(location.state?.passwordChanged ? 'Đổi mật khẩu thành công. Vui lòng đăng nhập lại.' : location.state?.passwordChangeUnknown ? 'Không thể xác minh kết quả đổi mật khẩu. Hãy thử đăng nhập lại bằng mật khẩu mới.' : '');
  const [googleNotice] = useState(() => googleMessages[new URLSearchParams(location.search).get('google')] || '');
  useEffect(() => {
    if (location.state?.registered || location.state?.passwordChanged || location.state?.passwordChangeUnknown || location.search) navigate(location.pathname, { replace: true, state: requestedDestination ? {from:requestedDestination} : null });
  }, [location.state, location.search, location.pathname, navigate, requestedDestination]);
  const form = useForm('login', async (values, signal) => {
    await api(location.pathname==='/login'?'/auth/login':'/auth/'+portal+'/login', { method: 'POST', body: { email: values.email.trim().toLowerCase(), password: values.password }, signal, validate:authResponse });
    if (signal.aborted) return;
    const session = await auth.confirmLogin(signal);
    if (signal.aborted) return;
    if (session.status !== 'authenticated') throw session.error || new Error('SESSION_NOT_ESTABLISHED');
    const destination = portal==='owner'?'/owner':portal==='admin'?'/admin':authorizedReturnPath(auth.hasLogoutIntent() ? undefined : requestedDestination, session.user);
    auth.consumeLogoutIntent();
    navigate(destination, { replace: true, state: null });
  });
  const returnState = requestedDestination ? { from:requestedDestination } : null;
  return <AuthLayout redesign={portal} eyebrow={portalLabels[portal]} title="Đăng nhập" returnState={returnState}
    strip={portal==='customer' && <><span>Chưa có tài khoản?</span><Link to="/register" state={returnState}>Đăng ký ngay</Link></>}>
    <Notice success>{registered ? 'Đăng ký thành công. Vui lòng đăng nhập.' : ''}</Notice>
    <Notice success={Boolean(location.state?.passwordChanged)}>{passwordNotice}</Notice>
    <form onSubmit={form.submit} noValidate aria-busy={form.pending}>
      <Field {...form.field('email')} label="Email" autoComplete="username" placeholder="email@example.com" inputIcon="email" />
      <Field {...form.field('password')} label="Mật khẩu" password autoComplete="current-password" placeholder="Nhập mật khẩu" inputIcon="lock"
        labelAction={<Link to="/forgot-password">Quên mật khẩu?</Link>} />
      {portal==='admin' && <p className="auth-admin-note"><AuthIcon name="admin"/>Chỉ dành cho tài khoản có quyền quản trị hệ thống.</p>}
      <Notice>{form.error}</Notice><Submit pending={form.pending} arrow>Đăng nhập</Submit>
    </form>
    <Notice>{googleNotice}</Notice>
    {portal==='customer'&&<GoogleLogin />}
    {location.pathname==='/login'&&<nav aria-label="Cổng đăng nhập"><Link to="/customer/login" state={location.state}>Khách hàng</Link> · <Link to="/owner/login">Chủ sân</Link></nav>}
  </AuthLayout>;
}
export function RegisterPage() {
  const navigate = useNavigate(), location=useLocation();
  const [requestedDestination]=useState(location.state?.from);
  const form = useForm('register', async (values, signal) => {
    await api('/auth/register', { method: 'POST', body: { full_name: values.full_name.trim(), email: values.email.trim().toLowerCase(), password: values.password }, signal });
    if (!signal.aborted) navigate('/login', { replace: true, state: { registered: true, ...(requestedDestination?{from:requestedDestination}:{}) } });
  });
  const returnState = requestedDestination ? { from:requestedDestination } : null;
  return <AuthLayout redesign="register" eyebrow="Khách hàng" title="Tạo tài khoản" returnState={returnState}
    strip={<><span>Đã có tài khoản?</span><Link to="/login" state={returnState}>Đăng nhập</Link></>}>
    <form onSubmit={form.submit} noValidate aria-busy={form.pending}>
      <Field {...form.field('full_name')} label="Họ và tên" autoComplete="name" placeholder="Nguyễn Văn A" />
      <Field {...form.field('email')} label="Email" autoComplete="email" placeholder="email@example.com" />
      <Field {...form.field('password')} label="Mật khẩu" password autoComplete="new-password" placeholder="Nhập mật khẩu" inputIcon="lock" hintId="register-password-hint" />
      <p className="password-hint" id="register-password-hint">{passwordHint}</p>
      <Notice>{form.error}</Notice><Submit pending={form.pending} arrow>Tạo tài khoản</Submit>
    </form>
  </AuthLayout>;
}
export function ForgotPage() {
  const [sent, setSent] = useState(false);
  const form = useForm('forgot', async (values, signal) => {
    await api('/auth/forgot-password', { method: 'POST', body: { email: values.email.trim().toLowerCase() }, signal });
    if (!signal.aborted) setSent(true);
  });
  if (sent) return <AuthLayout redesign="recovery" title="Đã nhận yêu cầu!" brand={false} icon="mail" className="sent-state"
    subtitle="Nếu tài khoản đủ điều kiện, hướng dẫn đặt lại mật khẩu sẽ được gửi đến email của bạn."><BackToLogin /></AuthLayout>;
  return <AuthLayout redesign="recovery" title="Quên mật khẩu" subtitle="Nhập email để nhận link đặt lại mật khẩu">
    <form onSubmit={form.submit} noValidate aria-busy={form.pending}>
      <Field {...form.field('email')} label="Email" autoComplete="email" placeholder="email@example.com" />
      <Notice>{form.error}</Notice><Submit pending={form.pending}>Gửi link đặt lại</Submit>
    </form><BackToLogin />
  </AuthLayout>;
}
export function ResetPage({ tokenVault }) {
  const token = useRef(tokenVault.read());
  const [invalid, setInvalid] = useState(() => !tokenVault.read());
  const [success, setSuccess] = useState(false);
  const auth = useAuth();
  useEffect(() => { tokenVault.clear(); }, [tokenVault]);
  const form = useForm('reset', async (values, signal) => {
    try {
      await api('/auth/reset-password', { method: 'POST', body: { token: token.current, new_password: values.password }, signal });
      token.current = null;
      if (signal.aborted) return;
      auth.clearSession(); setSuccess(true);
    } catch (error) {
      if (error.code === 'INVALID_RESET_TOKEN') {
        token.current = null;
        if (!signal.aborted) setInvalid(true);
      }
      throw error;
    }
  });
  if (success) return <AuthLayout redesign="recovery" title="Đặt lại mật khẩu thành công!" subtitle="Bạn có thể đăng nhập bằng mật khẩu mới." icon="success" className="success-state">
    <Link className="primary" to="/login">Đăng nhập ngay</Link>
  </AuthLayout>;
  return <AuthLayout redesign="recovery" title="Đặt lại mật khẩu" subtitle="Nhập mật khẩu mới cho tài khoản của bạn">
    {invalid ? <><Notice>Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn. Vui lòng yêu cầu liên kết mới.</Notice><Link className="primary" to="/forgot-password">Yêu cầu liên kết mới</Link><BackToLogin /></>
      : <form onSubmit={form.submit} noValidate aria-busy={form.pending}>
        <Field {...form.field('password')} label="Mật khẩu mới" password autoComplete="new-password" placeholder="Nhập mật khẩu mới" />
        <Field {...form.field('confirm')} label="Xác nhận mật khẩu" password autoComplete="new-password" placeholder="Nhập lại mật khẩu" />
        <p className="password-hint">{passwordHint}</p>
        <Notice>{form.error}</Notice><Submit pending={form.pending}>Đặt lại mật khẩu</Submit>
      </form>}
  </AuthLayout>;
}
