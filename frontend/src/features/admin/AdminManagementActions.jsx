import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../auth/useAuth';
import districts from '../../generated/districts.json';
import { adminFacilityMutationResponse, adminUserDetailResponse } from '../../services/responseValidators';

export const adminManagementEnabled = import.meta.env.VITE_EXCLUSIVE_ROLES === '1';

function useAdminWrite() {
  const { request } = useAuth();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function write(path, options, onSuccess, refresh) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage('');
    try {
      const result = await request(path, options);
      await onSuccess(result.data);
    } catch (error) {
      if (!error.status || error.status >= 500 || error.code === 'INVALID_RESPONSE') {
        try { await refresh?.(); } catch { /* Preserve the unresolved result. */ }
        setMessage('Chưa xác minh được kết quả. Hãy kiểm tra dữ liệu mới nhất trước khi thao tác lại.');
      } else if (options.method === 'DELETE' && error.code === 'ACCOUNT_HAS_DEPENDENCIES') {
        setMessage('Không thể xóa tài khoản vì còn dữ liệu liên quan trong hệ thống.');
      } else {
        setMessage(error.message || 'Không thể thực hiện thao tác.');
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { write, busy, message };
}

export function AdminCreateForm({ facility, refresh }) {
  const action = useAdminWrite();
  const navigate = useNavigate();
  const path = facility ? '/admin/facilities' : '/admin/users';
  function submit(event) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    void action.write(path, {
      method:'POST', body, validate:facility ? adminFacilityMutationResponse('DRAFT') : envelope =>
        adminUserDetailResponse()(envelope) && envelope.data.capabilities.join(',') === body.role,
    }, data => navigate(path + '/' + data.id), refresh);
  }
  return <details className={facility ? 'aui-facility-create' : undefined}><summary>{facility ? 'Tạo và gán cơ sở' : 'Tạo tài khoản Customer/Owner'}</summary>
    <form onSubmit={submit}>
      <label>{facility ? 'Tên cơ sở' : 'Họ và tên'} <input name={facility ? 'name' : 'full_name'} required /></label>
      {facility ? <>
        <label>ID tài khoản chủ sân <input name="owner_id" inputMode="numeric" pattern="[1-9][0-9]*" title="Nhập ID tài khoản chủ sân là số nguyên dương." required /></label>
        <label>Địa chỉ <input name="address" required /></label>
        <label>Khu vực <select name="district" required defaultValue=""><option value="">Chọn khu vực</option>{districts.map(d => <option key={d}>{d}</option>)}</select></label>
        <label>Điện thoại <input name="phone" type="tel" required /></label>
        <label>Giờ mở cửa <input name="opening_time" type="time" step="1800" required /></label>
        <label>Giờ đóng cửa <input name="closing_time" type="time" step="1800" required /></label>
      </> : <>
        <label>Vai trò <select name="role" defaultValue="CUSTOMER"><option value="CUSTOMER">Customer</option><option value="OWNER">Owner</option></select></label>
        <label>Email <input name="email" type="email" required /></label>
        <label>Mật khẩu ban đầu <input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
      </>}
      <div className="aui-create-actions">
      <button disabled={action.busy}>{action.busy ? 'Đang xử lý…' : facility ? 'Tạo cơ sở' : 'Tạo tài khoản'}</button>
      <button type="button" className="aui-user-create-cancel" disabled={action.busy} onClick={event => {
        const details = event.currentTarget.closest('details');
        details.open = false;
        details.querySelector('summary').focus();
      }}>Hủy</button>
      </div>
      {action.message && <p role="alert">{action.message}</p>}
    </form>
  </details>;
}

export function AdminAccountActions({ user, refresh }) {
  const action = useAdminWrite();
  const navigate = useNavigate();
  const path = '/admin/users/' + user.id;
  const [pending, setPending] = useState(null);
  const refreshAndClose = async () => { setPending(null); await refresh(); };
  const labels = { lock:'Khóa tài khoản', unlock:'Mở khóa tài khoản', revoke:'Thu hồi phiên', delete:'Xóa tài khoản' };
  const receipt = key => result => result?.data?.id === user.id && result.data[key] === true;
  return <>
    <section className="aui-panel aui-user-action-panel"><h2>Chỉnh sửa hồ sơ</h2>
    <form key={user.full_name} onSubmit={event => {
      event.preventDefault();
      const body = Object.fromEntries(new FormData(event.currentTarget));
      void action.write(path, {method:'PATCH',body,validate:adminUserDetailResponse(user.id)}, refreshAndClose, refresh);
    }}><label>Họ và tên <input name="full_name" required maxLength={150} defaultValue={user.full_name} /></label>
      <button className="aui-account-primary" disabled={action.busy || Boolean(pending)}>{action.busy && !pending ? 'Đang lưu…' : 'Lưu tên'}</button></form>
    </section>
    <section className="aui-panel aui-user-action-panel"><h2>Quản lý tài khoản</h2>
    <div className="aui-account-buttons">
    {[user.status === 'LOCKED' ? 'unlock' : 'lock','revoke','delete'].map(key =>
      <button key={key} className={key === 'lock' || key === 'delete' ? 'aui-account-danger' : undefined} type="button" disabled={action.busy || Boolean(pending)} onClick={() => setPending(key)}>{labels[key]}</button>)}
    </div>
    {pending && <form className="aui-account-confirmation" aria-label="Xác nhận thao tác" onSubmit={event => {
      event.preventDefault();
      const body = Object.fromEntries(new FormData(event.currentTarget));
      const removing = pending === 'delete';
      void action.write(removing ? path : path + '/' + pending, {
        method:removing ? 'DELETE' : 'POST', ...(removing ? {} : {body}),
        validate:removing ? receipt('deleted') : pending === 'revoke' ? receipt('revoked') : adminUserDetailResponse(user.id),
      }, removing ? () => navigate('/admin/users') : refreshAndClose, refresh);
    }}>
      <h3>{labels[pending]}?</h3>
      {pending === 'lock' && <label>Lý do <textarea name="reason" required maxLength={500} /></label>}
      <div className="aui-account-buttons"><button className={pending === 'lock' || pending === 'delete' ? 'aui-account-danger' : 'aui-account-primary'} disabled={action.busy}>{action.busy ? 'Đang xử lý…' : 'Xác nhận'}</button>
      <button type="button" disabled={action.busy} onClick={() => setPending(null)}>Hủy</button></div>
    </form>}
    {action.message && <p role="alert">{action.message}</p>}
    </section>
  </>;
}
