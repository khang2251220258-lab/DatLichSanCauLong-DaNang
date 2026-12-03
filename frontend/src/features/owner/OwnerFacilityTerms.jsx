import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { detailResponse } from '../../services/responseValidators';
import { OwnerFacilityNav, OwnerLayout, ownerError, useOwnerApi, useOwnerRead, termsResponse } from './OwnerShared';
import './owner-management.css';


export function OwnerFacilityTerms() {
  const {facility_id}=useParams();
  const facilityPath='/owner/facilities/'+encodeURIComponent(facility_id), path=facilityPath+'/terms';
  const auth=useOwnerApi(), read=useOwnerRead(path,termsResponse);
  const facilityRead=useOwnerRead(facilityPath,detailResponse);
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[unresolved,setUnresolved]=useState(false);
  const lock=useRef(false);
  async function refresh(){
    try { await read.refresh();setUnresolved(false); } catch { setUnresolved(true); }
  }
  async function save(event){
    event.preventDefault();
    if(lock.current||unresolved)return;
    const text=new FormData(event.currentTarget).get('text').trim();
    if(!text || [...text].length>5000){setNotice('Nhập điều khoản từ 1 đến 5.000 ký tự.');return;}
    lock.current=true;setBusy(true);setNotice('');
    try{
      await auth.request(path,{method:'PUT',body:{text},validate:envelope=>termsResponse(envelope)&&envelope.data?.text===text});
      const result=await read.refresh();
      setNotice(result?.data?.text===text?'Đã công bố điều khoản.':'Điều khoản đã thay đổi. Hãy xem phiên bản mới nhất.');
    }catch(error){
      await refresh();
      setNotice(error.status>=400&&error.status<500 ? ownerError(error) : 'Hãy kiểm tra nội dung mới nhất trước khi gửi lại.');
    }finally{lock.current=false;setBusy(false);}
  }
  return <OwnerLayout>
    <nav className="oba-breadcrumb" aria-label="Đường dẫn">
      <Link to="/owner/facilities">Cơ sở của tôi</Link><span aria-hidden="true">›</span>
      <Link to={facilityPath}>{facilityRead.data?.data?.name || 'Chi tiết cơ sở'}</Link><span aria-hidden="true">›</span>
      <strong aria-current="page">Điều khoản đặt sân</strong>
    </nav>
    <OwnerFacilityNav facilityId={facility_id} active="terms" facility={facilityRead.data?.data} termsRead={read}/>
    <section className="om-card ocp-card" aria-labelledby="owner-terms-title">
      <h2 id="owner-terms-title">Điều khoản đặt sân</h2>
      {read.loading&&<p role="status">Đang tải điều khoản…</p>}
      {(read.error||unresolved)&&<p role="alert">Chưa thể lấy điều khoản hiện hành. <button type="button" onClick={()=>void refresh()}>Tải lại</button></p>}
      {notice&&<p role="status">{notice}</p>}
      {read.data&&!read.error&&<form className="om-terms-form" key={read.data.data?.revision || 'unpublished'} onSubmit={save}>
        <p className="ocp-empty" id="owner-terms-help">Booking đã tạo giữ nguyên điều khoản đã chấp nhận.</p>
        <label>Nội dung điều khoản<textarea required maxLength={5000} rows={8} name="text" aria-describedby="owner-terms-help" defaultValue={read.data.data?.text || ''}/></label>
        <button type="submit" className="om-primary" disabled={busy||unresolved}>Công bố điều khoản</button>
      </form>}
    </section>
  </OwnerLayout>;
}