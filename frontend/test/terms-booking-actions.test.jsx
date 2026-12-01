import { fireEvent,render,screen,waitFor } from '@testing-library/react';
import { expect,it,vi } from 'vitest';
import { TermsBookingActions } from '../src/features/bookings/TermsBookingActions';
const {request}=vi.hoisted(()=>({request:vi.fn()}));
vi.mock('../src/features/auth/useAuth',()=>({useAuth:()=>({request})}));
const now='2026-11-25T00:00:00Z';
const booking={id:'41',status:'PENDING_CONFIRMATION',start_at:'2026-11-26T00:00:00Z',
  accepted_terms:{text:'Điều khoản đã lưu'},facility_contact:{phone:'0901234567',zalo:null},total_amount:'30000'};
for(const [owner,status,label,path,reason] of [
  [false,'PENDING_CONFIRMATION','Hủy đặt sân','/bookings/41/terms/cancel','Đổi lịch'],
  [true,'PENDING_CONFIRMATION','Xác nhận đặt sân','/owner/bookings/41/terms/confirm',null],
  [true,'PENDING_CONFIRMATION','Từ chối đặt sân','/owner/bookings/41/terms/reject','Không phù hợp'],
  [true,'CONFIRMED','Hủy đặt sân','/owner/bookings/41/terms/cancel','Bảo trì'],
])it(`calls ${path} once and refreshes after an ambiguous result`,async()=>{
  request.mockReset();
  let reject;
  request.mockReturnValue(new Promise((_resolve,fail)=>{reject=fail;}));
  const refresh=vi.fn().mockResolvedValue({verified:true});
  render(<TermsBookingActions booking={{...booking,status}} owner={owner} serverTime={now} refresh={refresh}/>);
  expect(screen.getByText('Điều khoản đã lưu')).toBeTruthy();
  expect(screen.queryByText(/tiền cọc/i)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:label}));
  const submit=screen.getByRole('button',{name:owner?'Đồng ý':'Xác nhận hủy'});
  if(reason){
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(owner?'Lý do':'Lý do hủy'),{target:{value:reason}});
  }
  fireEvent.click(submit);fireEvent.click(submit);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith(path,expect.objectContaining({method:'POST',body:reason?{reason}:{}}));
  reject({status:503});
  await waitFor(()=>expect(refresh).toHaveBeenCalledTimes(1));
});
it('offers no cancellation for Customer confirmed or Owner at the start boundary',()=>{
  const confirmed={...booking,status:'CONFIRMED',start_at:now};
  const {rerender}=render(<TermsBookingActions booking={confirmed} serverTime={now}/>);
  expect(screen.queryByRole('button',{name:'Hủy đặt sân'})).toBeNull();
  rerender(<TermsBookingActions booking={confirmed} owner serverTime={now}/>);
  expect(screen.queryByRole('button',{name:'Hủy đặt sân'})).toBeNull();
});
