import { useState } from 'react';
import { Link } from 'react-router';
import { illustrationForDemoId, illustrationForFacilityId } from './demoFacilityIllustrations';
const weekdayLabels=['','Thứ Hai','Thứ Ba','Thứ Tư','Thứ Năm','Thứ Sáu','Thứ Bảy','Chủ Nhật'];
export function FacilityCard({ facility, variant = '', eager = false, detailPath, recurring, onRecurringCourt, preview }) {
  const [failedUrls, setFailedUrls] = useState([]);
  const recurringCourts = recurring && facility.booking_eligibility !== 'PREVIEW_ONLY' ? facility.matching_courts ?? [] : [];
  const [selectedCourtId, setSelectedCourtId] = useState(recurringCourts.length === 1 ? recurringCourts[0].id : '');
  const effectiveCourtId = recurringCourts.some(court => court.id === selectedCourtId)
    ? selectedCourtId
    : recurringCourts.length === 1 ? recurringCourts[0].id : '';
  const illustration = preview ? illustrationForDemoId(preview.id)
    : facility.data_classification === 'SYNTHETIC_GRADUATION_DEMO' && facility.booking_eligibility === 'BOOKABLE'
      ? illustrationForDemoId(facility.external_key)
      : illustrationForFacilityId(facility.id);
  const imageUrl = [facility.cover_image_url, illustration?.path].find(url=>url&&!failedUrls.includes(url));
  const isIllustration = Boolean(imageUrl && (imageUrl === illustration?.path || facility.data_classification === 'SYNTHETIC_GRADUATION_DEMO'));
  const initial = facility.name.trim().slice(0, 1).toLocaleUpperCase('vi-VN');
  const home = variant === 'home';
  const visibleAmenities = home ? facility.amenities.slice(0, 3) : facility.amenities;
  const hiddenAmenityCount = facility.amenities.length - visibleAmenities.length;
  return <article className={'fl-card' + (variant ? ' fl-card-' + variant : '')}>
    <div className="fl-card-media">{imageUrl ? <img src={imageUrl} alt={isIllustration ? `Ảnh minh họa cho ${facility.name}` : facility.name} loading={eager ? 'eager' : 'lazy'} fetchPriority={eager ? 'high' : 'auto'} decoding="async" onError={() => setFailedUrls(urls => [...urls,imageUrl])} /> : <div className="fl-cover-placeholder"><strong aria-hidden="true">{initial}</strong><span>Chưa có ảnh</span></div>}</div>
    <div className="fl-card-body">{preview ? <span className="fl-preview-badge">Mô phỏng · Không nhận đặt sân</span> : <>{facility.booking_eligibility==='PREVIEW_ONLY'&&<span className="fl-preview-badge">Chỉ xem trước · Không nhận đặt sân</span>}</>}<h3>{facility.name}</h3><div className="fl-location"><p className="fl-district"><span aria-hidden="true">⌖ </span>{facility.district || 'Khu vực chưa xác minh'}</p><p className="fl-address">{facility.address}</p></div>
      {preview&&<p className="fl-preview-price">{Number(preview.hourly_price_vnd).toLocaleString('vi-VN')} đ/giờ · Giá tham khảo</p>}
      <ul className="fl-amenities" aria-label="Tiện ích">{visibleAmenities.map(a => <li key={a.id}>{a.name}</li>)}{hiddenAmenityCount > 0 && <li className="fl-amenity-more">+{hiddenAmenityCount} tiện ích</li>}</ul>
      {facility.matching_courts && <div className={'fl-matching'+(recurring?' fl-matching-recurring':'')}><strong>{recurring?'Phù hợp toàn bộ lịch':'Phù hợp với thời gian đã chọn'}</strong>{recurring&&<p>{weekdayLabels[Number(recurring.weekday)]} · {recurring.start_time}–{recurring.end_time}<br/>{recurring.start_date} → {recurring.end_date} · {recurring.occurrence_count} buổi</p>}{recurring&&recurringCourts.length>0&&<fieldset className="fl-court-picker"><legend>Chọn sân để đặt lịch cố định</legend><div className="fl-court-options">{recurringCourts.map(court=><label key={court.id} className={'fl-court-option'+(effectiveCourtId===court.id?' is-selected':'')}><input type="radio" name={`recurring-court-${facility.id}`} value={court.id} checked={effectiveCourtId===court.id} onChange={()=>setSelectedCourtId(court.id)}/><span>{court.name}</span><span className="fl-court-check" aria-hidden="true">✓</span></label>)}</div><button className="fl-recurring-continue" type="button" disabled={!effectiveCourtId} onClick={()=>{const court=recurringCourts.find(item=>item.id===effectiveCourtId);if(court)onRecurringCourt(court);}}>Tiếp tục đặt lịch cố định</button></fieldset>}{(!recurring||facility.booking_eligibility==='PREVIEW_ONLY')&&<ul>{facility.matching_courts.map(court=><li key={court.id}><span>{court.name}</span></li>)}</ul>}<small>{facility.booking_eligibility==='PREVIEW_ONLY'?'Cơ sở này chỉ để tham khảo. Không thể đặt sân.':'Kết quả phản ánh thời điểm tìm kiếm. Khung giờ chưa được giữ và sẽ được kiểm tra lại khi đặt sân.'}</small></div>}
      <Link className={'fl-detail'+(recurring?' fl-detail-secondary':'')} to={detailPath || '/facilities/'+facility.id}>{home ? 'Xem sân' : recurring ? 'Xem thông tin cơ sở' : 'Xem chi tiết'} <span aria-hidden="true">›</span></Link>
    </div></article>;
}
