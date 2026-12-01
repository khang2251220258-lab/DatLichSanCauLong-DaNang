import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { errorMessage } from '../../services/api';
import { useAuth } from '../auth/useAuth';
import { money } from '../facilities/detailRules';
import { BookingBack, BookingInfo, BookingLayout, CostSummary, StatusBadge } from '../bookings/BookingUI';
import { bookingError, stampLabel } from '../bookings/rules';
import { ServerCountdown } from '../bookings/ServerCountdown';
import { useServerCountdown } from '../bookings/useServerCountdown';
import { useBookingRead } from '../bookings/useBookingRead';
import { bookingDetailResponse, bookingV3MutationResponse, customerProofResponse } from '../../services/responseValidators';
import { AccessibleModal } from '../../components/AccessibleModal';
import { useSignedImage } from '../privateAssets/useSignedImage';
import './payment.css';

const MAX_BYTES = 5_000_000;
const terminal = new Set(['CONFIRMED','REJECTED','CANCELLED','EXPIRED','COMPLETED']);
const definitive = new Set(['BOOKING_EXPIRED','PROOF_ALREADY_SUBMITTED','INVALID_BOOKING_STATE']);

function paymentError(error) {
  if (error?.status === 404) return 'Không tìm thấy booking hoặc bạn không có quyền xem booking này.';
  return errorMessage(error || {});
}
function validateFile(file) {
  if (!file) return 'Vui lòng chọn ảnh minh chứng.';
  if (!['image/jpeg','image/png'].includes(file.type)) return 'Chỉ chấp nhận ảnh JPG hoặc PNG.';
  if (file.size > MAX_BYTES) return 'Ảnh minh chứng không được vượt quá 5 MB.';
  return '';
}
const sizeLabel = bytes => bytes < 1_000_000 ? `${Math.max(1,Math.round(bytes/1000))} KB` : `${(bytes/1_000_000).toFixed(2)} MB`;

function CopyButton({ value, label, onFeedback }) {
  async function copy() {
    try { await navigator.clipboard.writeText(value); onFeedback(`Đã sao chép ${label}.`); }
    catch { onFeedback(`Không thể sao chép ${label}. Vui lòng sao chép thủ công.`); }
  }
  return <button type="button" className="pay-copy" onClick={copy} aria-label={'Sao chép '+label}>Sao chép</button>;
}

