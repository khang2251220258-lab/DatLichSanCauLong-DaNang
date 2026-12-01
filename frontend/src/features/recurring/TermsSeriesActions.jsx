import { useRef, useState } from 'react';
import { AccessibleModal } from '../../components/AccessibleModal';
import { errorMessage } from '../../services/api';
import { ownerTermsSeriesCancellationResponse, ownerSeriesActionResponse } from '../../services/responseValidators';
import { useAuth } from '../auth/useAuth';

export function TermsSeriesActions({series, owner, serverTime, refresh, onOwnerAction, children}) {
  const auth = useAuth(), lock = useRef(false);
  const [target,setTarget] = useState(null), [reason,setReason] = useState(''), [busy,setBusy] = useState(false);
  const [error,setError] = useState(''), [summary,setSummary] = useState(null), [blocked,setBlocked] = useState(false);
  const eligible = series.status === 'CONFIRMED'
    ? series.occurrences.filter(row => row.status === 'CONFIRMED' && Date.parse(row.start_at) > Date.parse(serverTime)) : [];
  function open(value) { setTarget(value); setReason(''); setError(''); setSummary(null); }
  async function synchronize() {
    try { const result = await refresh(); setBlocked(!result?.verified); }
    catch { setBlocked(true); }
  }
  async function submit() {
    if (lock.current || blocked || !target || !reason.trim()
      || (owner && !eligible.some(row => target === 'all' || String(row.booking_id) === target))) return;
    lock.current = true; setBusy(true); setError('');
    const root = (owner ? '/owner' : '') + '/booking-series/' + series.id;
    const suffix = !owner ? '/cancel' : target === 'all' ? '/terms/cancel' : '/occurrences/' + target + '/terms/cancel';
    try {
      const result = await auth.request(root + suffix, {method:'POST',body:{reason:reason.trim()},
        validate:owner ? ownerTermsSeriesCancellationResponse(series.id) : ownerSeriesActionResponse('CANCELLED')});
      setTarget(null);
      if (owner) setSummary(result.data);
      await synchronize();
    } catch (cause) {
      setError(errorMessage(cause));
      if (!cause?.status || cause.status === 409 || cause.status >= 500 || cause.code === 'INVALID_RESPONSE') {
        setTarget(null);
        await synchronize();
      }
    } finally { lock.current = false; setBusy(false); }
  }
  const panel = <section className="rc-card">
    <h2>Điều khoản đã chấp nhận</h2><p>{series.accepted_terms.text}</p>
    <p>Điện thoại: {series.contact.phone}{series.contact.zalo && <> · Zalo: {series.contact.zalo}</>}</p>
    {series.cancellation_reason && <p>Lý do hủy: {series.cancellation_reason}</p>}
    {summary && <p role="status">Đã hủy {summary.cancelled_count} buổi. Giữ nguyên {summary.preserved_count} buổi.</p>}
    {error && <p role="alert">{error}</p>}
    {blocked && <button type="button" disabled={busy} onClick={synchronize}>Tải lại trạng thái</button>}
    {!blocked && !busy && series.status === 'PENDING_CONFIRMATION' && (owner
      ? <><button type="button" onClick={()=>onOwnerAction('confirm')}>Xác nhận</button><button type="button" onClick={()=>onOwnerAction('reject')}>Từ chối</button></>
      : <button type="button" onClick={()=>open('all')}>Hủy lịch cố định</button>)}
    {!blocked && !busy && owner && eligible.length > 0 && <button type="button" onClick={()=>open('all')}>Hủy tất cả buổi đủ điều kiện</button>}
    {target && <AccessibleModal title={owner?'Xác nhận hủy lịch':'Xác nhận hủy lịch cố định'} description={owner?'Chỉ hủy buổi đã xác nhận chưa bắt đầu và đủ điều kiện.':'Hủy toàn bộ lịch cố định sẽ giải phóng các khung giờ đã giữ.'}
      busy={busy} onClose={()=>setTarget(null)} backdropClass="ow-modal-back" className={owner?'ow-modal':'ow-modal rc-customer-series-cancel'}>
      <label>Lý do hủy<textarea value={reason} maxLength={500} onChange={event=>setReason(event.target.value)}/></label>
      {owner ? <button type="button" disabled={busy||!reason.trim()} onClick={submit}>{busy?'Đang hủy…':'Xác nhận hủy'}</button>
        : <div className="rc-customer-series-cancel-actions">
          <button type="button" disabled={busy} onClick={()=>setTarget(null)}>Quay lại</button>
          <button type="button" className="rc-customer-series-cancel-submit" disabled={busy||!reason.trim()} onClick={submit}>{busy?'Đang hủy…':'Xác nhận hủy'}</button>
        </div>}
    </AccessibleModal>}
  </section>;
  return children(panel, row => !blocked && !busy && owner && eligible.includes(row)
    ? <button type="button" className="rc-cancel-occurrence" onClick={()=>open(String(row.booking_id))}>Hủy buổi {new Date(row.start_at).toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})}</button>
    : null);
}
