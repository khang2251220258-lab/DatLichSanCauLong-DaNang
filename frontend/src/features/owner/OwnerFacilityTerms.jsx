import { useRef, useState } from 'react';
import { useParams } from 'react-router';
import { OwnerFacilityNav, OwnerLayout, ownerError, useOwnerApi, useOwnerRead, termsResponse } from './OwnerShared';


export function OwnerFacilityTerms() {
  const {facility_id}=useParams();
  const path='/owner/facilities/'+encodeURIComponent(facility_id)+'/terms';
  const auth=useOwnerApi(), read=useOwnerRead(path,termsResponse);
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
  return <OwnerLayout><h1>Điều khoản đặt sân</h1><OwnerFacilityNav facilityId={facility_id} active="terms"/>
    {read.loading&&<p role="status">Đang tải điều khoản…</p>}
    {(read.error||unresolved)&&<p role="alert">Chưa thể lấy điều khoản hiện hành. <button type="button" onClick={()=>void refresh()}>Tải lại</button></p>}
    {notice&&<p role="status">{notice}</p>}
    {read.data&&!read.error&&<form className="om-card om-form single" key={read.data.data?.revision || 'unpublished'} onSubmit={save}>
      <label>Nội dung điều khoản<textarea required maxLength={5000} rows={8} name="text" defaultValue={read.data.data?.text || ''}/></label>
      <p>Booking đã tạo giữ nguyên điều khoản đã chấp nhận.</p>
      <button type="submit" className="om-primary" disabled={busy||unresolved}>Công bố điều khoản</button>
    </form>}
  </OwnerLayout>;
}