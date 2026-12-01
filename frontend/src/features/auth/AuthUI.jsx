import { BrandMark } from '../../components/BrandMark';
import { useState } from 'react';
import { Link } from 'react-router';
const iconPaths = {
  customer: 'M20 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M15 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M17 11l2 2 4-4',
  owner: 'M5 5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z M9 7h.01M15 7h.01M9 11h.01M15 11h.01M10 21v-4h4v4',
  admin: 'M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11z M9 12l2 2 4-4',
  register: 'M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M2 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2 M20 8v6m-3-3h6',
  email: 'M2 4h20v16H2z M2 6l10 7L22 6',
  lock: 'M4 11h16v11H4z M8 11V7a4 4 0 0 1 8 0v4',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
};

export function AuthIcon({ name }) {
  return <svg className="auth-design-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={iconPaths[name]}/></svg>;
}

export function AuthLayout({ title, subtitle, children, brand = true, icon, className = '', redesign, eyebrow, strip, returnState }) {
  const recovery = redesign === 'recovery';
  if (redesign) return <main className={'auth-shell auth-design ' + className}>
    <div className="auth-court" aria-hidden="true"><svg viewBox="0 0 1150 720" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="75" y="60" width="1000" height="600" rx="8"/>
      <path d="M75 115h1000M75 605h1000M145 60v600M415 60v600M735 60v600M1005 60v600M75 360h340m320 0h340"/>
      <path d="M575 45v630" strokeDasharray="8 8"/>
    </svg></div>
    <div className="auth-design-content">
      {brand && <Link className="auth-brand" to="/login" state={returnState} aria-label="Cầu Lông ĐN – Chọn cổng đăng nhập"><span className="brand-icon"><BrandMark /></span><span>Cầu Lông <b>ĐN</b></span></Link>}
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-design-body">
          {redesign !== 'gateway' && !recovery && <Link className="auth-design-back" to="/login" state={returnState}>← Đổi cổng đăng nhập</Link>}
          <header className={redesign === 'gateway' || recovery ? 'auth-gateway-head' : 'auth-form-heading'}>
            {icon && <div className={'state-icon ' + icon} aria-hidden="true">{icon === 'success' ? '✓' : '✉'}</div>}
            {redesign !== 'gateway' && !recovery && <span className={'auth-mark auth-mark-' + redesign}><AuthIcon name={redesign}/></span>}
            <div>{eyebrow && <div className="auth-eyebrow">{eyebrow}</div>}<h1 id="auth-title">{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
          </header>
          {children}
        </div>
        {strip && <div className="auth-design-strip">{strip}</div>}
      </section>
      <Link className="auth-design-home" to="/">← Quay lại Trang chủ</Link>
    </div>
    <footer className="auth-design-credit">Cầu Lông ĐN • Hệ thống tìm lịch &amp; kết nối đặt sân cầu lông tại Đà Nẵng</footer>
  </main>;
  return <main className={'auth-shell ' + className}>
    {brand && <div className="auth-brand" aria-label="Cầu Lông ĐN"><span className="brand-icon" aria-hidden="true"><BrandMark /></span><span>Cầu Lông <b>ĐN</b></span></div>}
    <section className="auth-card" aria-labelledby="auth-title">
      {icon && <div className={'state-icon ' + icon} aria-hidden="true">{icon === 'success' ? '✓' : '✉'}</div>}
      <header><h1 id="auth-title">{title}</h1>{subtitle && <p>{subtitle}</p>}</header>
      {children}
    </section>
  </main>;
}
export function Field({ name, label, value, onChange, error, password = false, autoComplete, placeholder, disabled, inputIcon, labelAction, hintId }) {
  const [visible, setVisible] = useState(false);
  return <div className="auth-field">
    {labelAction ? <div className="auth-field-head"><label htmlFor={name}>{label}</label>{labelAction}</div> : <label htmlFor={name}>{label}</label>}
    <div className={'input-wrap' + (inputIcon ? ' auth-with-icon' : '')}>
      {inputIcon && <AuthIcon name={inputIcon}/>}
      <input id={name} name={name} type={password && !visible ? 'password' : 'text'}
        inputMode={name === 'email' ? 'email' : undefined} autoCapitalize={name === 'email' ? 'none' : undefined}
        autoComplete={autoComplete} spellCheck={false} value={value} onChange={onChange}
        placeholder={placeholder} disabled={disabled} aria-invalid={!!error} aria-describedby={[error && name + '-error', hintId].filter(Boolean).join(' ') || undefined} />
      {password && <button className="visibility" type="button" onClick={() => setVisible(v => !v)} aria-label={(visible ? 'Ẩn ' : 'Hiện ') + label.toLowerCase()} aria-pressed={visible} aria-controls={name} disabled={disabled}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>{visible && <path d="m3 3 18 18"/>}</svg>
      </button>}
    </div>
    {error && <p className="field-error" id={name + '-error'}>{error}</p>}
  </div>;
}
export const Notice = ({ children, success = false }) => children ? <p className={'notice ' + (success ? 'positive' : '')} role={success ? 'status' : 'alert'}>{children}</p> : null;
export const BackToLogin = () => <Link className="back-link" to="/login">← Quay lại đăng nhập</Link>;
