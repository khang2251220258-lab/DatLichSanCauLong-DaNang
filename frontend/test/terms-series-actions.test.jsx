import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {expect,it,vi} from 'vitest';
import {TermsSeriesActions} from '../src/features/recurring/TermsSeriesActions';

const {request}=vi.hoisted(()=>({request:vi.fn()}));
vi.mock('../src/features/auth/useAuth',()=>({useAuth:()=>({request})}));
const base={id:'41',status:'PENDING_CONFIRMATION',accepted_terms:{text:'Điều khoản đã lưu'},
  contact:{phone:'0901234567',zalo:null},occurrences:[]};

it('requires a reason and refreshes a Customer pending series without a duplicate POST',async()=>{
  request.mockReset();
  let finish;
  request.mockReturnValue(new Promise(resolve=>{finish=resolve;}));
  const refresh=vi.fn().mockResolvedValue({verified:true});
  render(<TermsSeriesActions series={base} refresh={refresh}>{panel=>panel}</TermsSeriesActions>);
  fireEvent.click(screen.getByRole('button',{name:'Hủy lịch cố định'}));
  const submit=screen.getByRole('button',{name:'Xác nhận hủy'});
  expect(submit.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Lý do hủy'),{target:{value:' Thay đổi lịch '}});
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith('/booking-series/41/cancel',expect.objectContaining({method:'POST',body:{reason:'Thay đổi lịch'}}));
  finish({data:{status:'CANCELLED'}});
  await waitFor(()=>expect(refresh).toHaveBeenCalledTimes(1));
});

it('shows only eligible Owner actions and uses the server cancellation summary',async()=>{
  request.mockReset();
  request.mockResolvedValue({data:{cancelled_count:1,preserved_count:2}});
  const series={...base,status:'CONFIRMED',occurrences:[
    {booking_id:'1',status:'CONFIRMED',start_at:'2026-11-25T00:00:00.000Z'},
    {booking_id:'2',status:'COMPLETED',start_at:'2026-11-26T00:00:00.000Z'},
    {booking_id:'3',status:'CONFIRMED',start_at:'2026-11-27T00:00:00.000Z'},
  ]};
  render(<TermsSeriesActions series={series} owner serverTime="2026-11-25T00:00:00.000Z" refresh={async()=>({verified:true})}>
    {(panel,renderOccurrenceAction)=><>{panel}{series.occurrences.map(row=><div key={row.booking_id}>{renderOccurrenceAction(row)}</div>)}</>}
  </TermsSeriesActions>);
  expect(screen.getAllByRole('button',{name:/^Hủy buổi/})).toHaveLength(1);
  fireEvent.click(screen.getByRole('button',{name:'Hủy tất cả buổi đủ điều kiện'}));
  fireEvent.change(screen.getByLabelText('Lý do hủy'),{target:{value:'Bảo trì'}});
  fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));
  expect(await screen.findByText('Đã hủy 1 buổi. Giữ nguyên 2 buổi.')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/owner/booking-series/41/terms/cancel',expect.objectContaining({method:'POST'}));
});
