import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { AccessibleModal } from '../../components/AccessibleModal';
import { bookingDetailResponse, customerDirectPendingCancellationResponse } from '../../services/responseValidators';
import { useAuth } from '../auth/useAuth';
import { Header, Footer } from '../facilities/PublicLayout';
import { localTime, money } from '../facilities/detailRules';
import { bookingLabels, dayLabel, stampLabel } from './rules';
import '../facilities/facilities.css';
import './bookings.css';

export function BookingLayout({ children, confirmation = false }) {
  return <div className={confirmation ? 'fl-page booking-confirm-page' : 'fl-page'}><Header/><main className="fl-main bk-main">{children}</main><Footer/></div>;
}
export function StatusBadge({ status }) {
  return <span className={'bk-badge bk-status-' + status}>{bookingLabels[status] || 'Chưa xác định'}</span>;
}
export function BookingInfo({ booking, slots, confirming = false }) {
  const [copied,setCopied]=useState('');
  const durationMinutes=Math.max(0,(Date.parse(booking.end_at)-Date.parse(booking.start_at))/60000);
  const duration=durationMinutes<60?`${durationMinutes} phút`:durationMinutes%60===0?`${durationMinutes/60} giờ`:`${Math.floor(durationMinutes/60)} giờ ${durationMinutes%60} phút`;
  return <div className="bk-info"><section className="bk-panel bk-snapshot"><div className="bk-section-kicker">Thông tin đặt sân</div>
    <div className="bk-place"><span aria-hidden="true">⌖</span><div><h2>{booking.facility_name_snapshot}</h2><p>{booking.facility_address_snapshot}</p></div></div>
    <dl className="bk-facts"><div><dt>Sân con</dt><dd>{booking.court_name_snapshot}</dd></div><div><dt>Ngày chơi</dt><dd>{dayLabel(booking.start_at)}</dd></div><div><dt>Bắt đầu</dt><dd>{localTime(booking.start_at)}</dd></div><div><dt>Kết thúc</dt><dd>{localTime(booking.end_at)}</dd></div><div><dt>Thời lượng</dt><dd>{duration}</dd></div></dl>
  </section><section className="bk-panel bk-slot-panel"><div className="bk-section-heading"><h2>{confirming ? 'Các khung giờ đã chọn' : 'Chi tiết khung giờ'}</h2><small>Mỗi slot 30 phút</small></div>
    <ul className="bk-slots">{slots.map(s=><li key={s.start_at}><span><i aria-hidden="true">◷ </i>{localTime(s.start_at)} – {localTime(s.end_at)}</span><strong>{money(s.slot_amount)}</strong></li>)}</ul>
  </section>{booking.booking_contract!=='TERMS_V2'&&booking.booking_flow_variant==='DIRECT_OWNER_CONTACT'&&<section className="bk-panel bk-direct-contact"><div className="bk-section-kicker">Liên hệ chủ sân</div><h2>Trao đổi tiền cọc trực tiếp</h2><p>Chủ sân chỉ xác nhận booking sau khi kiểm tra tiền thực nhận.</p><dl><div><dt>Số điện thoại</dt><dd>{booking.facility_contact.phone}</dd></div><div><dt>Zalo</dt><dd>{booking.facility_contact.zalo}</dd></div><div><dt>Mã booking</dt><dd>#{booking.id}</dd></div></dl><div className="bk-contact-actions"><a className="bk-button" href={'tel:'+booking.facility_contact.phone}>Gọi chủ sân</a><a className="bk-button" href={'https://zalo.me/'+booking.facility_contact.zalo.replace(/^\+/,'')} target="_blank" rel="noreferrer">Mở Zalo</a><button className="bk-button" onClick={async()=>{await navigator.clipboard.writeText(booking.facility_contact.phone);setCopied('Đã sao chép số điện thoại');}}>Sao chép số</button><button className="bk-button" onClick={async()=>{await navigator.clipboard.writeText(String(booking.id));setCopied('Đã sao chép mã booking');}}>Sao chép mã</button></div><p role="status" aria-live="polite">{copied}</p></section>}{booking.booking_contract!=='TERMS_V2'&&booking.booking_flow_variant==='DIRECT_OWNER_CONTACT'&&booking.status==='PENDING_CONFIRMATION'&&<DirectPendingCancellation booking={booking}/>}</div>;
}

function DirectPendingCancellation({booking}){
  const auth=useAuth(),mutationLock=useRef(false),[open,setOpen]=useState(false),[busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false),[message,setMessage]=useState(''),[reason,setReason]=useState(''),[transfer,setTransfer]=useState('');
  const trimmedReason=reason.trim(),reasonValid=[...trimmedReason].length>0&&[...trimmedReason].length<=500,transferValid=['NOT_TRANSFERRED','TRANSFERRED_UNCONFIRMED'].includes(transfer);
  async function recover(){
    try{
      const current=await auth.request(`/bookings/${encodeURIComponent(booking.id)}`,{validate:value=>bookingDetailResponse(value)&&String(value.data.id)===String(booking.id)});
      if(current.data.status==='CANCELLED'){window.location.reload();return;}
      setMessage('Booking hiện vẫn chưa được xác minh là đã hủy. Không gửi lại yêu cầu; hãy kiểm tra lại trạng thái.');
    }catch{setMessage('Kết quả yêu cầu chưa rõ và chưa thể xác minh trạng thái mới nhất. Không gửi lại yêu cầu.');}
  }
  async function cancel(){
    if(mutationLock.current||busy||uncertain||!reasonValid||!transferValid)return;
    mutationLock.current=true;setBusy(true);setMessage('');
    try{
      await auth.request(`/bookings/${encodeURIComponent(booking.id)}/cancel`,{method:'POST',body:{reason:trimmedReason,deposit_transfer_status:transfer},validate:customerDirectPendingCancellationResponse(booking.id,transfer)});
      window.location.reload();
    }catch(error){
      setOpen(false);
      if(error.status===409||error.status===0||error.status>=500){setUncertain(true);await recover();}
      else setMessage(error.message||'Không thể hủy booking.');
    }finally{mutationLock.current=false;setBusy(false);}
  }
  return <section className="bk-panel bk-cancellation"><h2>Hủy yêu cầu đặt sân</h2><p>Booking đang chờ chủ sân xác nhận. Hủy booking sẽ giải phóng khung giờ, nhưng không tự động giải quyết khoản tiền cọc đã chuyển ngoài website.</p><button className="bk-button bk-cancel-button" disabled={busy||uncertain} onClick={()=>setOpen(true)}>Hủy đặt sân</button>{message&&<p role="alert" className="bk-cancel-stop">{message}</p>}{open&&<AccessibleModal title="Xác nhận hủy đặt sân?" description="Booking sẽ chuyển sang Đã hủy và khung giờ được giải phóng. Khai báo chuyển tiền chỉ phục vụ đối soát, không xác nhận nhận tiền hoặc tự động hoàn tiền." busy={busy} onClose={()=>setOpen(false)} backdropClass="bk-modal-back" className="bk-modal"><label htmlFor="direct-cancel-reason">Lý do (bắt buộc)</label><textarea id="direct-cancel-reason" required maxLength="500" value={reason} onChange={event=>setReason(event.target.value)}/><small>Nhập từ 1 đến 500 ký tự.</small><fieldset className="bk-transfer-choice"><legend>Tình trạng chuyển tiền cọc (bắt buộc)</legend><label><input type="radio" name="direct-transfer" value="NOT_TRANSFERRED" checked={transfer==='NOT_TRANSFERRED'} onChange={event=>setTransfer(event.target.value)}/> Chưa chuyển tiền cọc</label><label><input type="radio" name="direct-transfer" value="TRANSFERRED_UNCONFIRMED" checked={transfer==='TRANSFERRED_UNCONFIRMED'} onChange={event=>setTransfer(event.target.value)}/> Đã chuyển nhưng chủ sân chưa xác nhận</label></fieldset><div><button disabled={busy} onClick={()=>setOpen(false)}>Quay lại</button><button className="danger" disabled={busy||!reasonValid||!transferValid} onClick={cancel}>{busy?'Đang hủy…':'Xác nhận hủy'}</button></div></AccessibleModal>}</section>;
}

export function CostSummary({ amounts, estimated = false, totalOnly = false, children }) {
  return <section className="bk-panel bk-cost-panel"><h2>{estimated ? 'Chi phí đặt sân dự kiến' : 'Tổng quan chi phí'}</h2>
    <dl className="bk-costs"><div><dt>Tổng tiền{estimated ? ' dự kiến' : ''}</dt><dd>{money(amounts.total_amount)}</dd></div>{!totalOnly&&<><div><dt>Tiền cọc 30%</dt><dd className="bk-deposit">{money(amounts.deposit_amount)}</dd></div><div><dt>Còn lại 70%</dt><dd>{money(amounts.remaining_amount)}</dd></div></>}</dl>
    {!totalOnly&&<p className="bk-muted">Phần còn lại được thanh toán tại sân.</p>}{amounts.completed_at&&<div className="bk-created"><span>Thời điểm hoàn tất</span><strong>{stampLabel(amounts.completed_at)}</strong></div>}{children}
  </section>;
}
export function BookingBack({ to, children }) { return <Link className="bk-back" to={to}>← {children}</Link>; }
