import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { OwnerCourtBlocks } from '../src/features/owner/OwnerCourtBlocks';

const mocks=vi.hoisted(()=>({request:vi.fn(),refresh:vi.fn()}));
vi.mock('../src/features/owner/OwnerShared',()=>({
  useOwnerApi:()=>({request:mocks.request}),
  useOwnerRead:()=>({loading:false,refresh:mocks.refresh,data:{data:[{
    id:'7',start_at:'2099-04-01T11:00:00.000Z',end_at:'2099-04-01T12:00:00.000Z',reason:'Fixture',
  }]}}),
  ownerError:error=>error.message,
}));

it('requires confirmation, interprets Vietnam time, and refreshes after a conflict and after removal',async()=>{
  mocks.request.mockRejectedValueOnce({code:'COURT_BLOCK_CONFLICT',status:409}).mockResolvedValueOnce({});
  render(<OwnerCourtBlocks courtId="3" />);
  fireEvent.change(screen.getByLabelText('Bắt đầu'),{target:{value:'2099-04-01T18:00'}});
  fireEvent.change(screen.getByLabelText('Kết thúc'),{target:{value:'2099-04-01T19:00'}});
  fireEvent.change(screen.getByLabelText('Lý do'),{target:{value:'Maintenance'}});
  fireEvent.click(screen.getByRole('button',{name:'Chặn sân'}));
  expect(mocks.request).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Xác nhận'}));
  expect((await screen.findByRole('alert')).textContent).toContain('Khung giờ giao');
  expect(mocks.request).toHaveBeenCalledWith('/owner/courts/3/blocks',expect.objectContaining({
    method:'POST',body:{start_at:'2099-04-01T11:00:00.000Z',end_at:'2099-04-01T12:00:00.000Z',reason:'Maintenance'},
  }));
  await waitFor(()=>expect(mocks.refresh).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button',{name:'Gỡ chặn'}));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Xác nhận'}));
  await waitFor(()=>expect(mocks.refresh).toHaveBeenCalledTimes(2));
  expect(mocks.request).toHaveBeenLastCalledWith('/owner/courts/3/blocks/7',expect.objectContaining({method:'DELETE'}));
});