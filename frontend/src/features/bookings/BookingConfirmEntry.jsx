import { useEffect, useRef } from 'react';
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { BookingConfirm as LegacyBookingConfirm } from './BookingConfirm';
import { BookingConfirm as DirectBookingConfirm } from './BookingConfirmPage';
import { directCreateEnabled } from './directCreateRecovery';
import { useBookingDraft } from './useBookingDraft';
import { BookingLayout } from './BookingUI';
import { localDate, localTime, selectionFrom } from '../facilities/detailRules';
import { searchContext } from '../facilities/guestSearch';
import { usePublicRead } from '../facilities/usePublicRead';
import { availabilityResponse, facilityDetailResponse } from '../../services/responseValidators';

function RestoreBooking({facilityId, courtId, interval, search}) {
  const navigate = useNavigate(), {draft,setDraft} = useBookingDraft();
  const consumed = useRef(false);
  const restored = useRef(null);
  const detailPath = '/facilities/'+encodeURIComponent(facilityId);
  const detail = usePublicRead(detailPath, facilityDetailResponse, {cache:false});
  const facility = detail.value?.data;
  const court = facility?.courts.find(row=>row.id===courtId);
  const bookable = court && facility.booking_eligibility !== 'PREVIEW_ONLY' && facility.terms_available !== false;
  const availability = usePublicRead(bookable ? '/courts/'+courtId+'/availability?date='+interval.date : null, availabilityResponse, {cache:false});
  const selectionPath = detailPath+'?'+new URLSearchParams({date:interval.date,start_time:interval.start_time,end_time:interval.end_time,matching_courts:courtId});
  const data = availability.value?.data;
  useEffect(()=>{
    if (!data || !bookable || consumed.current) return;
    consumed.current = true;
    const slots = data.slots.filter(slot=>localDate(slot.start_at)===interval.date
      && localTime(slot.start_at)>=interval.start_time && localTime(slot.end_at)<=interval.end_time);
    const selection = selectionFrom(slots,slots.map((_,index)=>index),courtId,interval.date);
    if (selection && data.court_id===courtId && localTime(selection.start_at)===interval.start_time && localTime(selection.end_at)===interval.end_time) {
      restored.current = {facility:{id:facility.id,name:facility.name,address:facility.address},court:{id:court.id,name:court.name},selection,slots,return_path:selectionPath,
        ...(facility.terms_available===true ? {termsRequired:true,bookingTerms:facility.booking_terms} : {})};
      setDraft(restored.current);
    } else {
      navigate(selectionPath,{replace:true,state:{bookingSelectionUnavailable:true}});
    }
  },[data,bookable,court,facility,courtId,interval,selectionPath,detailPath,setDraft,navigate]);
  if (search && restored.current && draft?.selection === restored.current.selection) return <Navigate to={detailPath+'/booking-confirm'} replace state={{restoredBookingSearch:search}} />;
  if (detail.error?.status===404 || (facility && !bookable) || [404,409,422].includes(availability.error?.status)) {
    return <Navigate to={selectionPath} replace state={{bookingSelectionUnavailable:true}} />;
  }
  const failed = detail.error ? detail : availability.error ? availability : null;
  return <BookingLayout confirmation><h1>Xác nhận đặt sân</h1>{failed
    ? <><p role="alert">Chưa thể kiểm tra lại khung giờ. Vui lòng thử lại.</p><button type="button" onClick={()=>void failed.refresh()}>Thử lại</button></>
    : <p role="status">Đang kiểm tra lại khung giờ, giá và điều khoản…</p>}</BookingLayout>;
}

export function BookingConfirm(){
  const {facility_id}=useParams(), {pathname,search,state}=useLocation(), [params]=useSearchParams();
  const {draft}=useBookingDraft();
  const intent = search ? params : new URLSearchParams(state?.restoredBookingSearch);
  const interval=searchContext(intent), courtId=intent.get('court_id');
  if(interval && /^[1-9]\d*$/.test(courtId||'')) {
    const committed = draft?.facility.id===facility_id && draft.selection.court_id===courtId
      && localDate(draft.selection.start_at)===interval.date && localTime(draft.selection.start_at)===interval.start_time
      && localTime(draft.selection.end_at)===interval.end_time;
    if (search || !committed) return <RestoreBooking key={pathname+search} facilityId={facility_id} courtId={courtId} interval={interval} search={search}/>;
  }
  return directCreateEnabled()?<DirectBookingConfirm/>:<LegacyBookingConfirm/>;
}
