import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { notificationListResponse, notificationResponse } from '../../services/responseValidators';
import { Header, Footer } from '../facilities/PublicLayout';
import { useAuth } from '../auth/useAuth';
import { useOwnerRead } from '../owner/OwnerShared';
import './notifications.css';

const dateTime = value => new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));

export function NotificationCenter() {
  const auth = useAuth();
  const resource = useOwnerRead('/notifications?page=1&page_size=50', notificationListResponse, { cache:true });

  const lock=useRef(false), [busy,setBusy]=useState(false), [error,setError]=useState('');
  async function markRead(notification) {
    if (notification?.read_at || lock.current) return;
    lock.current=true;
    setBusy(true);
    setError('');
    try {
      await auth.request(notification ? '/notifications/'+notification.id+'/read' : '/notifications/read-all',{
        method:'PATCH',body:{},validate:notification ? notificationResponse : envelope =>
          Number.isSafeInteger(envelope?.data?.updated_count) && envelope.data.updated_count>=0
          && Object.keys(envelope.data).length===1 && Number.isFinite(Date.parse(envelope.meta?.server_time)),
      });
    } catch {
      setError('Chưa xác minh được kết quả cập nhật thông báo.');
    } finally {
      try { await resource.refresh(); } catch { /* Read error is shown by the resource. */ }
      lock.current=false;
      setBusy(false);
    }
  }

  const rows = resource.data?.data ?? [];
  return <><Header/><main className="nt-page">
    <header className="nt-heading"><div><h1>Thông báo của bạn</h1><p>Theo dõi cập nhật về các yêu cầu đặt sân và lịch chơi.</p></div>
      {rows.some(row=>!row.read_at) && <button className="nt-mark-all" type="button" disabled={busy} onClick={()=>void markRead()}>Đánh dấu tất cả đã đọc</button>}
    </header>
    {resource.loading && <section className="nt-state" role="status">Đang tải thông báo…</section>}
    {!resource.loading && resource.error && <section className="nt-state nt-error" role="alert"><strong>Chưa thể tải thông báo</strong><button type="button" onClick={resource.refresh}>Thử lại</button></section>}
    {!resource.loading && !resource.error && rows.length === 0 && <section className="nt-state"><strong>Chưa có thông báo</strong><span>Các cập nhật liên quan đến booking sẽ xuất hiện tại đây.</span></section>}
    {error && <p role="alert">{error}</p>}
    {rows.length > 0 && <ul className="nt-list" aria-label="Danh sách thông báo" aria-busy={busy}>{rows.map(row => <li key={row.id} className={row.read_at ? 'nt-item' : 'nt-item nt-unread'}>
      <div className="nt-copy"><span className="nt-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg></span><div><h2>{row.title}</h2>{row.message!==row.title&&<p>{row.message}</p>}<div className="nt-meta"><time dateTime={row.created_at}>{dateTime(row.created_at)}</time>{!row.read_at&&<span>Chưa đọc</span>}</div></div></div>
      <div className="nt-actions">{!row.read_at && <button type="button" disabled={busy} onClick={() => void markRead(row)}>Đánh dấu đã đọc</button>}{row.link && <Link to={row.link} onClick={() => markRead(row)}>Xem chi tiết</Link>}</div>
    </li>)}</ul>}
  </main><Footer/></>;
}
