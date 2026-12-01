import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { useAuth } from '../auth/useAuth';
import { useBookingDraft } from '../bookings/useBookingDraft';
import { errorMessage } from '../../services/api';
import { availabilityResponse, facilityDetailResponse } from '../../services/responseValidators';
import { Header, Footer } from './PublicLayout';
import { labels, localDate, localTime, money, selectionFrom } from './detailRules';
import './facilities.css';
import './detail.css';
import '../home/home.css';
import { estimate } from '../bookings/rules';
import { addDays } from './guestSearch';
import { usePublicRead } from './usePublicRead';
import { listReturnPath, matchingCourtIds, searchContext } from './guestSearch';
import { illustrationForDemoId, illustrationForFacilityId } from './demoFacilityIllustrations';
function Failure({ error, retry, availability=false }) {
  let message = errorMessage(error);
  if(error.status === 404) message = availability ? 'Sân hoặc cơ sở không còn khả dụng. Vui lòng chọn lại hoặc tải lại trang.' : 'Không tìm thấy cơ sở hoặc cơ sở không còn công khai.';
  if(availability && error.status === 409) message = error.code === 'PRICE_NOT_CONFIGURED' ? 'Bảng giá chưa hợp lệ. Chưa thể hiển thị lịch trống.' : 'Giờ hoạt động chưa được cấu hình hợp lệ.';
  if(error.status === 422) message = availability ? 'Ngày hoặc thông tin sân không hợp lệ. Vui lòng chọn lại ngày.' : 'Mã cơ sở không hợp lệ.';
  return <div role="alert" className="fl-state">{!availability && <h1>Chi tiết cơ sở</h1>}<p>{message}</p><button onClick={retry}>Thử lại</button>{!availability && <Link to="/facilities">Về danh sách sân</Link>}</div>;
}
function Photo({ url, name, eager = false }) {
  const [failed,setFailed] = useState(false);
  return failed ? <div className="fd-no-image">Không tải được ảnh</div> : <img src={url} alt={name} loading={eager ? 'eager' : 'lazy'} decoding="async" onError={()=>setFailed(true)} />;
}
function ImageCredit({ image }) {
  if (!image || (!image.attribution_text && !image.author_credit && !image.source_url)) return null;
  const text = image.attribution_text || image.author_credit || 'Nguồn ảnh';
  return <small className="fd-image-credit">{image.source_url ? <a href={image.source_url} target="_blank" rel="noreferrer">{text}</a> : text}{image.permission_status==='USER_ATTESTED_PERMISSION'&&' · Quyền sử dụng do người cung cấp ảnh xác nhận'}</small>;
}
function Gallery({ images, name, illustration }) {
  const gallery = images.length ? images : illustration ? [{url:illustration.path,is_illustrative:true}] : [];
  if (!gallery.length) return <div className="fd-gallery fd-gallery-empty"><div className="fd-no-image">Chưa có ảnh cơ sở</div></div>;
  const visible = gallery.slice(0, 5), remaining = gallery.length - visible.length;
  return <section className={`fd-gallery fd-gallery-count-${Math.min(gallery.length, 5)}`} aria-label={`Hình ảnh ${name}`}>
    <div className="fd-gallery-primary"><Photo url={visible[0].url} eager name={visible[0].is_illustrative?`Ảnh minh họa cho ${name}`:`${name} — ảnh chính`}/><ImageCredit image={visible[0]}/></div>
    {visible.length > 1 && <div className="fd-gallery-secondary">{visible.slice(1).map((image,index)=><div className="fd-gallery-cell" key={image.asset_external_key || image.url}>
      <Photo url={image.url} name={image.is_illustrative?`Ảnh minh họa cho ${name}`:`${name} — ảnh ${index+2}`}/>
      <ImageCredit image={image}/>
      {remaining > 0 && index === visible.length-2 && <span className="fd-gallery-more">+{remaining} ảnh</span>}
    </div>)}</div>}
  </section>;
}
function SlotPicker({ data, date, facility, court, context, returnPath, bookingEnabled = true }) {
  const auth = useAuth(), navigate = useNavigate(), {draft,setDraft} = useBookingDraft();
  const [indices,setIndices] = useState(() => {
    const source = draft?.facility.id === facility.id && draft.restore !== false && draft.selection.court_id === court.id ? {start_at:draft.selection.start_at,end_at:draft.selection.end_at} : context && context.date === date ? context : null;
    if(!source)return [];
    const restored = data.slots.flatMap((slot,index) => {
      const matches = source.start_at ? slot.start_at >= source.start_at && slot.end_at <= source.end_at : localTime(slot.start_at) >= source.start_time && localTime(slot.end_at) <= source.end_time;
      return matches && slot.state === 'AVAILABLE' ? [index] : [];
    });
    const range = selectionFrom(data.slots, restored, court.id, date);
    if(!range)return [];
    return source.start_at ? range.start_at===source.start_at&&range.end_at===source.end_at?restored:[] : localTime(range.start_at)===source.start_time&&localTime(range.end_at)===source.end_time?restored:[];
  }), [error,setError] = useState('');
  const selection = selectionFrom(data.slots, indices, data.court_id, date);
  const selectedSlots = [...indices].sort((a,b)=>a-b).map(i=>data.slots[i]);
  const amount = selection ? estimate(selectedSlots)?.total_amount : null;
  const allowed = auth.status === 'guest' || (auth.status === 'authenticated' && auth.user.capabilities.includes('CUSTOMER'));
  function proceed() {
    if (!bookingEnabled || !selection || !allowed) return;
    if (['unknown','pending'].includes(draft?.outcome)) { setError('Yêu cầu trước chưa xác định kết quả. Hãy kiểm tra Lịch đặt sân của tôi trước khi đặt tiếp.'); return; }
    const confirmation='/facilities/'+facility.id+'/booking-confirm';
    if (auth.status === 'guest') {
      const intent = new URLSearchParams({court_id:court.id, date, start_time:localTime(selection.start_at), end_time:localTime(selection.end_at)});
      navigate('/login',{state:{from:confirmation+'?'+intent}});
      return;
    }
    setDraft({ facility:{id:facility.id,name:facility.name,address:facility.address}, court:{id:court.id,name:court.name}, selection, slots:selectedSlots, return_path:returnPath, ...(typeof facility.terms_available==='boolean' ? {termsRequired:true,bookingTerms:facility.booking_terms} : {}) });
    navigate(confirmation);
  }
  function toggle(i) {
    const next = indices.includes(i) ? indices.filter(v=>v!==i) : [...indices,i];
    if(next.length && !selectionFrom(data.slots,next,data.court_id,date)) { setError('Chỉ chọn 1–6 khung giờ liên tiếp cùng sân và cùng ngày; không để khoảng hở.'); return; }
    if (!['unknown','pending'].includes(draft?.outcome)) setDraft(null);
    setIndices(next); setError('');
  }
  return <><div className="fd-legend" aria-label="Chú thích trạng thái khung giờ">{Object.entries(labels).map(([state,label])=><span key={state}><i className={'fd-dot '+state} aria-hidden="true"/>{label}</span>)}<span><i className="fd-dot selected" aria-hidden="true"/>Đang chọn</span></div>
    {!data.slots.length ? <p role="status" className="fd-empty-slots">Không có khung giờ trong ngày này.</p> : <div className="fd-slots">{data.slots.map((slot,i)=><button key={slot.start_at} className={'fd-slot '+slot.state+(indices.includes(i)?' selected':'')} disabled={!bookingEnabled || slot.state!=='AVAILABLE'} aria-pressed={indices.includes(i)} aria-label={`${localTime(slot.start_at)}–${localTime(slot.end_at)}, ${labels[slot.state]}, ${money(slot.slot_amount)}`} onClick={()=>toggle(i)}><strong>{localTime(slot.start_at)}</strong><span>{money(slot.slot_amount)}</span><small>{labels[slot.state]}</small></button>)}</div>}
    {error && <p role="alert" className="fd-selection-error">{error}</p>}
    <div className="fd-selection-summary">
      <div>{selection ? <p role="status"><strong>Đang chọn {localTime(selection.start_at)}–{localTime(selection.end_at)}</strong><span>{indices.length} slot · Chưa giữ chỗ</span></p> : <p><strong>Chọn khung giờ muốn đặt</strong><span>Tối đa 6 slot liên tiếp trên cùng sân.</span></p>}</div>
      {!!indices.length && <button className="fd-clear-selection" onClick={()=>{setIndices([]);setError('');if(!['unknown','pending'].includes(draft?.outcome))setDraft(null);}}>Bỏ chọn</button>}
    </div>
    <div className="fd-booking-action">{amount != null && <p className="fd-total"><span>Tổng giá trị dự kiến</span><strong>{money(amount)}</strong></p>}<p className="fd-hint">Lịch chỉ phản ánh thời điểm kiểm tra, không bảo đảm đặt sân thành công.</p>
    <button className="fl-primary fd-booking-cta" disabled={!bookingEnabled || !selection || !allowed} onClick={proceed}>{bookingEnabled ? 'Tiếp tục đặt sân ›' : 'Đặt sân tạm thời chưa mở'}</button></div>
    {!bookingEnabled && <p role="status">Website hiện chỉ mở tra cứu cơ sở và lịch trống. Chức năng đặt sân sẽ được mở sau khi hệ thống Booking hoàn tất nâng cấp.</p>}
    {bookingEnabled && auth.status === 'guest' && <p>Đăng nhập để tiếp tục với sân và khung giờ đang chọn. Hệ thống vẫn kiểm tra lại lịch khi tạo booking.</p>}
    {bookingEnabled && auth.status === 'authenticated' && !allowed && <p>Tài khoản không có quyền đặt sân cá nhân.</p>}
    {draft?.outcome === 'unknown' && <p><Link to="/bookings">Lịch đặt sân của tôi</Link> · <button onClick={()=>{setDraft(null);setIndices([]);setError('');}}>Đã kiểm tra lịch, chọn lại</button></p>}
  </>;
}
function Availability({ court, date, facility, context, returnPath, provisional, bookingEnabled }) {
  const path='/courts/'+encodeURIComponent(court.id)+'/availability?'+new URLSearchParams({date});
  // A provisional request may already be in flight from an interval-search
  // hint. The Detail response has validated the Court before this component is
  // rendered, so the result cannot be exposed for an unverified URL value.
  const fallback = usePublicRead(provisional ? null : path, availabilityResponse, { cache:false });
  const request = provisional || fallback;
  return <>{request.busy&&request.value&&<p role="status" className="fd-availability-status">Đang cập nhật lịch trống…</p>}{request.refreshError&&request.value&&<div className="fl-state" role="alert"><p>Không thể cập nhật lịch mới nhất. Lịch gần nhất vẫn được hiển thị để tham khảo.</p><button onClick={()=>void request.refresh()}>Thử lại</button></div>}<div aria-busy={request.loading}>{request.loading ? <p role="status" className="fd-availability-status">Đang tải lịch trống…</p> : request.error ? <Failure error={request.error} retry={request.retry} availability /> : <SlotPicker key={request.key} data={request.value.data} date={date} facility={facility} court={court} context={context} returnPath={returnPath} bookingEnabled={bookingEnabled}/>}</div>{(request.loading || request.error) && <div className="fd-booking-action"><button className="fl-primary fd-booking-cta" disabled>{bookingEnabled ? 'Tiếp tục đặt sân ›' : 'Đặt sân tạm thời chưa mở'}</button></div>}</>;
}
function DetailContent({ envelope, params, provisional, discardProvisional, bookingEnabled }) {
  const f = envelope.data;
  const previewOnly = f.booking_eligibility === 'PREVIEW_ONLY';
  const recurringContext = params.get('mode') === 'recurring';
  const termsV2 = typeof f.terms_available === 'boolean';
  const effectiveBookingEnabled = bookingEnabled && !previewOnly;
  const {draft,setDraft} = useBookingDraft();
  function clearSavedSelection() {
    setDraft(['unknown','pending'].includes(draft?.outcome) ? {...draft,restore:false} : null);
  }
  const courts = [...f.courts].sort((a,b)=>BigInt(a.id)<BigInt(b.id)?-1:BigInt(a.id)>BigInt(b.id)?1:0);
  const context=searchContext(params), matched=matchingCourtIds(params,courts);
  const returnPath=`/facilities/${encodeURIComponent(f.id)}${params.size?`?${params}`:''}`;
  const saved = draft?.facility.id === f.id ? draft : null;
  const [courtId,setCourtId] = useState(courts.some(c=>c.id===saved?.court.id) ? saved.court.id : matched[0] || courts[0]?.id || '');
  const today = localDate(envelope.meta.server_time);
  const [date,setDate] = useState(saved && localDate(saved.selection.start_at) >= today ? localDate(saved.selection.start_at) : context?.date || today);
  const court = courts.find(c=>c.id===courtId);
  function changeCourt(nextCourtId) {
    if(nextCourtId===courtId)return;
    discardProvisional();
    clearSavedSelection();
    setCourtId(nextCourtId);
  }
  function changeDate(nextDate) {
    discardProvisional();
    clearSavedSelection();
    setDate(nextDate);
  }
  const acceptedProvisional=provisional?.hint.courtId===courtId&&provisional.hint.date===date&&matched.includes(courtId)?provisional.read:null;
  const illustration = f.data_classification === 'SYNTHETIC_GRADUATION_DEMO' && !previewOnly
    ? illustrationForDemoId(f.external_key) : illustrationForFacilityId(f.id);
  const minimumRate=f.price_rules.reduce((minimum,rule)=>minimum===null||Number(rule.hourly_rate)<minimum?Number(rule.hourly_rate):minimum,null);
  return <><header className="fd-hero"><div><span className="fd-section-kicker">Cơ sở cầu lông</span>{previewOnly&&<span className="fl-preview-badge">Chỉ xem trước · Không nhận đặt sân</span>}<h1>{f.name}</h1><div className="fd-summary"><span className="fl-district">⌖ {f.district}</span><span>{f.address}</span></div></div><dl className="fd-key-facts"><div><dt>Sân đang hoạt động</dt><dd>{courts.length}</dd></div><div><dt>Giờ mở cửa</dt><dd>{f.opening_time}–{f.closing_time}</dd></div><div><dt>Giá tham khảo</dt><dd>{minimumRate===null?'Chưa công bố':`Từ ${money(minimumRate)}/giờ`}</dd></div></dl></header>
    {context&&<p className="fd-search-context" role="status">Đang kiểm tra lại lịch cho {context.date}, {context.start_time}–{context.end_time}. Các sân được đánh dấu đã phù hợp tại thời điểm tìm kiếm.</p>}<Gallery images={f.gallery} name={f.name} illustration={illustration}/>
    <div className="fd-columns"><div><section className="fd-panel"><h2>Chọn sân</h2><p>Chọn sân con để xem lịch tương ứng.</p><div className="fd-courts">{courts.map(c=><button key={c.id} aria-pressed={courtId===c.id} onClick={()=>changeCourt(c.id)}>{c.name}{matched.includes(c.id)?<small>Phù hợp theo tìm kiếm</small>:null}{courtId===c.id?' ✓':' ›'}</button>)}</div>{!courts.length && <p role="status">Chưa có sân đang hoạt động.</p>}</section>
      {recurringContext&&<section className="fd-panel"><h2>Lịch cố định</h2><p>Quay lại kết quả để chọn sân và tiếp tục đặt toàn bộ lịch đã tìm.</p><Link className="fl-primary" to={listReturnPath(params)}>Về kết quả lịch cố định</Link></section>}{court && !recurringContext && <section className="fd-panel fd-availability-panel"><div className="fd-calendar-heading"><div className="fd-calendar-title"><span className="fd-section-kicker">Chọn thời gian</span><h2>Lịch trống</h2><p><span>Sân đang chọn</span><strong>{court.name}</strong></p></div><label><span>Chọn ngày</span><input type="date" value={date} min={today} onChange={e=>changeDate(e.target.value)}/></label><div className="fd-date-shortcuts" aria-label="Chọn nhanh ngày"><button type="button" aria-pressed={date===today} onClick={()=>{if(date!==today)changeDate(today);}}>Hôm nay</button><button type="button" aria-pressed={date===addDays(today,1)} onClick={()=>{if(date!==addDays(today,1))changeDate(addDays(today,1));}}>Ngày mai</button></div></div>{date ? <Availability key={courtId+date} court={court} date={date} facility={f} context={context} returnPath={returnPath} provisional={acceptedProvisional} bookingEnabled={effectiveBookingEnabled}/> : <p role="alert">Vui lòng chọn ngày.</p>}{previewOnly&&<p className="fd-preview-notice" role="status">Cơ sở mô phỏng này chỉ dùng để xem giao diện và dữ liệu tham khảo. Backend cũng từ chối mọi yêu cầu tạo booking.</p>}</section>}
    </div><aside><section className="fd-panel fd-side-panel"><h2>Tiện ích</h2>{f.amenities.length ? <ul className="fd-amenities">{f.amenities.map(a=><li key={a.id}>{a.name}</li>)}</ul> : <p>Chưa có tiện ích được công bố.</p>}</section>
      <section className="fd-panel fd-side-panel"><h2>Bảng giá</h2>{f.price_rules.length ? <ul className="fd-prices">{f.price_rules.map(r=><li key={r.id}><span>{r.start_time} – {r.end_time}</span><strong>{money(r.hourly_rate)}/giờ</strong></li>)}</ul> : <p>Chưa có bảng giá.</p>}</section>
      {termsV2 ? <section className="fd-panel fd-side-panel"><h2>Điều khoản cơ sở</h2>{f.terms_available&&f.booking_terms ? <><p className="fd-terms">{f.booking_terms.text}</p><p>Bạn sẽ xác nhận điều khoản ở bước xác nhận đặt sân.</p></> : <p>Chưa có điều khoản được công bố.</p>}</section> : <section className="fd-panel fd-side-panel"><h2>Chính sách hủy</h2><p className="fd-policy">{f.cancellation_policy ? `Với booking đã xác nhận, khách chỉ được hủy trước mốc ${f.cancellation_policy.cutoff_hours} giờ so với giờ chơi (không gồm đúng mốc), theo chính sách được lưu khi đặt. Các trạng thái khác áp dụng quy định riêng.` : 'Chưa có chính sách hủy được công bố; không có nghĩa là được hủy tự do.'}</p></section>}{!previewOnly&&/^\+?[0-9]{8,15}$/u.test(f.phone??'')&&<section className="fd-panel fd-side-panel"><h2>Liên hệ cơ sở</h2><a href={'tel:'+f.phone}>{f.phone}</a></section>}
    </aside></div></>;
}
export function FacilityDetail({ bookingEnabled = true }) {
  const {facility_id} = useParams(), [params]=useSearchParams();
  return <FacilityDetailScreen key={facility_id+'?'+params.toString()} facilityId={facility_id} params={params} bookingEnabled={bookingEnabled}/>;
}
function FacilityDetailScreen({ facilityId, params, bookingEnabled }) {
  const {state}=useLocation();
  const request = usePublicRead('/facilities/'+encodeURIComponent(facilityId), facilityDetailResponse);
  const context=searchContext(params), rawHint=params.get('matching_courts')?.split(',').find(id=>/^[1-9]\d*$/.test(id));
  const hint=context&&rawHint?{courtId:rawHint,date:context.date}:null;
  const detail= request.value?.data;
  const hintStillValid=Boolean(hint)&&!(request.error&&!detail)&&(!detail||detail.courts.some(court=>court.id===hint.courtId));
  const [provisionalEnabled,setProvisionalEnabled] = useState(true);
  const provisionalPath=hint&&hintStillValid&&provisionalEnabled?'/courts/'+encodeURIComponent(hint.courtId)+'/availability?'+new URLSearchParams({date:hint.date}):null;
  const provisionalRead=usePublicRead(provisionalPath, availabilityResponse, {cache:false});
  const discardProvisional=()=>setProvisionalEnabled(false);
  return <div className="fl-page facility-detail-page"><Header/><main className="fl-main fd-main"><nav className="fd-breadcrumb" aria-label="Đường dẫn"><Link to="/">Trang chủ</Link><span aria-hidden="true">›</span><Link className="fd-back" to={listReturnPath(params)}>Danh sách sân</Link>{detail&&<><span aria-hidden="true">›</span><span aria-current="page">{detail.name}</span></>}</nav>{state?.bookingSelectionUnavailable&&<p role="alert">Khung giờ đã chọn không còn khả dụng. Vui lòng chọn lại.</p>}{request.busy&&request.value&&<p role="status">Đang cập nhật thông tin cơ sở…</p>}{request.refreshError&&request.value&&<div className="fl-state" role="alert"><p>Không thể cập nhật dữ liệu mới nhất. Thông tin gần nhất vẫn được giữ lại.</p><button onClick={()=>void request.refresh()}>Thử lại</button></div>}{request.loading ? <p role="status">Đang tải cơ sở…</p> : request.error ? <Failure error={request.error} retry={request.retry}/> : <DetailContent key={request.key+params.toString()} envelope={request.value} params={params} provisional={hintStillValid&&provisionalEnabled?{hint,read:provisionalRead}:null} discardProvisional={discardProvisional} bookingEnabled={bookingEnabled}/>}</main><Footer/></div>;
}
