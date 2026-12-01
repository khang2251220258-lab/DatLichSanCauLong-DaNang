import { useRef, useState } from 'react';
import { AccessibleModal } from '../../components/AccessibleModal';
import { ownerError, useOwnerApi, useOwnerRead } from './OwnerShared';

const iso = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const id = value => typeof value === 'string' && /^[1-9]\d*$/.test(value);
const block = data => data && Object.keys(data).length === 4 && id(data.id) && iso(data.start_at) &&
  iso(data.end_at) && data.start_at < data.end_at && typeof data.reason === 'string';
const list = response => iso(response?.meta?.server_time) && Array.isArray(response.data) && response.data.every(block);
const format = new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short',timeStyle:'short'});
const localDate = value => /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value) ? new Date(value + ':00+07:00') : new Date(NaN);

export function OwnerCourtBlocks({courtId}) {
  const {request} = useOwnerApi();
  const path = '/owner/courts/'+encodeURIComponent(courtId)+'/blocks';
  const read = useOwnerRead(path,list,{syncOnFocus:true});
  const [pending,setPending] = useState(null), [busy,setBusy] = useState(false), [message,setMessage] = useState('');
  const [needsRefresh,setNeedsRefresh] = useState(false);
  const lock = useRef(false);
  function prepare(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const start = localDate(fields.get('start_at')), end = localDate(fields.get('end_at'));
    const reason = fields.get('reason').trim();
    if (!(start < end) || start <= new Date() || !reason || [...reason].length > 500) {
      setMessage('Chọn khoảng giờ hợp lệ trong tương lai và nhập lý do.');
      return;
    }
    setMessage('');
    setPending({body:{start_at:start.toISOString(),end_at:end.toISOString(),reason}});
  }
  async function refresh() {
    try { await read.refresh(); setNeedsRefresh(false); }
    catch { setNeedsRefresh(true); }
  }
  async function confirm() {
    if (lock.current || !pending) return;
    lock.current=true;
    setBusy(true);
    setMessage('');
    try {
      await request(pending.id ? path+'/'+pending.id : path,{
        method:pending.id ? 'DELETE' : 'POST',
        ...(pending.body ? {body:pending.body} : {}),
        validate:response => iso(response?.meta?.server_time) && (pending.id
          ? response.data?.id === pending.id && response.data?.deleted === true
          : block(response.data)),
      });
    } catch (error) {
      setMessage(error?.code === 'COURT_BLOCK_CONFLICT'
        ? 'Khung giờ giao với lịch đặt sân đang được bảo vệ.'
        : !error?.status || error.status >= 500
          ? 'Chưa xác minh được kết quả thao tác. Hãy kiểm tra lại danh sách trước khi thử lại.'
          : ownerError(error));
    } finally {
      setPending(null);
      await refresh();
      lock.current=false;
      setBusy(false);
    }
  }
  const disabled=busy || needsRefresh || read.loading || Boolean(read.error);
  return <section className="om-card" aria-label="Quản lý thời gian chặn sân">
    <h2>Khung giờ chặn sân</h2>
    <p>Thời gian theo giờ Việt Nam.</p>
    {read.loading && <p role="status">Đang tải khung giờ…</p>}
    {(read.error || needsRefresh) && <button type="button" disabled={busy} onClick={refresh}>Tải lại khung giờ</button>}
    {message && <p role="alert">{message}</p>}
    {read.data?.data.length === 0 && <p>Chưa có khung giờ chặn sắp tới.</p>}
    <ul>{read.data?.data.map(item=><li key={item.id}>
      <span>{format.format(new Date(item.start_at))} – {format.format(new Date(item.end_at))} · {item.reason}</span>{' '}
      <button type="button" disabled={disabled} onClick={()=>setPending({id:item.id})}>Gỡ chặn</button>
    </li>)}</ul>
    <form className="om-form single" onSubmit={prepare}>
      <label>Bắt đầu<input type="datetime-local" name="start_at" required /></label>
      <label>Kết thúc<input type="datetime-local" name="end_at" required /></label>
      <label>Lý do<input name="reason" maxLength={500} required /></label>
      <button className="om-primary" disabled={disabled}>Chặn sân</button>
    </form>
    {pending && <AccessibleModal title={pending.id ? 'Gỡ chặn khung giờ?' : 'Chặn khung giờ này?'} busy={busy} onClose={()=>setPending(null)}>
      <button type="button" disabled={busy} onClick={()=>setPending(null)}>Hủy</button>
      <button type="button" disabled={busy} onClick={confirm}>Xác nhận</button>
    </AccessibleModal>}
  </section>;
}