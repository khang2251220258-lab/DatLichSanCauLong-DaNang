import { BookingTermsConsent } from '../bookings/BookingTermsConsent';
/* oxlint-disable react/set-state-in-effect */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { AccessibleModal } from '../../components/AccessibleModal';
import { errorMessage } from '../../services/api';
import { customerSeriesDetailResponse, customerSeriesListResponse, facilityDetailResponse, ownerSeriesActionResponse, ownerSeriesDetailResponse, ownerSeriesListResponse, recurringCreateResponse, recurringOccurrenceCancellationResponse, recurringQuoteResponse } from '../../services/responseValidators';
import { useAuth } from '../auth/useAuth';
import { BookingLayout } from '../bookings/BookingUI';
import { ServerCountdown } from '../bookings/ServerCountdown';
import { useBookingRead } from '../bookings/useBookingRead';
import { money } from '../facilities/detailRules';
import { usePublicRead } from '../facilities/usePublicRead';
import { OwnerLayout, OwnerPager } from '../owner/OwnerShared';
import { CustomerRefundPanel } from '../refunds/RefundPanels';
import { TermsSeriesActions } from './TermsSeriesActions';
import './recurring.css';

const labels={PENDING_PAYMENT:'Chờ thanh toán',PENDING_CONFIRMATION:'Chờ chủ sân xác nhận',CONFIRMED:'Đã xác nhận',COMPLETED:'Đã hoàn thành',CANCELLED:'Đã hủy',REJECTED:'Đã từ chối',EXPIRED:'Đã hết hạn'};
const weekdays=['','Thứ Hai','Thứ Ba','Thứ Tư','Thứ Năm','Thứ Sáu','Thứ Bảy','Chủ Nhật'];
const validStatuses=new Set(['PENDING_CONFIRMATION','CONFIRMED','REJECTED','EXPIRED']);
const statusBadge=status=><span className={'rc-status rc-'+status.toLowerCase()}>{labels[status]||'Không xác định'}</span>;
const dateLabel=value=>new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(value+'T00:00:00+07:00'));
const occurrenceDate=value=>new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',weekday:'short',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(value));