function ActivePayment({ booking, read }) {
  const auth=useAuth(), navigate=useNavigate();
  const [file,setFile]=useState(null),[preview,setPreview]=useState(''),[fileError,setFileError]=useState(''),[message,setMessage]=useState(''),[submitError,setSubmitError]=useState(''),[mode,setMode]=useState('idle'),[cancelOpen,setCancelOpen]=useState(false),[cancelBusy,setCancelBusy]=useState(false);
  const checkedExpiry=useRef(null), input=useRef(null), previewRef=useRef(''), submitLock=useRef(false), submitGeneration=useRef(0), activeBookingId=useRef(String(booking.id));
  const refresh=read.refresh;
  const syncAtZero=useCallback(expiresAt=>{if(checkedExpiry.current===expiresAt)return;checkedExpiry.current=expiresAt;void refresh();},[refresh]);
  const remaining=useServerCountdown(booking.expires_at,read.value.meta.server_time,read.receivedAt,syncAtZero);
  const verified=Boolean(read.value)&&!read.error&&mode!=='unknown';
  const invalidateSubmit=useCallback(()=>{submitGeneration.current++;submitLock.current=false;},[]);
  useEffect(()=>()=>{if(previewRef.current)URL.revokeObjectURL(previewRef.current);},[]);
  useEffect(()=>{
    activeBookingId.current=String(booking.id);invalidateSubmit();
    return invalidateSubmit;
  },[booking.id,invalidateSubmit]);
  const isCurrent=(version,bookingId)=>version===submitGeneration.current&&bookingId===activeBookingId.current;
  function choose(event) {
    const next=event.target.files?.[0]||null, error=validateFile(next);
    if(previewRef.current)URL.revokeObjectURL(previewRef.current);
    previewRef.current=error||!next?'':URL.createObjectURL(next);
    setPreview(previewRef.current);setFile(error?null:next);setFileError(error);setSubmitError('');setMessage('');
    if(error)event.target.value='';
  }
  function remove(){if(previewRef.current)URL.revokeObjectURL(previewRef.current);previewRef.current='';setPreview('');setFile(null);setFileError('');setMessage('');if(input.current)input.current.value='';}
  async function recover(conflictError=null,version=submitGeneration.current,bookingId=String(booking.id)) {
    setMode('unknown');setSubmitError('Đang xác minh kết quả gửi minh chứng…');
    const result=await read.refresh();
    if(!isCurrent(version,bookingId))return;
    const state=result?.value?.data?.status;
    if(state==='PENDING_CONFIRMATION'){navigate('/bookings/'+booking.id,{replace:true});return;}
    if(state==='PENDING_PAYMENT'){
      setMode('idle');setSubmitError(conflictError?paymentError(conflictError):'Máy chủ chưa ghi nhận minh chứng. Bạn có thể chủ động gửi lại sau khi kiểm tra ảnh.');return;
    }
    if(state&&terminal.has(state)){setMode('terminal');setSubmitError('Booking đã chuyển sang trạng thái khác. Không thể gửi minh chứng.');return;}
    setMode('unknown');setSubmitError('Chưa xác minh được kết quả. Vui lòng kiểm tra lại trạng thái trước khi thao tác.');
  }
  async function submit(event) {
    event.preventDefault();
    if(submitLock.current||mode==='uploading'||!file||!verified||remaining===0)return;
    submitLock.current=true;
    const version=submitGeneration.current,bookingId=String(booking.id);
    setMode('uploading');setSubmitError('');
    const form=new FormData();form.append('image',file);
    try {
      const response=await auth.request('/payments/bookings/'+encodeURIComponent(booking.id)+'/proof',{method:'POST',body:form});
      if(!isCurrent(version,bookingId))return;
      if(response.data?.booking?.status!=='PENDING_CONFIRMATION')return await recover(null,version,bookingId);
      const latest=await read.refresh();
      if(!isCurrent(version,bookingId))return;
      if(latest?.value?.data?.status==='PENDING_CONFIRMATION')navigate('/bookings/'+booking.id,{replace:true});
      else await recover(null,version,bookingId);
    } catch(error) {
      if(!isCurrent(version,bookingId))return;
      if(error.status===0||error.status>=500){await recover(null,version,bookingId);return;}
      if(definitive.has(error.code)){await recover(error,version,bookingId);return;}
      setMode('idle');setSubmitError(paymentError(error));
    } finally {if(isCurrent(version,bookingId))submitLock.current=false;}
  }
  async function cancel(){
    if(cancelBusy)return;setCancelBusy(true);setSubmitError('');
    try{
      await auth.request('/bookings/'+encodeURIComponent(booking.id)+'/cancel',{method:'POST',body:{}});
      const latest=await read.refresh();setCancelOpen(false);
      if(latest?.value?.data?.status==='CANCELLED')navigate('/bookings/'+booking.id,{replace:true});
      else setSubmitError('Trạng thái booking đã thay đổi. Vui lòng kiểm tra lại chi tiết booking.');
    }catch(error){
      setCancelOpen(false);setSubmitError(paymentError(error));
      if(error.status===409||error.status===0)await read.refresh();
    }finally{setCancelBusy(false);}
  }
  return <>
    <div className="pay-heading"><div><p>Mã booking: {booking.id}</p><h1>Chi tiết đặt sân</h1></div><StatusBadge status={booking.status}/></div>
    {read.busy&&<p role="status">Đang đồng bộ trạng thái booking…</p>}
    {read.error&&mode!=='unknown'&&<div className="bk-error" role="alert"><p>Chưa xác minh được trạng thái hiện tại. Việc gửi minh chứng đã bị khóa.</p><button onClick={()=>void recover()}>Kiểm tra lại trạng thái</button></div>}
    <div className="pay-overview"><div><BookingInfo booking={booking} slots={booking.slots}/><section className="bk-panel pay-deposit"><small>Thanh toán tiền cọc</small><strong>{money(booking.deposit_amount)}</strong><p>Vui lòng chuyển khoản tiền cọc 30% trước khi thời gian giữ sân kết thúc.</p></section></div><aside>
      <ServerCountdown key={read.receivedAt} expiresAt={booking.expires_at} serverTime={read.value.meta.server_time} receivedAt={read.receivedAt} sync={syncAtZero}/>
      <CostSummary amounts={booking}/><section className="bk-panel"><p className="bk-muted">Thời điểm tạo booking</p><strong>{stampLabel(booking.created_at)}</strong></section>
    </aside></div>
    <section className="bk-panel pay-bank"><div><h2>Thông tin chuyển khoản</h2><dl>
      <div><dt>Ngân hàng</dt><dd>{booking.bank_name_snapshot}</dd></div><div><dt>Chủ tài khoản</dt><dd>{booking.account_holder_snapshot}</dd></div>
      <div><dt>Số tài khoản</dt><dd><span>{booking.account_number_snapshot}</span><CopyButton value={booking.account_number_snapshot} label="số tài khoản" onFeedback={setMessage}/></dd></div>
      <div><dt>Số tiền cọc</dt><dd><span>{money(booking.deposit_amount)}</span><CopyButton value={money(booking.deposit_amount)} label="số tiền cọc" onFeedback={setMessage}/></dd></div>
      <div><dt>Nội dung</dt><dd><span>{'BOOKING '+booking.id}</span><CopyButton value={'BOOKING '+booking.id} label="nội dung chuyển khoản" onFeedback={setMessage}/></dd></div>
    </dl>{message&&<p className="pay-feedback" role="status">{message}</p>}</div><div className="pay-qr"><h3>Mã QR thanh toán</h3>{booking.qr_image_url?<img src={booking.qr_image_url} alt="Mã QR thanh toán" loading="lazy" decoding="async"/>:<><span aria-hidden="true">▦</span><strong>QR thanh toán chưa khả dụng</strong><p>Vui lòng chuyển khoản theo thông tin bên cạnh.</p></>}</div></section>
    <form onSubmit={submit}><section className="bk-panel pay-upload"><h2>Minh chứng thanh toán</h2><p className="bk-muted">Chụp màn hình giao dịch thành công và tải lên để chủ sân kiểm tra.</p>
      <label className="pay-drop" aria-disabled={!verified||remaining===0}><span aria-hidden="true">⇧</span><strong>{file?'Chọn ảnh khác':'Chọn ảnh tải lên'}</strong><small>JPG hoặc PNG, tối đa 5 MB</small><input ref={input} type="file" accept="image/jpeg,image/png" onChange={choose} disabled={!verified||remaining===0||mode==='uploading'}/></label>
      {file&&<div className="pay-file">{preview&&<img src={preview} alt="Xem trước minh chứng thanh toán"/>}<span><strong>{file.name}</strong><small>{sizeLabel(file.size)}</small></span><div><button type="button" onClick={()=>input.current?.click()} disabled={mode==='uploading'}>Thay ảnh</button><button type="button" className="pay-delete" onClick={remove} disabled={mode==='uploading'}>Xóa</button></div></div>}
      {fileError&&<p className="pay-form-error" role="alert">{fileError}</p>}
    </section>
    {submitError&&<div className="bk-error" role="alert"><p>{submitError}</p>{mode==='unknown'&&<button type="button" onClick={()=>void recover()} disabled={read.busy}>Kiểm tra lại trạng thái</button>}</div>}
    <div className="pay-actions"><button type="button" className="pay-cancel" onClick={()=>setCancelOpen(true)} disabled={!verified||remaining===0||mode==='uploading'}>Hủy đặt sân</button><button className="fl-primary pay-submit" disabled={!file||!verified||remaining===0||mode==='uploading'||mode==='terminal'}>{mode==='uploading'?'Đang gửi minh chứng…':'Gửi minh chứng'}</button></div></form>
    {cancelOpen&&<AccessibleModal title="Hủy đặt sân?" description="Yêu cầu đặt sân sẽ bị hủy, khung giờ sẽ được mở lại và thao tác này không thể hoàn tác." busy={cancelBusy} onClose={()=>setCancelOpen(false)} backdropClass="pay-modal-back" className="pay-modal"><div className="pay-modal-actions"><button autoFocus disabled={cancelBusy} onClick={()=>setCancelOpen(false)}>Không, giữ đặt sân</button><button className="pay-danger" disabled={cancelBusy} onClick={cancel}>{cancelBusy?'Đang hủy…':'Hủy đặt sân'}</button></div></AccessibleModal>}
  </>;
}

