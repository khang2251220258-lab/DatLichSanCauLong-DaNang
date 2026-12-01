import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useAuth } from '../auth/useAuth';
import { useBookingDraft } from './useBookingDraft';
import { bookingError, estimate, validDraft } from './rules';
import { BookingBack, BookingInfo, BookingLayout, CostSummary } from './BookingUI';
import { BookingTermsConsent } from './BookingTermsConsent';
import '../home/home.css';
import './booking-confirm.css';
import { bookingCreateResponse } from '../../services/responseValidators';
import { clearDirectCreate, directCreateEnabled, directCreateMatchesFacility, directRecoveryFailureMessage, directRecoveryRetryCheck, directRecoveryRetryEnabled, directRecoveryRetryPayload, inspectDirectCreateRecovery, markDirectCreate, prepareDirectCreate, readDirectCreate } from './directCreateRecovery';

function RecoveryDiagnostics({ summary, result, busy, retryReady, retryResult, onCheck, onRetry }) {
  const value=field=>field||'—';
  return <section className="bk-panel" aria-label="Chẩn đoán recovery development">
    <h2>Chẩn đoán recovery (development)</h2>
    <p>Chỉ hiển thị metadata an toàn; không hiển thị UUID đầy đủ, cookie hoặc token.</p>
    <dl>
      <div><dt>Recovery record</dt><dd>{summary.exists?'Có':'Không'}</dd></div>
      <div><dt>Record hợp lệ</dt><dd>{summary.record_valid?'Có':'Không'}</dd></div>
      <div><dt>UUID hợp lệ</dt><dd>{summary.uuid_valid?'Có':'Không'}</dd></div>
      <div><dt>Outcome</dt><dd>{value(summary.outcome)}</dd></div>
      <div><dt>Facility ID</dt><dd>{value(summary.facility_id)}</dd></div>
      <div><dt>Court ID</dt><dd>{value(summary.court_id)}</dd></div>
      <div><dt>Bắt đầu</dt><dd>{value(summary.start_at)}</dd></div>
      <div><dt>Kết thúc</dt><dd>{value(summary.end_at)}</dd></div>
    </dl>
    <button type="button" className="bk-button" disabled={!summary.record_valid||busy} onClick={onCheck}>{busy?'Đang kiểm tra API…':'Kiểm tra recovery bằng API'}</button>
    {result&&<p role="status">{result}</p>}
    {retryReady&&<><p>GET recovery đã trả 404 trong phiên Customer hiện tại. Thao tác dưới đây sẽ gửi lại đúng UUID và intent cũ.</p><button type="button" className="bk-button" disabled={busy} onClick={onRetry}>{busy?'Đang xử lý…':'Thử lại yêu cầu cũ'}</button></>}
    {retryResult&&<p role="alert">{retryResult}</p>}
  </section>;
}

