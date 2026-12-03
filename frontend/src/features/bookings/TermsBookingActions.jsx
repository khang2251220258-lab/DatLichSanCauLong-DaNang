import { useRef, useState } from 'react';
import { AccessibleModal } from '../../components/AccessibleModal';
import { errorMessage } from '../../services/api';
import { termsBookingActionResponse } from '../../services/responseValidators';
import { useAuth } from '../auth/useAuth';
import { money } from '../facilities/detailRules';

export function TermsBookingActions({booking,owner=false,serverTime,refresh}) {
  const {request}=useAuth(), lock=useRef(false);
  const [action,setAction]=useState(null),[reason,setReason]=useState(''),[busy,setBusy]=useState(false);
  const [error,setError]=useState(''),[blocked,setBlocked]=useState(false);
  const pending=booking.status==='PENDING_CONFIRMATION';
  const future=Date.parse(booking.start_at)>Date.parse(serverTime);
  function open(value){setError('');setReason('');setAction(value);}
  async function reconcile(){
    try{setBlocked(!(await refresh())?.verified);}catch{setBlocked(true);}
  }
  async function submit(){
    const text=reason.trim();
    if(lock.current||blocked||!action||(action!=='confirm'&&(!text||[...text].length>500)))return;
    lock.current=true;setBusy(true);setError('');
    try{
      await request((owner?'/owner':'')+'/bookings/'+booking.id+'/terms/'+action,{
        method:'POST',body:action==='confirm'?{}:{reason:text},validate:termsBookingActionResponse(booking.id,action,owner),
      });
      setAction(null);
      await reconcile();
    }catch(cause){
      setError(errorMessage(cause));
      if(!cause?.status||cause.status===409||cause.status>=500||cause.code==='INVALID_RESPONSE'){
        setAction(null);await reconcile();
      }
    }finally{lock.current=false;setBusy(false);}
  }
  const { phone, zalo } = booking.facility_contact;
  return <section className="bk-panel">
    <h2>Điều khoản đã chấp nhận</h2><p>{booking.accepted_terms.text}</p>
    {owner ? <p>Điện thoại chủ sân: {booking.facility_contact.phone}{booking.facility_contact.zalo&&<> · Zalo: {booking.facility_contact.zalo}</>}</p>
      : (phone || zalo) && <section className="bk-owner-contact" aria-labelledby="bk-owner-contact-title">
        <div className="bk-owner-contact-heading">
          <span className="bk-owner-contact-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 11v9h16v-9M3 8l2-4h14l2 4v2a2 2 0 0 1-4 0 2 2 0 0 1-5 0 2 2 0 0 1-5 0 2 2 0 0 1-4 0V8ZM10 20v-5h4v5"/>
            </svg>
          </span>
          <div><h2 id="bk-owner-contact-title">Liên hệ chủ sân</h2><p>{booking.facility_name_snapshot}</p></div>
        </div>
        <div className="bk-owner-contact-methods">
          {phone && <div className="bk-owner-contact-method">
            <dl><dt>Điện thoại</dt><dd>{phone}</dd></dl>
            <a className="bk-owner-contact-call" href={`tel:${encodeURIComponent(phone).replace(/^%2B/, '+')}`}>Gọi chủ sân</a>
          </div>}
          {zalo && <div className="bk-owner-contact-method">
            <dl><dt>Zalo</dt><dd>{zalo}</dd></dl>
            <a href={`https://zalo.me/${encodeURIComponent(zalo)}`} target="_blank" rel="noopener noreferrer">Nhắn Zalo</a>
          </div>}
        </div>
      </section>}
    <p className={owner ? undefined : 'bk-terms-total'}>Tổng giá trị đặt sân: {money(booking.total_amount)}</p>
    {booking.rejection_reason&&<p>Lý do từ chối: {booking.rejection_reason}</p>}
    {booking.cancellation_reason&&<p>Lý do hủy: {booking.cancellation_reason}</p>}
    {error&&<p role="alert">{error}</p>}
    {blocked&&<button type="button" onClick={reconcile}>Tải lại trạng thái</button>}
    {!blocked&&!busy&&<>{owner&&pending&&<>
      <button type="button" disabled={!future} onClick={()=>open('confirm')}>Xác nhận đặt sân</button>
      <button type="button" onClick={()=>open('reject')}>Từ chối đặt sân</button>
    </>}{((!owner&&pending)||(owner&&booking.status==='CONFIRMED'&&future))&&
      <button type="button" onClick={()=>open('cancel')}>Hủy đặt sân</button>}</>}
    {action&&<AccessibleModal title={owner?'Xác nhận thao tác':'Xác nhận hủy đặt sân'} description={action==='cancel'?'Hủy đặt sân sẽ giải phóng khung giờ đã giữ.':'Trạng thái đặt sân được cập nhật sau khi máy chủ xác nhận.'}
      onClose={()=>setAction(null)} busy={busy} backdropClass="ow-modal-back" className={owner?'ow-modal':'ow-modal bk-terms-cancel-modal'}>
      {action!=='confirm'&&<label>{owner?'Lý do':'Lý do hủy'}<textarea value={reason} maxLength={500} onChange={e=>setReason(e.target.value)}/></label>}
      {owner ? <button type="button" disabled={busy||(action!=='confirm'&&!reason.trim())} onClick={submit}>Đồng ý</button>
        : <div className="bk-terms-cancel-actions">
          <button type="button" disabled={busy} onClick={()=>setAction(null)}>Quay lại</button>
          <button type="button" className="bk-terms-cancel-submit" disabled={busy||!reason.trim()} onClick={submit}>{busy?'Đang hủy…':'Xác nhận hủy'}</button>
        </div>}
    </AccessibleModal>}
  </section>;
}