const proofStatusLabels={SUBMITTED:'Đã gửi, chờ kiểm tra',APPROVED:'Đã được xác nhận',REJECTED:'Đã bị từ chối'};

function ProofPanel({booking}){
  const validate=useCallback(envelope=>customerProofResponse(envelope)&&String(envelope.data.booking_id)===String(booking.id),[booking.id]);
  const read=useBookingRead('/payments/bookings/'+encodeURIComponent(booking.id)+'/proof',false,validate),proof=read.value?.data;
  const image=useSignedImage(read,proof);
  const initialError=read.error&&!read.value;
  const unavailable=initialError||image.failed||image.expired||image.refreshError;
  const failureText=initialError?.code==='INVALID_RESPONSE'?'Dữ liệu minh chứng từ máy chủ không hợp lệ.':image.failed?'Ảnh minh chứng tạm thời không thể hiển thị.':image.expired?'Liên kết xem minh chứng đã hết hạn.':'Không thể tải dữ liệu minh chứng lúc này.';
  return <section className="bk-panel pay-proof"><div className="pay-proof-title"><span aria-hidden="true">✓</span><div><h2>Đã gửi minh chứng</h2><p>Minh chứng thanh toán của bạn đã được gửi đến chủ sân.</p><p>Chủ sân đang kiểm tra khoản cọc. Bạn sẽ nhận được kết quả sau khi chủ sân xác nhận.</p></div></div>
    {read.loading?<p role="status">Đang tải minh chứng thanh toán…</p>:unavailable?<div className="pay-proof-error" role="alert"><p>{failureText}</p><button type="button" onClick={image.manualRetry} disabled={read.busy}>{read.busy?'Đang tải lại…':'Tải lại'}</button></div>:proof?<><img className="pay-proof-image" src={proof.proof_image_url} alt="Minh chứng thanh toán đã gửi" loading="lazy" decoding="async" onError={image.onError} onLoad={image.onLoad}/><dl className="pay-proof-meta"><div><dt>Số tiền cọc</dt><dd>{money(booking.deposit_amount)}</dd></div><div><dt>Thời gian gửi</dt><dd>{stampLabel(proof.submitted_at)}</dd></div><div><dt>Trạng thái minh chứng</dt><dd>{proofStatusLabels[proof.status]}</dd></div><div><dt>Ngân hàng</dt><dd>{booking.bank_name_snapshot}</dd></div><div><dt>Nội dung chuyển khoản</dt><dd>{'BOOKING '+booking.id}</dd></div></dl></>:null}
  </section>;
}

