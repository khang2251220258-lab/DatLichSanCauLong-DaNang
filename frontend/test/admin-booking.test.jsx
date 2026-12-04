import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AuthProvider } from '../src/features/auth/AuthContext';
import { AppRoutes } from '../src/routes/AppRoutes';

const time='2030-01-01T00:00:00.000Z',admin={id:'9',full_name:'Admin',capabilities:['ADMIN']};
const booking={id:'50',status:'PENDING_CONFIRMATION',booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',start_at:'2030-01-02T01:00:00.000Z',end_at:'2030-01-02T02:00:00.000Z',total_amount:'80000',deposit_amount:'24000',remaining_amount:'56000',facility_name_snapshot:'Facility',facility_address_snapshot:'Address',court_name_snapshot:'Court',create_request_id:'00000000-0000-4000-8000-000000000001',facility_contact:{phone:'0900000000',zalo:'0900000001'},customer:{id:'3',full_name:'Customer'},facility:{id:'20'},court:{id:'10'}};
const audit=(id,action)=>({id:String(id),actor_user_id:'3',action,actor:{id:'3',full_name:'Customer'},previous_status:'PENDING_CONFIRMATION',next_status:'PENDING_CONFIRMATION',reason:null,resolution_outcome:null,created_at:time});
const history=[audit(1,'CUSTOMER_DIRECT_BOOKING_CREATED'),audit(2,'OWNER_DIRECT_DEPOSIT_CONFIRMED'),audit(3,'CUSTOMER_DIRECT_BOOKING_CANCELLED')];
const ok=(data,meta={})=>new Response(JSON.stringify({data,meta:{server_time:time,...meta}}));
function mock(){const calls=[];vi.stubGlobal('fetch',vi.fn(async(url,options={})=>{const u=new URL(url);calls.push({u,options});if(u.pathname.endsWith('/auth/session'))return ok({user:admin,csrf_token:'c'.repeat(64)});if(u.pathname==='/api/v1/admin/bookings'&&(!options.method||options.method==='GET'))return ok([booking],{page:Number(u.searchParams.get('page')),page_size:20,total:21,...(u.searchParams.has('status')?{status:u.searchParams.get('status')}:{ }),...(u.searchParams.has('booking_flow_variant')?{booking_flow_variant:u.searchParams.get('booking_flow_variant')}:{ }),...(u.searchParams.has('overdue')?{overdue:u.searchParams.get('overdue')==='true'}:{ })});if(u.pathname==='/api/v1/admin/bookings/50'&&(!options.method||options.method==='GET'))return ok({...booking,reconciliation_history:history});if(u.pathname.endsWith('/direct-resolution')&&options.method==='POST')return ok({booking:{id:'50',status:'PENDING_CONFIRMATION'},resolution:{id:'2',resolution_outcome:'UNRESOLVED',reason:'Theo dõi thêm',created_at:time}});throw new Error('Unexpected '+(options.method||'GET')+' '+u.pathname)}));return calls;}
const mount=path=>render(<MemoryRouter initialEntries={[path]}><AuthProvider><AppRoutes/></AuthProvider></MemoryRouter>);

it.each([404, 'network'])('keeps Admin detail navigation and classifies %s', async failure=>{
  const fetchMock=vi.fn(async url=>{
    if(new URL(url).pathname.endsWith('/auth/session'))return ok({user:admin,csrf_token:'c'.repeat(64)});
    if(failure==='network')throw new TypeError('offline');
    return new Response(JSON.stringify({error:{code:'BOOKING_NOT_FOUND'}}),{status:404});
  });
  vi.stubGlobal('fetch',fetchMock);
  mount('/admin/bookings/50');
  expect(await screen.findByRole('heading',{name:'Chi tiết lượt đặt sân'})).toBeTruthy();
  expect(screen.getByRole('link',{name:/Danh sách lượt đặt sân/}).getAttribute('href')).toBe('/admin/bookings');
  if(failure===404){
    expect(await screen.findByText('Không tìm thấy lượt đặt sân.')).toBeTruthy();
    expect(screen.queryByRole('button',{name:'Thử lại'})).toBeNull();
  }else{
    expect(await screen.findByText('Chưa thể kết nối để tải lượt đặt sân.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Thử lại'}));
    await waitFor(()=>expect(fetchMock.mock.calls.filter(([url])=>new URL(url).pathname.endsWith('/admin/bookings/50'))).toHaveLength(2));
  }
  expect(screen.queryByRole('button',{name:'Ghi nhận xử lý'})).toBeNull();
});

