import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { facilityStatusLabels } from '../../domain/statusLabels';
import { detailResponse, ownerFacilityContactReadResponse, ownerFacilityContactResponse } from '../../services/responseValidators';
import { OwnerFacilityNav, OwnerLayout, ownerError, useOwnerApi, useOwnerRead } from './OwnerShared';
import './owner-contact.css';

const pattern = /^\+?[0-9]{8,15}$/;

export function OwnerFacilityContact() {
  const { facility_id } = useParams(), api = useOwnerApi(), encodedId = encodeURIComponent(facility_id);
  const facilityRead = useOwnerRead(`/owner/facilities/${encodedId}`, detailResponse);
  const contactRead = useOwnerRead(`/owner/facilities/${encodedId}/contact`, ownerFacilityContactReadResponse);
  const [form, setForm] = useState(null), [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(''), [message, setMessage] = useState('');
  const mutationLock = useRef(false);
  const facility = facilityRead.data?.data;
  const values = form || (contactRead.data?.data ? {
    phone: contactRead.data.data.phone,
    zalo_contact: contactRead.data.data.zalo_contact || '',
  } : null);
  const phoneInvalid = Boolean(values && !pattern.test(values.phone));
  const zaloInvalid = Boolean(values && !pattern.test(values.zalo_contact));

  function edit(field, value) {
    setForm({ ...values, [field]: value.trim() });
    setFailure('');
    setMessage('');
  }

  async function save(event) {
    event.preventDefault();
    if (mutationLock.current || !values || phoneInvalid || zaloInvalid) return;
    mutationLock.current = true;
    setBusy(true); setFailure(''); setMessage('');
    try {
      const result = await api.request(`/owner/facilities/${encodedId}/contact`, {
        method: 'PUT', body: { phone: values.phone, zalo_contact: values.zalo_contact }, validate: ownerFacilityContactResponse,
      });
      setForm(result.data);
      setMessage('Đã lưu thông tin liên hệ. Booking mới sẽ dùng thông tin này.');
    } catch (error) {
      setFailure(ownerError(error));
    } finally {
      mutationLock.current = false;
      setBusy(false);
    }
  }

  const loading = facilityRead.loading || contactRead.loading;
  const readError = facilityRead.error || contactRead.error;
  return <OwnerLayout>
    <div className="oba-breadcrumb">
      <Link to="/owner/facilities">Cơ sở của tôi</Link><span>›</span>
      <Link to={`/owner/facilities/${facility_id}`}>{facility?.name || 'Chi tiết cơ sở'}</Link><span>›</span>
      <strong>Điện thoại &amp; Zalo</strong>
    </div>
    {loading ? <p className="ofc-loading" role="status">Đang tải thông tin liên hệ…</p> : readError || !values ? <div role="alert" className="ow-error ofc-read-error"><p>{ownerError(readError)}</p><button type="button" onClick={() => { void facilityRead.refresh(); void contactRead.refresh(); }}>Thử lại</button></div> : <>
      <div className="ofc-facility-head">
        <div><p className="ofc-eyebrow">Cấu hình cơ sở</p><h1>{facility.name}</h1><p>{facility.address}</p></div>
        <span className={`om-status ${facility.status}`}>{facilityStatusLabels[facility.status] || facility.status}</span>
      </div>
      <OwnerFacilityNav facilityId={facility_id} active="contact"/>
      <form className="ofc-card" onSubmit={save} noValidate>
        <div className="ofc-card-head"><span className="ofc-icon" aria-hidden="true">☎</span><div><h2>Liên hệ nhận booking trực tiếp</h2><p>Khách hàng sử dụng số điện thoại hoặc Zalo để liên hệ chủ sân, trao đổi tiền cọc và xác nhận lịch đặt.</p></div></div>
        <div className="ofc-fields">
          <div className="ofc-field"><label htmlFor="facility-contact-phone">Số điện thoại liên hệ</label>
            <input id="facility-contact-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="Ví dụ: 0901234567" value={values.phone} required aria-invalid={phoneInvalid} aria-describedby={phoneInvalid ? 'facility-contact-phone-error' : 'facility-contact-format'} disabled={busy} onChange={event => edit('phone', event.target.value)}/>
            {phoneInvalid && <small id="facility-contact-phone-error" className="ofc-field-error">Nhập 8–15 chữ số, có thể bắt đầu bằng dấu +.</small>}
          </div>
          <div className="ofc-field"><label htmlFor="facility-contact-zalo">Số Zalo</label>
            <input id="facility-contact-zalo" type="tel" inputMode="tel" placeholder="Ví dụ: 0901234567" value={values.zalo_contact} required aria-invalid={zaloInvalid} aria-describedby={zaloInvalid ? 'facility-contact-zalo-error' : 'facility-contact-format'} disabled={busy} onChange={event => edit('zalo_contact', event.target.value)}/>
            {zaloInvalid && <small id="facility-contact-zalo-error" className="ofc-field-error">Nhập 8–15 chữ số, có thể bắt đầu bằng dấu +.</small>}
          </div>
        </div>
        <p id="facility-contact-format" className="ofc-format-note">Định dạng: 8–15 chữ số, có thể bắt đầu bằng dấu +.</p>
        <div className="ofc-info" role="note"><strong>Lưu ý về booking</strong><p>Thay đổi chỉ áp dụng cho booking được tạo sau khi lưu. Booking lịch sử tiếp tục giữ snapshot liên hệ cũ.</p><p>Không nhập thông tin tài khoản ngân hàng tại đây.</p></div>
        {failure && <p className="ofc-alert error" role="alert">{failure}</p>}
        {message && <p className="ofc-alert success" role="status">{message}</p>}
        <div className="ofc-actions"><button type="submit" disabled={busy || phoneInvalid || zaloInvalid}>{busy ? 'Đang lưu…' : 'Lưu thông tin liên hệ'}</button></div>
      </form>
    </>}
  </OwnerLayout>;
}