function BookingOverview({booking,children,note}){
  return <><div className="pay-heading"><div><p>Mã booking: {booking.id}</p><h1>Chi tiết đặt sân</h1></div><StatusBadge status={booking.status}/></div>
    <div className="pay-overview"><BookingInfo booking={booking} slots={booking.slots}/><aside><CostSummary amounts={booking}/><section className="bk-panel"><p className="bk-muted">Thời điểm tạo booking</p><strong>{stampLabel(booking.created_at)}</strong></section>{note&&<div className="pay-state-note">ⓘ {note}</div>}</aside></div>{children}</>;
}

function SubmittedPayment({booking,read}){
  return <BookingOverview booking={booking} note="Thông tin booking được cập nhật theo trạng thái xác nhận hiện tại.">
    {read.busy&&<p role="status">Đang đồng bộ trạng thái booking…</p>}
    {read.error&&<div className="bk-error" role="alert"><p>Chưa thể đồng bộ trạng thái mới nhất.</p><button onClick={read.refresh}>Thử lại</button></div>}
    <ProofPanel booking={booking}/>
  </BookingOverview>;
}

function V2TransferPayment({booking,read}) {
  const [message,setMessage]=useState(''), checkedExpiry=useRef(null);
  const refresh=read.refresh;
  const syncAtZero=useCallback(expiresAt=>{
    if(checkedExpiry.current===expiresAt)return;
    checkedExpiry.current=expiresAt;
    void refresh();
  },[refresh]);
  const pending=booking.status==='PENDING_CONFIRMATION';
  const confirmed=booking.status==='CONFIRMED';
  const expired=booking.status==='EXPIRED';
  return <>
    <div className="pay-heading"><div><p>Mã booking: {booking.id}</p><h1>Hướng dẫn chuyển tiền cọc</h1></div><StatusBadge status={booking.status}/></div>
    {read.busy&&<p role="status">Đang đồng bộ trạng thái booking…</p>}
    {read.error&&<div className="bk-error" role="alert"><p>Chưa thể xác minh trạng thái mới nhất. Thông tin bên dưới là lần đọc thành công gần nhất.</p><button onClick={read.refresh} disabled={read.busy}>Kiểm tra lại</button></div>}
    <div className="pay-overview"><BookingInfo booking={booking} slots={booking.slots}/><aside>
      {pending&&<ServerCountdown key={read.receivedAt} expiresAt={booking.confirmation_expires_at} serverTime={read.value.meta.server_time} receivedAt={read.receivedAt} sync={syncAtZero} title="Thời gian chờ chủ sân xác nhận còn lại" ariaLabel="Thời gian chờ chủ sân xác nhận"/>}
      <CostSummary amounts={booking}/><section className="bk-panel"><p className="bk-muted">Thời điểm tạo booking</p><strong>{stampLabel(booking.created_at)}</strong></section>
    </aside></div>
    {pending&&<><section className="bk-panel pay-v2-status"><h2>Đang chờ chủ sân xác nhận</h2><p>Hãy chuyển đúng tiền cọc theo thông tin bên dưới. Chủ sân sẽ kiểm tra giao dịch và xác nhận booking.</p></section>
      <section className="bk-panel pay-bank"><div><h2>Thông tin chuyển khoản tiền cọc</h2><dl>
        <div><dt>Ngân hàng</dt><dd>{booking.bank_name_snapshot}</dd></div><div><dt>Chủ tài khoản</dt><dd>{booking.account_holder_snapshot}</dd></div>
        <div><dt>Số tài khoản</dt><dd><span>{booking.account_number_snapshot}</span><CopyButton value={booking.account_number_snapshot} label="số tài khoản" onFeedback={setMessage}/></dd></div>
        <div><dt>Số tiền cọc</dt><dd><span>{money(booking.deposit_amount)}</span><CopyButton value={booking.deposit_amount} label="số tiền cọc" onFeedback={setMessage}/></dd></div>
        <div><dt>Nội dung</dt><dd><span>{booking.transfer_reference}</span><CopyButton value={booking.transfer_reference} label="nội dung chuyển khoản" onFeedback={setMessage}/></dd></div>
      </dl>{message&&<p className="pay-feedback" role="status">{message}</p>}</div><div className="pay-qr"><h3>Mã QR thanh toán</h3>{booking.qr_image_url?<img src={booking.qr_image_url} alt="Mã QR tài khoản nhận cọc" loading="lazy" decoding="async"/>:<><span aria-hidden="true">◇</span><strong>QR thanh toán chưa khả dụng</strong><p>Vui lòng chuyển khoản theo thông tin bên cạnh.</p></>}</div></section>
      <section className="bk-panel pay-v2-guide"><h2>Các bước chuyển tiền cọc</h2><ol><li>Chuyển đúng số tiền cọc hiển thị.</li><li>Giữ nguyên nội dung chuyển khoản <strong>{booking.transfer_reference}</strong>.</li><li>Chờ chủ sân kiểm tra giao dịch và xác nhận booking.</li><li>Không cần tải ảnh minh chứng lên website.</li></ol></section></>}
    {confirmed&&<section className="bk-panel pay-state CONFIRMED"><h2>Đã được chủ sân xác nhận</h2><p>Chủ sân đã xác nhận booking và khoản cọc. Phần còn lại được thanh toán tại sân.</p><p><strong>Tiền cọc đã xác nhận:</strong> {money(booking.deposit_amount)}<br/><strong>Còn lại tại sân:</strong> {money(booking.remaining_amount)}</p><Link className="bk-button secondary" to={'/bookings/'+booking.id}>Về chi tiết booking</Link></section>}
    {expired&&<section className="bk-panel pay-state EXPIRED"><h2>Thời gian chờ xác nhận đã hết.</h2><p>Booking đã hết hạn theo trạng thái xác nhận từ máy chủ. Khung giờ có thể được người khác đặt.</p><Link className="bk-button" to="/facilities">Chọn khung giờ khác</Link><Link className="bk-button secondary" to={'/bookings/'+booking.id}>Về chi tiết booking</Link></section>}
  </>;
}