function seriesError(error){if(error?.code==='SLOT_UNAVAILABLE')return 'Lịch vừa được người khác đặt hoặc thay đổi. Vui lòng tìm lại lịch cố định.';if(error?.status===409)return 'Lịch cố định không còn hợp lệ theo trạng thái mới nhất. Vui lòng kiểm tra lại điều kiện tìm kiếm.';return errorMessage(error);}
function Summary({series,customer=false}){return <section className="rc-card rc-summary">{customer&&(series.booking_contract==='TERMS_V2'?<dl className="rc-facts rc-owner-customer"><div><dt>Khách hàng</dt><dd>{series.customer.full_name}</dd></div><div><dt>Số điện thoại khách hàng</dt><dd>{series.customer.phone??'Chưa cập nhật'}</dd></div></dl>:<div className="rc-customer"><small>Khách hàng</small><strong>{series.customer.full_name}</strong>{series.customer.phone&&<span>{series.customer.phone}</span>}</div>)}<div className="rc-summary-head"><div><p className="rc-code">LỊCH CỐ ĐỊNH #{series.id}</p><h2>{series.facility.name}</h2><p>{series.facility.address}</p></div>{statusBadge(series.status)}</div><dl className="rc-facts"><div><dt>Sân</dt><dd>{series.court.name}</dd></div><div><dt>Lịch hàng tuần</dt><dd>{weekdays[series.weekday]} · {series.start_time}–{series.end_time}</dd></div><div><dt>Khoảng ngày</dt><dd>{dateLabel(series.start_date)} – {dateLabel(series.end_date)}</dd></div><div><dt>Số buổi</dt><dd>{series.occurrence_count} buổi</dd></div></dl></section>}
function MoneySummary({series}){return <section className="rc-card"><h2>Chi phí toàn bộ lịch</h2><dl className="rc-money"><div><dt>Tổng tiền</dt><dd>{money(series.total_amount)}</dd></div>{series.booking_contract!=='TERMS_V2'&&<><div><dt>Tiền cọc 30%</dt><dd>{money(series.deposit_amount)}</dd></div><div><dt>Còn lại 70%</dt><dd>{money(series.remaining_amount)}</dd></div></>}</dl></section>}
const timeLabel=value=>new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour:'2-digit',minute:'2-digit'}).format(new Date(value));
const deadlineLabel=value=>new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour:'2-digit',minute:'2-digit',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(value));
const blockText={INVALID_BOOKING_STATE:'Buổi này không còn ở trạng thái có thể hủy.',CANCELLATION_POLICY_NOT_CONFIGURED:'Buổi này không có chính sách hủy đã lưu.',CANCELLATION_DEADLINE_PASSED:'Đã quá thời hạn hủy buổi.'};
const refundText={PENDING:'Đang chờ chủ sân hoàn cọc',PROOF_SUBMITTED:'Chủ sân đã gửi minh chứng hoàn tiền',REFUNDED:'Đã hoàn cọc'};
function OccurrenceRefund({item,refresh}){const [open,setOpen]=useState(false),refund=item.refund;if(!refund)return null;return <div className={'rc-refund rc-refund-'+refund.status.toLowerCase()}><div><span className="rc-refund-status">{refundText[refund.status]}</span><strong>{money(refund.amount)}</strong></div>{refund.status==='PENDING'?<p>Chủ sân chưa gửi minh chứng hoàn tiền.</p>:<><button type="button" className="rc-proof-button" aria-expanded={open} onClick={()=>setOpen(value=>!value)}>{open?'Ẩn minh chứng':'Xem minh chứng hoàn tiền'}</button>{open&&<CustomerRefundPanel refund={refund} refresh={refresh}/>}</>}</div>}
function Occurrences({series,owner=false,onCancel,busyId,unresolved,refreshOccurrence,renderOccurrenceAction}){return <section className="rc-card"><div className="rc-section-head"><h2>Các buổi trong lịch</h2><span>{series.occurrences.length}/{series.occurrence_count}</span></div><div className="rc-occurrences" role="list">{series.occurrences.map((item,index)=><article className={item.status==='CANCELLED'?'is-cancelled':''} role="listitem" key={item.booking_id}><div className="rc-occurrence-main"><small>Buổi {index+1} · Booking #{item.booking_id}</small><strong>{occurrenceDate(item.start_at)}</strong><span>{timeLabel(item.start_at)}–{timeLabel(item.end_at)} · {series.facility.name} · {series.court.name}</span><dl className="rc-occurrence-money"><div><dt>Tổng tiền</dt><dd>{money(item.total_amount)}</dd></div>{series.booking_contract!=='TERMS_V2'&&<><div><dt>Tiền cọc</dt><dd>{money(item.deposit_amount)}</dd></div><div><dt>Còn lại</dt><dd>{money(item.remaining_amount)}</dd></div></>}</dl>{series.booking_contract!=='TERMS_V2'&&item.cancellation_deadline&&item.status==='CONFIRMED'&&<p className="rc-deadline">Có thể hủy trước {deadlineLabel(item.cancellation_deadline)}</p>}{series.booking_contract!=='TERMS_V2'&&!item.can_cancel&&item.cancellation_block_reason&&<p className="rc-blocked">{blockText[item.cancellation_block_reason]}</p>}{item.cancelled_at&&<p className="rc-cancel-meta">Hủy bởi {item.cancelled_by==='CUSTOMER'?'khách hàng':'chủ sân'} lúc {deadlineLabel(item.cancelled_at)}{item.cancellation_reason?` · ${item.cancellation_reason}`:''}</p>}{!owner&&series.booking_contract!=='TERMS_V2'&&<OccurrenceRefund item={item} refresh={()=>refreshOccurrence(item.booking_id)}/>}</div><div className="rc-occurrence-action">{statusBadge(item.status)}{renderOccurrenceAction?.(item)}{!owner&&item.can_cancel&&<button type="button" className="rc-cancel-occurrence" disabled={Boolean(busyId)||Boolean(unresolved)} onClick={()=>onCancel(item)}>{busyId===item.booking_id?'Đang xử lý…':'Hủy buổi này'}</button>}</div></article>)}</div></section>}
function CopyButton({value,label}){const [done,setDone]=useState(false);async function copy(){try{await navigator.clipboard.writeText(String(value));setDone(true);setTimeout(()=>setDone(false),1500);}catch{setDone(false);}}return <button type="button" className="rc-copy" onClick={copy} aria-label={'Sao chép '+label}>{done?'Đã sao chép':'Sao chép'}</button>}
function PaymentInstruction({series,meta,receivedAt,refresh}){if(series.booking_contract==='TERMS_V2'||!series.bank)return null;if(series.status!=='PENDING_CONFIRMATION')return null;return <><ServerCountdown expiresAt={series.confirmation_expires_at} serverTime={meta.server_time} receivedAt={receivedAt} sync={refresh} title="Thời gian chủ sân xác nhận còn lại"/><section className="rc-card rc-payment"><div><p className="rc-kicker">HƯỚNG DẪN CHUYỂN TIỀN CỌC</p><h2>Chuyển khoản {money(series.deposit_amount)}</h2><p>Chủ sân sẽ đối chiếu giao dịch và xác nhận toàn bộ lịch cố định.</p></div>{series.bank.qr_image_url&&<img src={series.bank.qr_image_url} alt="Mã QR chuyển khoản tiền cọc"/>}<dl><div><dt>Ngân hàng</dt><dd>{series.bank.bank_name}</dd></div><div><dt>Chủ tài khoản</dt><dd>{series.bank.account_holder}</dd></div><div><dt>Số tài khoản</dt><dd>{series.bank.account_number}<CopyButton value={series.bank.account_number} label="số tài khoản"/></dd></div><div><dt>Số tiền cọc</dt><dd>{money(series.deposit_amount)}<CopyButton value={series.deposit_amount} label="số tiền cọc"/></dd></div><div><dt>Nội dung</dt><dd>{series.transfer_reference}<CopyButton value={series.transfer_reference} label="nội dung chuyển khoản"/></dd></div></dl><p className="rc-note">Lịch cố định không sử dụng upload minh chứng thanh toán.</p></section></>}

function parseIntent(params){const value={court_id:params.get('court_id'),weekday:Number(params.get('weekday')),start_date:params.get('start_date'),end_date:params.get('end_date'),start_time:params.get('start_time'),end_time:params.get('end_time')};return value.court_id&&Number.isInteger(value.weekday)&&value.weekday>=1&&value.weekday<=7&&/^\d{4}-\d{2}-\d{2}$/.test(value.start_date||'')&&/^\d{4}-\d{2}-\d{2}$/.test(value.end_date||'')&&/^(?:[01]\d|2[0-3]):(?:00|30)$/.test(value.start_time||'')&&/^(?:[01]\d|2[0-3]):(?:00|30)$/.test(value.end_time||'')?value:null;}
function expandOccurrenceDates(intent){const dates=[],cursor=new Date(intent.start_date+'T00:00:00Z'),end=new Date(intent.end_date+'T00:00:00Z');while(cursor<=end){const day=cursor.getUTCDay()||7;if(day===intent.weekday)dates.push(cursor.toISOString().slice(0,10));cursor.setUTCDate(cursor.getUTCDate()+1);}return dates;}
function useRecurringQuote(intent,request){
  const requestRef=useRef(request),generation=useRef(0);
  const [revision,setRevision]=useState(0);
  const path=useMemo(()=>intent?'/bookings/recurring/quote?'+new URLSearchParams({...intent,weekday:String(intent.weekday)}):null,[intent]);
  const [state,setState]=useState({key:null,value:null,loading:false,error:null});
  useEffect(()=>{requestRef.current=request;},[request]);
  useEffect(()=>{const version=++generation.current,controller=new AbortController();if(!path){setState({key:null,value:null,loading:false,error:null});return()=>controller.abort();}setState({key:path,value:null,loading:true,error:null});queueMicrotask(async()=>{if(controller.signal.aborted||version!==generation.current)return;try{const value=await requestRef.current(path,{signal:controller.signal,validate:recurringQuoteResponse(intent)});if(!controller.signal.aborted&&version===generation.current)setState({key:path,value,loading:false,error:null});}catch(error){if(!controller.signal.aborted&&version===generation.current&&error?.code!=='REQUEST_CANCELLED')setState({key:path,value:null,loading:false,error});}});return()=>controller.abort();},[path,intent,revision]);
  const refresh=useCallback(()=>setRevision(value=>value+1),[]);
  return state.key===path?{...state,refresh}:{key:path,value:null,loading:Boolean(path),error:null,refresh};
}
export function RecurringConfirm(){
  const auth=useAuth(),navigate=useNavigate(),{facility_id}=useParams(),[params]=useSearchParams(),intent=useMemo(()=>parseIntent(params),[params]),read=usePublicRead('/facilities/'+encodeURIComponent(facility_id),facilityDetailResponse),lock=useRef(false),[busy,setBusy]=useState(false),[createError,setCreateError]=useState({key:null,message:''});
  const court=read.value?.data.courts.find(item=>item.id===intent?.court_id),occurrenceDates=intent?expandOccurrenceDates(intent):[],occurrences=occurrenceDates.length,valid=Boolean(intent&&court&&occurrences>0&&occurrences<=14);
  const [acceptedRevision,setAcceptedRevision]=useState(null);
  const recoveryKey='bookingRecurringTermsCreate';
  const [recovery,setRecovery]=useState(()=>history.state?.[recoveryKey] ?? null);
  const unknown=recovery?.facilityId===facility_id && recovery?.userId===auth.user?.id && /^[a-f0-9-]{36}$/i.test(recovery?.id || '');
  const saveRecovery=value=>{history.replaceState({...history.state,[recoveryKey]:value},'');setRecovery(value);};
  const quote=useRecurringQuote(valid?intent:null,auth.request),quoteData=quote.value?.data,error=createError.key===quote.key?createError.message:'';
  const termsRequired=quoteData?.booking_contract==='TERMS_V2',terms=quoteData?.booking_terms;
  const accepted=Boolean(terms?.revision && terms.revision===acceptedRevision);
  const ready=valid&&Boolean(quoteData)&&!quote.loading&&!quote.error&&!busy&&!error&&!unknown&&(!termsRequired||accepted);
  async function recover(id){
    if(lock.current || !id)return;
    lock.current=true;setBusy(true);
    try{
      const response=await auth.request('/booking-series/by-create-request/'+encodeURIComponent(id),{validate:customerSeriesDetailResponse});
      saveRecovery(null);
      navigate('/booking-series/'+response.data.id,{replace:true,state:{created:true}});
    }catch{
      setCreateError({key:quote.key,message:'Chưa xác minh được kết quả. Mã yêu cầu cũ vẫn được giữ.'});
    }finally{lock.current=false;setBusy(false);}
  }
  function recheck(){setCreateError({key:quote.key,message:''});quote.refresh();}
  async function create(){
    if(!ready||lock.current)return;
    lock.current=true;setBusy(true);setCreateError({key:quote.key,message:''});
    const id=termsRequired?crypto.randomUUID():null;
    try{
      if(id)saveRecovery({facilityId:facility_id,userId:auth.user.id,id});
      const body=id?{...intent,create_request_id:id,terms_accepted:true,terms_revision:acceptedRevision}:intent;
      const response=await auth.request('/bookings/recurring',{method:'POST',body,validate:recurringCreateResponse});
      if(id)saveRecovery(null);
      navigate('/booking-series/'+response.data.id,{replace:true,state:{created:true}});
    }catch(cause){
      if(!cause.status||cause.status>=500||cause.code==='INVALID_RESPONSE'){
        if(!id){navigate('/booking-series',{replace:true,state:{recovery:true}});return;}
        setCreateError({key:quote.key,message:'Chưa xác định được kết quả. Kiểm tra lại bằng mã yêu cầu cũ.'});
      } else {
        if(id)saveRecovery(null);
        setCreateError({key:quote.key,message:cause.code==='PENDING_OCCURRENCE_LIMIT_REACHED'?errorMessage(cause):seriesError(cause)});
      }
    } finally{lock.current=false;setBusy(false);}
  }
  if (intent && params.get('resume')==='1' && (read.error?.status===404 || (read.value && !court)
    || ['SLOT_UNAVAILABLE','COURT_UNAVAILABLE','FACILITY_UNAVAILABLE','BOOKING_IN_PAST'].includes(quote.error?.code))) {
    const search = new URLSearchParams({mode:'recurring', ...intent});
    search.delete('court_id');
    return <Navigate to={'/facilities?'+search} replace state={{bookingSelectionUnavailable:true}} />;
  }
  const unavailable=quote.error?seriesError(quote.error):'';
  return <BookingLayout><Link className="bk-back" to="/facilities?mode=recurring">← Quay lại tìm lịch</Link><header className="rc-page-head"><p className="rc-kicker">ĐẶT LỊCH CỐ ĐỊNH</p><h1>Xác nhận lịch cố định</h1><p>Kiểm tra thông tin từng buổi trước khi gửi yêu cầu.</p></header>{read.loading?<div className="rc-state" role="status">Đang tải thông tin lịch…</div>:read.error?<div className="rc-state error" role="alert">{errorMessage(read.error)}</div>:!valid?<div className="rc-state error" role="alert">Thông tin lịch cố định không còn hợp lệ. Vui lòng tìm lại lịch.</div>:<div className="rc-confirm-grid"><section className="rc-card"><h2>{read.value.data.name}</h2><p>{read.value.data.address}</p><dl className="rc-facts"><div><dt>Sân</dt><dd>{court.name}</dd></div><div><dt>Lịch hàng tuần</dt><dd>{weekdays[intent.weekday]} · {intent.start_time}–{intent.end_time}</dd></div><div><dt>Khoảng ngày</dt><dd>{dateLabel(intent.start_date)} – {dateLabel(intent.end_date)}</dd></div><div><dt>Số buổi dự kiến</dt><dd>{occurrences} buổi</dd></div></dl><section className="rc-confirm-occurrences" aria-labelledby="recurring-occurrences-title"><div className="rc-confirm-occurrences-head"><h3 id="recurring-occurrences-title">Chi tiết {occurrences} buổi</h3><span>{occurrences} buổi</span></div><ol>{occurrenceDates.map((date,index)=><li key={date}><span className="rc-occurrence-number">Buổi {index+1}</span><strong>{dateLabel(date)}</strong><span>{intent.start_time}–{intent.end_time}</span><span className="rc-occurrence-price">{quoteData?money(quoteData.occurrences[index].total_amount):'Đang tính giá…'}</span><span className="rc-occurrence-check">{quoteData?'Khả dụng tại thời điểm báo giá':'Đang kiểm tra…'}</span></li>)}</ol></section><div className="rc-quote-note" role="note"><strong>Giá và lịch trống</strong><span>Hệ thống sẽ kiểm tra lại giá và lịch trống khi bạn gửi yêu cầu. Xem báo giá không tạo yêu cầu hay giữ sân.</span></div></section><aside className="rc-card rc-confirm-action">{quoteData&&<dl className="rc-quote-summary"><div><dt>Tổng tiền dự kiến</dt><dd>{money(quoteData.total_amount)}</dd></div>{!termsRequired&&<><div><dt>Tiền cọc dự kiến (30%)</dt><dd>{money(quoteData.deposit_amount)}</dd></div><div><dt>Còn lại tại sân</dt><dd>{money(quoteData.remaining_amount)}</dd></div></>}</dl>}<h2>Xác nhận yêu cầu</h2>{termsRequired&&<BookingTermsConsent terms={terms} accepted={accepted} disabled={busy||unknown} onChange={value=>setAcceptedRevision(value?terms.revision:null)}/>}{unknown&&<button type="button" disabled={busy} onClick={()=>void recover(recovery.id)}>Kiểm tra lại kết quả</button>}<p id="recurring-confirm-help">Nếu bất kỳ buổi nào không còn trống, cả yêu cầu sẽ không được tạo. Nếu chưa rõ kết quả, hệ thống sẽ không tự gửi lại.</p>{quote.loading&&<p role="status">Đang kiểm tra giá và khả dụng…</p>}{unavailable&&<p role="alert" className="rc-error">{unavailable}</p>}{error&&<p role="alert" className="rc-error">{error}</p>}<button type="button" className="rc-primary" disabled={!ready} aria-busy={busy||quote.loading} aria-describedby="recurring-confirm-help" onClick={create}>{busy?'Đang tạo lịch…':quote.loading?'Đang kiểm tra…':'Xác nhận đặt lịch cố định'}</button>{error&&<button type="button" className="rc-recheck" disabled={quote.loading||busy} onClick={recheck}>Kiểm tra lại giá và khả dụng</button>}{!ready&&!busy&&!quote.loading&&<small className="rc-disabled-reason">{unavailable?'Không thể xác nhận cho đến khi lịch được tìm lại.':error?'Kiểm tra lại giá và lịch trống để tiếp tục.':'Chỉ có thể xác nhận sau khi báo giá được kiểm tra thành công.'}</small>}</aside></div>}</BookingLayout>;
}

function SeriesTabs({owner=false}){return <nav className="rc-tabs" aria-label="Loại lịch đặt"><Link to={owner?'/owner/bookings':'/bookings'}>Đơn đặt sân</Link><Link className="active" aria-current="page" to={owner?'/owner/booking-series':'/booking-series'}>Lịch cố định</Link></nav>}
function SeriesList({owner=false}){
  const location=useLocation(),[params,setParams]=useSearchParams(),page=Math.max(1,Number(params.get('page'))||1),status=params.get('status')||'',query=new URLSearchParams({page:String(page),page_size:'20'});if(status)query.set('status',status);
  const path=(owner?'/owner/booking-series':'/booking-series')+'?'+query,read=useBookingRead(path,false,owner?ownerSeriesListResponse:customerSeriesListResponse,{cache:true}),envelope=read.value,rows=envelope?.data||[],meta=envelope?.meta;
  const content=<><SeriesTabs owner={owner}/><header className="rc-page-head"><p className="rc-kicker">{owner?'VẬN HÀNH LỊCH ĐẶT':'TÀI KHOẢN KHÁCH HÀNG'}</p><h1>Lịch cố định</h1><p>Theo dõi các yêu cầu đặt sân lặp lại theo tuần.</p></header>{location.state?.recovery&&<p className="rc-note" role="status">Yêu cầu tạo lịch có kết quả chưa xác định. Danh sách dưới đây là trạng thái mới nhất từ máy chủ.</p>}<label className="rc-filter">Trạng thái<select value={status} onChange={event=>{const next=new URLSearchParams();if(event.target.value)next.set('status',event.target.value);next.set('page','1');setParams(next);}}><option value="">Tất cả</option>{[...validStatuses].map(value=><option key={value} value={value}>{labels[value]}</option>)}</select></label>{read.loading&&!envelope?<div className="rc-state" role="status">Đang tải lịch cố định…</div>:read.error&&!envelope?<div className="rc-state error" role="alert"><p>{seriesError(read.error)}</p><button onClick={()=>void read.refresh()}>Thử lại</button></div>:!rows.length?<div className="rc-state"><h2>Chưa có lịch cố định</h2><p>Các lịch đặt lặp lại theo tuần sẽ xuất hiện tại đây.</p>{!owner&&<Link className="rc-primary" to="/facilities?mode=recurring">Tìm lịch cố định</Link>}</div>:<><div className="rc-series-list">{rows.map(series=><SeriesRow key={series.id} series={series} owner={owner} refresh={read.refresh} meta={meta} receivedAt={read.receivedAt ?? 0}/>)}</div>{meta&&<OwnerPager meta={meta} onPage={next=>{const value=new URLSearchParams(params);value.set('page',String(next));setParams(value);}}/>}</>}
  </>;
  return owner?<OwnerLayout><div className="rc-owner-series-list">{content}</div></OwnerLayout>:<BookingLayout><div className="rc-customer-series-list">{content}</div></BookingLayout>;
}
function SeriesRow({series,owner,refresh,meta,receivedAt}){const [action,setAction]=useState(null);return <article className={'rc-series-row'+(owner?' rc-owner-series-row':'')}><div><p className="rc-code">LỊCH #{series.id}</p><h2>{series.facility.name}</h2><p>{series.court.name}</p>{owner&&<p>Khách hàng: {series.customer.full_name}</p>}</div><div><strong>{weekdays[series.weekday]} · {series.start_time}–{series.end_time}</strong><span>{dateLabel(series.start_date)} – {dateLabel(series.end_date)} · {series.occurrence_count} buổi</span></div><div><strong>{money(!owner||series.booking_contract==='TERMS_V2'?series.total_amount:series.deposit_amount)}</strong><span>{!owner||series.booking_contract==='TERMS_V2'?'Giá trị đặt sân':'Tiền cọc'}</span></div><div>{statusBadge(series.status)}<Link to={(owner?'/owner/booking-series/':'/booking-series/')+series.id}>Xem chi tiết →</Link>{owner&&series.booking_contract!=='TERMS_V2'&&series.status==='PENDING_CONFIRMATION'&&<ServerCountdown compact expiresAt={series.confirmation_expires_at} serverTime={meta.server_time} receivedAt={receivedAt} sync={refresh} title="Thời gian xác nhận còn lại"><div className="rc-row-actions"><button onClick={()=>setAction('confirm')}>Xác nhận</button><button onClick={()=>setAction('reject')}>Từ chối</button></div></ServerCountdown>}</div>{action&&<OwnerActionModal series={series} kind={action} onClose={()=>setAction(null)} onDone={refresh}/>}</article>}
export function CustomerSeriesList(){return <SeriesList/>}export function OwnerSeriesList(){return <SeriesList owner/>}

function CustomerOccurrenceCancelModal({series,item,busy,error,onClose,onConfirm}){
  return <AccessibleModal title="Hủy buổi đặt sân?" description="Chỉ buổi này sẽ bị hủy. Các buổi còn lại trong lịch cố định không thay đổi." busy={busy} onClose={onClose} backdropClass="ow-modal-back" className="ow-modal rc-cancel-modal rc-action-dialog">
    <dl>
      <div><dt>Ngày</dt><dd>{occurrenceDate(item.start_at)}</dd></div>
      <div><dt>Thời gian</dt><dd>{timeLabel(item.start_at)}–{timeLabel(item.end_at)}</dd></div>
      <div><dt>Sân</dt><dd>{series.court.name}</dd></div>
      <div><dt>Tiền cọc</dt><dd>{money(item.deposit_amount)}</dd></div>
      <div><dt>Số tiền dự kiến hoàn</dt><dd>{money(item.deposit_amount)}</dd></div>
    </dl>
    <p>Yêu cầu hoàn cọc sẽ được tạo cho đúng buổi này sau khi hủy thành công.</p>
    {error&&<p className="rc-error" role="alert">{error}</p>}
    <div><button type="button" disabled={busy} onClick={onClose}>Quay lại</button><button type="button" className="destructive" disabled={busy} onClick={onConfirm}>{busy?'Đang hủy…':'Hủy buổi này'}</button></div>
  </AccessibleModal>;
}

function SeriesDetail({owner=false}){
  const auth=useAuth(),{series_id}=useParams(),path=(owner?'/owner/booking-series/':'/booking-series/')+encodeURIComponent(series_id),validator=useMemo(()=>owner?ownerSeriesDetailResponse:customerSeriesDetailResponse,[owner]),read=useBookingRead(path,true,validator,{cache:true}),envelope=read.value,series=envelope?.data,[action,setAction]=useState(null),[cancelTarget,setCancelTarget]=useState(null),[cancelBusy,setCancelBusy]=useState(null),[cancelError,setCancelError]=useState(''),[unresolved,setUnresolved]=useState(false),cancelLock=useRef(false);

  function occurrenceFrom(value,bookingId){return value?.data?.occurrences?.find(item=>item.booking_id===bookingId)??null;}
  async function refreshOccurrence(bookingId){
    const result=await read.refresh(),occurrence=occurrenceFrom(result?.value,bookingId);
    return result?.value?{...result,value:{data:{refund:occurrence?.refund??null}}}:result;
  }
  async function reconcileCancellation(item,message){
    const result=await read.refresh(),current=occurrenceFrom(result?.value,item.booking_id);
    if(result?.verified&&current?.status==='CANCELLED'&&current.refund){setCancelTarget(null);setCancelError('');setUnresolved(false);return true;}
    if(result?.verified){setCancelTarget(null);setCancelError(message||'Trạng thái buổi đã thay đổi. Dữ liệu mới nhất đã được đồng bộ.');setUnresolved(false);return false;}
    setCancelTarget(null);setCancelError('Kết quả hủy chưa xác định và chưa thể đồng bộ từ máy chủ. Vui lòng tải lại trạng thái trước khi thao tác tiếp.');setUnresolved(true);return false;
  }
  async function cancelOccurrence(){
    const item=cancelTarget;if(!item||cancelLock.current||unresolved)return;
    cancelLock.current=true;setCancelBusy(item.booking_id);setCancelError('');
    try{
      await auth.request(`/booking-series/${series.id}/occurrences/${item.booking_id}/cancel`,{method:'POST',body:{},validate:recurringOccurrenceCancellationResponse(series.id,item.booking_id,item.deposit_amount)});
      await reconcileCancellation(item);
    }catch(cause){
      if(cause?.status===409||cause?.status===0||cause?.status>=500||cause?.code==='INVALID_RESPONSE')await reconcileCancellation(item,cause?.status===409?'Trạng thái buổi đã thay đổi. Dữ liệu mới nhất đã được đồng bộ.':'');
      else setCancelError(seriesError(cause));
    }finally{cancelLock.current=false;setCancelBusy(null);}
  }
  async function retryAuthoritativeRead(){const result=await read.refresh();if(result?.verified){setUnresolved(false);setCancelError('');}}

  const renderDetail=(termsPanel,renderOccurrenceAction)=><div className={'rc-detail-grid'+(series.booking_contract==='TERMS_V2'?' rc-terms-detail':'')+(owner&&series.booking_contract==='TERMS_V2'&&series.status==='PENDING_CONFIRMATION'?' rc-owner-terms-pending':'')}><div><Summary series={series} customer={owner}/><Occurrences series={series} owner={owner} onCancel={item=>{setCancelError('');setCancelTarget(item);}} busyId={cancelBusy} unresolved={unresolved} refreshOccurrence={refreshOccurrence} renderOccurrenceAction={renderOccurrenceAction}/></div><aside><MoneySummary series={series}/>{!owner&&series.booking_contract==='TERMS_V2'&&series.status==='PENDING_CONFIRMATION'&&<p className="rc-note rc-series-cancel-note">Bạn có thể hủy toàn bộ lịch đang chờ xác nhận. Từng buổi không thể hủy riêng.</p>}{termsPanel}{owner&&series.booking_contract!=='TERMS_V2'&&series.status==='PENDING_CONFIRMATION'&&<section className="rc-card rc-actions"><h2>Xử lý lịch cố định</h2><ServerCountdown compact expiresAt={series.confirmation_expires_at} serverTime={envelope.meta.server_time} receivedAt={read.receivedAt ?? 0} sync={read.refresh} title="Thời gian xác nhận còn lại"><button className="rc-primary" onClick={()=>setAction('confirm')}>Xác nhận</button><button className="rc-danger" onClick={()=>setAction('reject')}>Từ chối</button></ServerCountdown></section>}{!owner&&<PaymentInstruction series={series} meta={envelope.meta} receivedAt={read.receivedAt ?? 0} refresh={read.refresh}/>} {series.status==='REJECTED'&&<section className="rc-card"><h2>Lý do từ chối</h2><p>{series.rejection_reason}</p></section>}</aside></div>;
  const body=<>{owner?<Link className="bk-back" to="/owner/booking-series">← Quay lại lịch cố định</Link>:<Link className="bk-back" to="/booking-series">← Quay lại lịch cố định</Link>}<header className="rc-page-head"><p className="rc-kicker">{owner?'VẬN HÀNH LỊCH ĐẶT':'ĐẶT LỊCH CỐ ĐỊNH'}</p><h1>Chi tiết lịch đặt cố định</h1></header>{read.loading&&!envelope?<div className="rc-state" role="status">Đang tải chi tiết lịch…</div>:read.error&&!envelope?<div className="rc-state error" role="alert"><p>{seriesError(read.error)}</p><button onClick={()=>void read.refresh()}>Thử lại</button></div>:series?<>{read.busy&&<p role="status">Đang đồng bộ trạng thái…</p>}{unresolved&&<div className="rc-state error rc-inline-state" role="alert"><p>Kết quả thao tác chưa xác định. Chức năng hủy được khóa cho đến khi xác minh lại trạng thái máy chủ.</p><button type="button" onClick={retryAuthoritativeRead}>Tải lại trạng thái</button></div>}{cancelError&&!cancelTarget&&!unresolved&&<p className="rc-note" role="status">{cancelError}</p>}{series.booking_contract==='TERMS_V2'?<TermsSeriesActions key={series.id} series={series} owner={owner} serverTime={envelope.meta.server_time} refresh={read.refresh} onOwnerAction={setAction}>{renderDetail}</TermsSeriesActions>:renderDetail()}{action&&<OwnerActionModal series={series} kind={action} onClose={()=>setAction(null)} onDone={read.refresh}/>} {!owner&&cancelTarget&&<CustomerOccurrenceCancelModal series={series} item={cancelTarget} busy={cancelBusy===cancelTarget.booking_id} error={cancelError} onClose={()=>{if(!cancelBusy){setCancelTarget(null);setCancelError('');}}} onConfirm={cancelOccurrence}/>}</>:null}</>;
  return owner?<OwnerLayout>{body}</OwnerLayout>:<BookingLayout>{body}</BookingLayout>}
export function CustomerSeriesDetail(){return <SeriesDetail/>}export function OwnerSeriesDetail(){return <SeriesDetail owner/>}

function OwnerActionModal({series,kind,onClose,onDone}){const auth=useAuth(),lock=useRef(false),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),isReject=kind==='reject';async function submit(){const trimmed=reason.trim();if(isReject&&(!trimmed||[...trimmed].length>500)){setError(!trimmed?'Vui lòng nhập lý do từ chối.':'Lý do không được vượt quá 500 ký tự.');return;}if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await auth.request(`/owner/booking-series/${series.id}/${kind}`,{method:'POST',body:isReject?{rejection_reason:trimmed}:{},validate:ownerSeriesActionResponse(isReject?'REJECTED':'CONFIRMED')});const result=await onDone();if(result?.verified!==false)onClose();}catch(cause){if(cause.status===409||cause.status===0||cause.status>=500){const result=await onDone();if(result?.verified)onClose();else setError('Kết quả chưa xác định và chưa thể đồng bộ. Vui lòng thử tải lại trước khi thao tác tiếp.');}else setError(seriesError(cause));}finally{lock.current=false;setBusy(false);}}return <AccessibleModal title={isReject?'Từ chối lịch cố định':'Xác nhận lịch cố định'} description={isReject?'Toàn bộ lịch sẽ bị từ chối và các khung giờ được giải phóng.':series.booking_contract==='TERMS_V2'?'Xác nhận toàn bộ các buổi trong lịch.':'Xác nhận đã đối chiếu khoản cọc cho toàn bộ lịch.'} busy={busy} onClose={onClose} backdropClass="ow-modal-back" className="ow-modal rc-action-dialog"><p>Lịch #{series.id}{series.booking_contract!=='TERMS_V2'&&<> · Cọc {money(series.deposit_amount)} · {series.transfer_reference}</>}</p>{isReject&&<label>Lý do từ chối *<textarea value={reason} maxLength={500} onChange={event=>{setReason(event.target.value);setError('');}}/><small>{[...reason].length}/500</small></label>}{error&&<p role="alert">{error}</p>}<div><button disabled={busy} onClick={onClose}>Quay lại</button><button className={isReject?'destructive':'primary'} disabled={busy} onClick={submit}>{busy?'Đang xử lý…':isReject?'Xác nhận từ chối':'Xác nhận lịch'}</button></div></AccessibleModal>}