export function BookingConfirm() {
  const { facility_id } = useParams(), navigate = useNavigate();
  const auth = useAuth(), { draft, setDraft } = useBookingDraft(), direct = directCreateEnabled();
  const [acceptedRevision,setAcceptedRevision]=useState(null);
  const terms=draft?.bookingTerms, termsRequired=draft?.termsRequired===true;
  const accepted=Boolean(terms?.revision && terms.revision===acceptedRevision);
  const inFlight=useRef(false), checked=useRef(false), [busy,setBusy]=useState(false), [error,setError]=useState(null);
  const [diagnosticBusy,setDiagnosticBusy]=useState(false),[diagnosticResult,setDiagnosticResult]=useState(null),[retryVerified,setRetryVerified]=useState(false),[retryResult,setRetryResult]=useState(null);
  const [recovery,setRecovery]=useState(()=>direct?readDirectCreate():null);
  const mountedRecovery=useRef(recovery);
  const showDiagnostics = direct && !termsRequired && directRecoveryRetryEnabled();
  const diagnosticSummary = showDiagnostics ? inspectDirectCreateRecovery() : null;
  const back=draft?.return_path||'/facilities/'+encodeURIComponent(facility_id);
  const recover=useCallback(async record=>{if(!record||!directCreateMatchesFacility(record,facility_id))return false;setError(null);try{const result=await auth.request('/bookings/by-create-request/'+encodeURIComponent(record.create_request_id),{validate:bookingCreateResponse});clearDirectCreate(record);setRecovery(null);setDraft(null);navigate('/bookings/'+result.data.id,{replace:true});return true;}catch(failure){setError(failure);setRecovery(markDirectCreate(record,'unknown'));return false;}},[auth,facility_id,navigate,setDraft]);
  async function inspectRecoveryApi(){
    const record=readDirectCreate();if(!record||diagnosticBusy)return;
    setDiagnosticBusy(true);setDiagnosticResult(null);setRetryVerified(false);setRetryResult(null);
    try{const result=await auth.request('/bookings/by-create-request/'+encodeURIComponent(record.create_request_id),{validate:bookingCreateResponse});setDiagnosticResult('API: Tìm thấy booking, trạng thái '+result.data.status+'. Recovery record chưa bị thay đổi.');}
    catch(failure){const check=directRecoveryRetryCheck(record,{facilityId:facility_id,user:auth.user});setDiagnosticResult(failure.status===404?'API: Không tìm thấy booking thuộc Customer hiện tại theo mã recovery. Recovery record chưa bị thay đổi.':'API: Chưa thể xác minh recovery ('+(failure.code||'API_ERROR')+'). Recovery record chưa bị thay đổi.');if(failure.status===404&&check.allowed)setRetryVerified(true);else if(failure.status===404&&check.reason==='BOOKING_IN_PAST')setRetryResult('Khung giờ của yêu cầu cũ đã qua. Không thể gửi lại và hệ thống không tự đổi sang thời gian khác.');}
    finally{setDiagnosticBusy(false);}
  }
  async function retryOldRequest(){
    const record=readDirectCreate(),check=directRecoveryRetryCheck(record,{facilityId:facility_id,user:auth.user});setRetryResult(null);
    if(!retryVerified||!check.allowed){setRetryVerified(false);setRetryResult(check.reason==='BOOKING_IN_PAST'?'Khung giờ của yêu cầu cũ đã qua. Không thể gửi lại.':'Chưa đủ điều kiện an toàn để thử lại yêu cầu cũ.');return;}
    setDiagnosticBusy(true);
    try{
      try{const found=await auth.request('/bookings/by-create-request/'+encodeURIComponent(record.create_request_id),{validate:bookingCreateResponse});clearDirectCreate(record);setDraft(null);navigate('/bookings/'+found.data.id,{replace:true});return;}
      catch(failure){if(failure.status!==404)throw failure;}
      const latest=directRecoveryRetryCheck(readDirectCreate(),{facilityId:facility_id,user:auth.user});if(!latest.allowed)throw Object.assign(new Error(latest.reason),{code:latest.reason});
      const result=await auth.request('/bookings',{method:'POST',body:directRecoveryRetryPayload(record),validate:bookingCreateResponse});clearDirectCreate(record);setDraft(null);navigate('/bookings/'+result.data.id,{replace:true});
    }catch(failure){setRetryVerified(false);setRetryResult(failure.code==='BOOKING_IN_PAST'||failure.code==='BOOKING_TOO_FAR'?'Khung giờ của yêu cầu cũ không còn hợp lệ. UUID và intent cũ vẫn được giữ nguyên.':'Yêu cầu cũ chưa được xác minh thành công. UUID và intent cũ vẫn được giữ; hãy kiểm tra recovery lại.');}
    finally{setDiagnosticBusy(false);}
  }
  const diagnostics=showDiagnostics?<RecoveryDiagnostics summary={diagnosticSummary} result={diagnosticResult} busy={diagnosticBusy} retryReady={directRecoveryRetryEnabled()&&retryVerified} retryResult={retryResult} onCheck={()=>void inspectRecoveryApi()} onRetry={()=>void retryOldRequest()}/>:null;
  useEffect(()=>{const record=mountedRecovery.current;if(!direct||checked.current||!record||!directCreateMatchesFacility(record,facility_id))return;checked.current=true;setBusy(true);void recover(record).finally(()=>setBusy(false));},[direct,facility_id,recover]);
  if(!validDraft(draft,facility_id)){
    if(direct&&recovery&&directCreateMatchesFacility(recovery,facility_id))return <BookingLayout confirmation><h1>Xác nhận đặt sân</h1><div role="alert" className="bk-error"><p>Chưa xác định được kết quả tạo booking. Hệ thống chỉ kiểm tra lại bằng mã yêu cầu cũ và không gửi thêm yêu cầu tạo booking.</p>{error&&<p>{directRecoveryFailureMessage(error)}</p>}<button className="bk-button" disabled={busy} onClick={()=>{setBusy(true);void recover(recovery).finally(()=>setBusy(false));}}>{busy?'Đang kiểm tra…':'Kiểm tra lại kết quả'}</button> <Link to="/bookings">Lịch đặt sân của tôi</Link></div>{diagnostics}</BookingLayout>;
    return <BookingLayout confirmation><h1>Xác nhận đặt sân</h1><p role="alert">Thông tin khung giờ đã chọn không còn. Vui lòng quay lại cơ sở để chọn lại.</p><BookingBack to={back}>Chọn lại khung giờ</BookingBack>{diagnostics}</BookingLayout>;
  }
  const activeRecovery=direct&&directCreateMatchesFacility(recovery,facility_id)?recovery:null;
  const unknown=direct?activeRecovery?.outcome==='unknown':draft.outcome==='unknown',pending=direct?activeRecovery?.outcome==='pending':draft.outcome==='pending';
  async function submit(){if(inFlight.current||unknown||pending||termsRequired&&(!direct||!accepted))return;inFlight.current=true;setBusy(true);setError(null);const record=direct?prepareDirectCreate(draft):null;if(direct)setRecovery(record);else setDraft({...draft,outcome:'pending'});try{const{court_id,start_at,end_at}=draft.selection;const body=direct?{court_id,start_at,end_at,create_request_id:record.create_request_id,...(termsRequired?{terms_accepted:true,terms_revision:acceptedRevision}:{})}:{court_id,start_at,end_at};const result=await auth.request('/bookings',{method:'POST',body,validate:bookingCreateResponse});if(direct)clearDirectCreate(record);setDraft(null);navigate('/bookings/'+result.data.id+(!direct&&result.data.booking_flow_version!==1?'/payment':''),{replace:true});}catch(failure){if(direct&&(!failure.status||failure.status>=500)){const value=markDirectCreate(record,'unknown');setRecovery(value);await recover(value);}else{if(direct){clearDirectCreate(record);setRecovery(null);}else setDraft({...draft,outcome:!failure.status||failure.status>=500?'unknown':'failed'});setError(failure);}}finally{inFlight.current=false;setBusy(false);}}
  const booking={...draft.selection,facility_name_snapshot:draft.facility.name,facility_address_snapshot:draft.facility.address,court_name_snapshot:draft.court.name};
  return <BookingLayout confirmation><BookingBack to={back}>Quay lại</BookingBack><h1>Xác nhận đặt sân</h1><p className="bk-subtitle">Kiểm tra kỹ thông tin trước khi tạo yêu cầu đặt sân.</p><div className="bk-columns"><BookingInfo booking={booking} slots={draft.slots} confirming/><aside><CostSummary amounts={estimate(draft.slots)} totalOnly={termsRequired} estimated>{termsRequired&&<BookingTermsConsent terms={terms} accepted={accepted} disabled={busy||pending||unknown} onChange={value=>setAcceptedRevision(value?terms.revision:null)}/>}<p className="bk-notice">Giá và lịch trống sẽ được máy chủ kiểm tra lại khi tạo booking.</p>{direct&&<p className="bk-notice">Sau khi gửi yêu cầu, bạn có thể liên hệ chủ sân qua thông tin lưu trong đặt sân. Yêu cầu sẽ chờ chủ sân xác nhận.</p>}{unknown?<div role="alert" className="bk-error"><p>Chưa xác định được kết quả. Không gửi lại yêu cầu này.</p>{error&&<p>{directRecoveryFailureMessage(error)}</p>}{direct&&<button className="bk-button" disabled={busy} onClick={()=>{setBusy(true);void recover(activeRecovery).finally(()=>setBusy(false));}}>Kiểm tra lại kết quả</button>} <Link to="/bookings">Lịch đặt sân của tôi</Link></div>:error&&<div className="bk-error" role="alert"><p>{bookingError(error)}</p>{error.code==='SLOT_UNAVAILABLE'&&<p>Quay lại để kiểm tra lịch mới nhất.</p>}{error.code==='BOOKING_TERMS_REVISION_STALE'&&<p>Quay lại cơ sở để đọc và đồng ý với điều khoản mới trước khi gửi yêu cầu.</p>}{error.code==='PENDING_BOOKING_LIMIT_REACHED'&&<Link to="/bookings">Xem các booking đang chờ</Link>}</div>}{pending&&!busy&&<p role="status">Yêu cầu đang được xử lý. Không gửi lại; hệ thống sẽ kiểm tra bằng cùng mã yêu cầu.</p>}<button className="fl-primary bk-full" aria-busy={busy||pending} disabled={busy||pending||unknown||!!error||termsRequired&&(!direct||!accepted)} onClick={submit}>{busy||pending?'Đang tạo yêu cầu…':'Xác nhận đặt sân'}</button></CostSummary></aside></div>{diagnostics}</BookingLayout>;
}