function V3TransferPayment({booking,read}) {
  const auth=useAuth();
  const [copyFeedback,setCopyFeedback]=useState(''),[feedback,setFeedback]=useState(null),[busy,setBusy]=useState(false),[confirmOpen,setConfirmOpen]=useState(false);
  const pending=booking.status==='PENDING_PAYMENT',waiting=booking.status==='PENDING_CONFIRMATION',issue=booking.status==='PAYMENT_ISSUE';
  async function mutate(path){
    if(busy)return;setBusy(true);setFeedback(null);
    const expectedStatus=path==='transfer-claim'?'PENDING_CONFIRMATION':'PAYMENT_ISSUE';
    const previousRecheckAt=booking.payment_recheck_requested_at;
    try{await auth.request(`/bookings/${encodeURIComponent(booking.id)}/${path}`,{method:'POST',body:{},validate:bookingV3MutationResponse(booking.id,expectedStatus)});await read.refresh();setConfirmOpen(false);}
    catch(error){setConfirmOpen(false);if(error.status===409||error.status===0||error.status>=500){const recovered=await read.refresh();const latest=recovered?.value?.data;const verified=latest?.booking_flow_version===3&&latest?.status===expectedStatus&&(path==='transfer-claim'?Boolean(latest.transfer_claimed_at):Boolean(latest.payment_recheck_requested_at)&&latest.payment_recheck_requested_at!==previousRecheckAt);if(verified){setFeedback({tone:'success',text:'Trạng thái mới nhất đã được xác minh từ máy chủ.'});}else{setFeedback({tone:'error',text:'Kết quả thao tác chưa xác định. Hãy kiểm tra lại đơn trước khi thao tác; hệ thống không tự động gửi lại yêu cầu.'});}}else setFeedback({tone:'error',text:paymentError(error)});}
    finally{setBusy(false);}
  }
  return <BookingOverview booking={booking} note="Website chỉ ghi nhận lời khai chuyển khoản; chủ sân phải tự đối chiếu giao dịch ngân hàng.">
    {pending&&<><ServerCountdown key={read.receivedAt} expiresAt={booking.expires_at} serverTime={read.value.meta.server_time} receivedAt={read.receivedAt} sync={()=>void read.refresh()} title="Thời gian giữ sân để chuyển khoản"/>
      <section className="bk-panel pay-v3-guide"><h2>Chuyển khoản theo thông tin của booking</h2><p>Quét VietQR hoặc nhập đúng thông tin bên dưới. Sau khi ngân hàng báo giao dịch thành công, hãy khai báo để chủ sân đối chiếu tiền thực nhận.</p></section>
      <section className="bk-panel pay-bank"><div><h2>Thông tin chuyển khoản tiền cọc</h2><dl><div><dt>Ngân hàng</dt><dd>{booking.bank_name_snapshot}</dd></div><div><dt>Chủ tài khoản</dt><dd>{booking.account_holder_snapshot}</dd></div><div><dt>Số tài khoản</dt><dd><span>{booking.account_number_snapshot}</span><CopyButton value={booking.account_number_snapshot} label="số tài khoản" onFeedback={setCopyFeedback}/></dd></div><div><dt>Số tiền cần chuyển</dt><dd><span>{money(booking.deposit_amount)}</span><CopyButton value={booking.deposit_amount} label="số tiền cần chuyển" onFeedback={setCopyFeedback}/></dd></div><div><dt>Nội dung chuyển khoản</dt><dd><span>{booking.transfer_reference}</span><CopyButton value={booking.transfer_reference} label="nội dung chuyển khoản" onFeedback={setCopyFeedback}/></dd></div></dl>{copyFeedback&&<p className="pay-feedback" role="status">{copyFeedback}</p>}</div><div className="pay-qr"><h3>VietQR của booking</h3>{booking.qr_image_url?<img src={booking.qr_image_url} alt={`VietQR tiền cọc booking ${booking.id}`} loading="lazy" decoding="async"/>:<><strong>VietQR chưa khả dụng</strong><p>Vui lòng dùng thông tin chuyển khoản bên cạnh.</p></>}</div></section>
      <button className="fl-primary pay-submit" disabled={busy||read.error} onClick={()=>setConfirmOpen(true)}>Tôi đã chuyển khoản</button></>}
    {waiting&&<section className="bk-panel pay-state PENDING_CONFIRMATION"><h2>Đã khai báo chuyển khoản</h2><p>Booking đang chờ chủ sân kiểm tra tiền thực nhận. Slot vẫn được giữ, nhưng đây chưa phải xác nhận thanh toán thành công.</p>{booking.transfer_claimed_at&&<p><strong>Thời điểm khai báo:</strong> {stampLabel(booking.transfer_claimed_at)}</p>}</section>}
    {issue&&<section className="bk-panel pay-state PAYMENT_ISSUE"><h2>Chủ sân chưa nhận được tiền</h2><dl className="pay-v3-timeline"><div><dt>Lý do từ chủ sân</dt><dd>{booking.payment_issue_reason}</dd></div>{booking.payment_issue_reported_at&&<div><dt>Thời điểm báo chưa nhận</dt><dd>{stampLabel(booking.payment_issue_reported_at)}</dd></div>}{booking.payment_recheck_requested_at&&<div><dt>Yêu cầu kiểm tra lại gần nhất</dt><dd>{stampLabel(booking.payment_recheck_requested_at)}</dd></div>}</dl><p>Hãy kiểm tra trạng thái giao dịch ngân hàng trước khi yêu cầu đối soát lại. Website không tự xác minh tiền đã vào tài khoản.</p><button className="bk-button" disabled={busy} onClick={()=>void mutate('payment-recheck')}>{busy?'Đang gửi yêu cầu…':'Yêu cầu kiểm tra lại'}</button>{booking.facility_phone_snapshot&&<a className="bk-button secondary" href={`tel:${booking.facility_phone_snapshot}`}>Liên hệ chủ sân</a>}</section>}
    {feedback&&<p className={feedback.tone==='success'?'pay-feedback':'bk-error'} role={feedback.tone==='success'?'status':'alert'}>{feedback.text}</p>}
    {confirmOpen&&<AccessibleModal title="Xác nhận đã chuyển khoản?" description="Đây chỉ là lời khai của bạn và không xác nhận tiền đã vào tài khoản chủ sân." busy={busy} onClose={()=>setConfirmOpen(false)}><div className="pay-modal-actions"><button onClick={()=>setConfirmOpen(false)}>Quay lại</button><button className="fl-primary" onClick={()=>void mutate('transfer-claim')}>Xác nhận đã chuyển khoản</button></div></AccessibleModal>}
  </BookingOverview>;
}