it('Admin filters compose, reset page and pagination uses authoritative metadata',async()=>{const calls=mock();mount('/admin/bookings?page=2');expect(await screen.findByRole('heading',{name:'#50'})).toBeTruthy();fireEvent.change(screen.getByLabelText('Hình thức đặt sân'),{target:{value:'DIRECT_OWNER_CONTACT'}});await waitFor(()=>expect(calls.some(call=>call.u.searchParams.get('booking_flow_variant')==='DIRECT_OWNER_CONTACT'&&call.u.searchParams.get('page')==='1')).toBe(true));fireEvent.change(screen.getByLabelText('Thời hạn xử lý'),{target:{value:'true'}});await waitFor(()=>expect(calls.some(call=>call.u.searchParams.get('overdue')==='true')).toBe(true));expect(screen.getByText(/Trang 1\/2/)).toBeTruthy();});
it('Admin list settles after one successful read instead of looping in loading',async()=>{const calls=mock();mount('/admin/bookings?page=1');expect(await screen.findByRole('heading',{name:'#50'})).toBeTruthy();await new Promise(resolve=>setTimeout(resolve,20));expect(calls.filter(call=>call.u.pathname==='/api/v1/admin/bookings')).toHaveLength(1);expect(screen.queryByText('Đang tải lượt đặt sân…')).toBeNull();});

it('Admin detail validates mutation response and refetches without automatic retry',async()=>{const calls=mock();mount('/admin/bookings/50');expect(await screen.findByText('Lượt đặt sân #50')).toBeTruthy();fireEvent.change(screen.getByLabelText('Lý do xử lý'),{target:{value:'Theo dõi thêm'}});fireEvent.click(screen.getByRole('button',{name:'Ghi nhận xử lý'}));await waitFor(()=>expect(calls.filter(call=>call.u.pathname.endsWith('/direct-resolution'))).toHaveLength(1));expect(calls.filter(call=>call.u.pathname==='/api/v1/admin/bookings/50').length).toBeGreaterThan(1);expect(await screen.findByText(/Đã ghi nhận kết quả/)).toBeTruthy();});
it('Admin detail presents Direct audit labels and preserves accepted unknown-label fallback',async()=>{mock();mount('/admin/bookings/50');expect(await screen.findByText('Khách hàng tạo yêu cầu đặt sân')).toBeTruthy();expect(screen.getByText('Chủ sân xác nhận tiền cọc')).toBeTruthy();expect(screen.getByText('CUSTOMER_DIRECT_BOOKING_CANCELLED')).toBeTruthy();expect(screen.getByText('Chờ chủ sân xác nhận')).toBeTruthy();});
it('Admin timeline CSS keeps narrow-grid content shrinkable and wrappable',()=>{const css=readFileSync(resolve('src/features/admin/admin-ui.css'),'utf8');expect(css).toMatch(/\.aui-timeline-head\{[^}]*min-width:0/);expect(css).toMatch(/\.aui-timeline-head strong\{[^}]*min-width:0;overflow-wrap:anywhere/);expect(css).toContain('.aui-timeline-head{display:grid;grid-template-columns:minmax(0,1fr)}');expect(css).not.toMatch(/(?:html|body)\s*\{[^}]*overflow-x\s*:\s*hidden/);});