const terminalCopy={
  PENDING_CONFIRMATION:{title:'Booking đang chờ chủ sân xác nhận',body:'Booking này không sử dụng luồng tải minh chứng thanh toán. Vui lòng theo dõi trạng thái tại trang chi tiết booking.'},
  CONFIRMED:{title:'Đặt sân đã được xác nhận',body:'Tiền cọc đã được chủ sân xác nhận. Vui lòng thanh toán phần còn lại tại sân.'},
  REJECTED:{title:'Đặt sân bị từ chối',body:'Chủ sân đã từ chối minh chứng thanh toán. Booking này đã kết thúc và không thể gửi lại minh chứng.'},
  EXPIRED:{title:'Yêu cầu đặt sân đã hết hạn',body:'Thời gian giữ sân đã kết thúc trước khi minh chứng thanh toán được gửi thành công.'},
  CANCELLED:{title:'Đặt sân đã được hủy',body:'Booking này đã được hủy và không còn thao tác thanh toán.'},
  COMPLETED:{title:'Lịch đặt sân đã hoàn thành',body:'Lịch chơi này đã hoàn thành.'},
};
function PaymentState({booking}){
  const v3Copy=booking.booking_flow_version===3?{
    CONFIRMED:{title:'Chủ sân đã xác nhận nhận tiền cọc',body:'Chủ sân đã đối chiếu và xác nhận tiền cọc đã được nhận. Phần còn lại được thanh toán tại sân.'},
    REJECTED:{title:'Đối soát thanh toán đã kết thúc',body:'Chủ sân đã đóng xử lý đối soát. Booking đã kết thúc và không còn thao tác thanh toán.'},
    EXPIRED:{title:'Thời gian giữ sân đã hết',body:'Booking hết hạn trước khi bạn khai báo chuyển khoản. Khung giờ không còn được giữ.'},
    CANCELLED:{title:'Đặt sân đã được hủy',body:'Booking đã được hủy và không còn thao tác thanh toán. Việc hoàn cọc, nếu có, được theo dõi riêng theo trạng thái Refund.'},
  }[booking.status]:null;
  const copy=v3Copy||terminalCopy[booking.status]||{title:'Trạng thái booking đã thay đổi',body:'Vui lòng xem chi tiết booking để biết thông tin mới nhất.'};
  return <BookingOverview booking={booking}><section className={'bk-panel pay-state '+booking.status}><h2>{copy.title}</h2><p>{copy.body}</p>{booking.status==='CONFIRMED'&&<p><strong>Tiền cọc đã xác nhận:</strong> {money(booking.deposit_amount)}<br/><strong>Còn lại tại sân:</strong> {money(booking.remaining_amount)}</p>}{booking.status==='EXPIRED'&&<Link className="bk-button" to="/facilities">Tìm sân khác</Link>}<Link className="bk-button secondary" to={'/bookings/'+booking.id}>Về chi tiết booking</Link></section></BookingOverview>;
}

export function PaymentPage(){
  const {id}=useParams(),read=useBookingRead('/bookings/'+encodeURIComponent(id),true,bookingDetailResponse),booking=read.value?.data;
  if (!read.loading && booking?.booking_contract === 'TERMS_V2') {
    return <Navigate to={'/bookings/'+encodeURIComponent(id)} replace />;
  }
  const inaccessible=[401,403,404,422].includes(read.error?.status)&&!booking;
  return <BookingLayout><BookingBack to="/bookings">Lịch đặt sân của tôi</BookingBack>
    {read.loading?<p role="status">Đang tải thông tin thanh toán…</p>:inaccessible||!booking?<div className="bk-error" role="alert"><h1>Thanh toán tiền cọc</h1><p>{bookingError(read.error||{})}</p><button onClick={read.refresh}>Thử lại</button></div>
      :booking.booking_flow_version===2&&['PENDING_CONFIRMATION','CONFIRMED','EXPIRED'].includes(booking.status)?<V2TransferPayment booking={booking} read={read}/>
      :booking.booking_flow_version===3&&['PENDING_PAYMENT','PENDING_CONFIRMATION','PAYMENT_ISSUE'].includes(booking.status)?<V3TransferPayment booking={booking} read={read}/>
      :booking.status==='PENDING_PAYMENT'?<ActivePayment booking={booking} read={read}/>
      :booking.status==='PENDING_CONFIRMATION'&&booking.booking_flow_version===1?<SubmittedPayment booking={booking} read={read}/>
      :<PaymentState booking={booking}/>}</BookingLayout>;
}
