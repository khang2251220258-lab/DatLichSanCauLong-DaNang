import { StrictMode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import { AppRoutes } from '../src/routes/AppRoutes';
import { AuthProvider } from '../src/features/auth/AuthContext';
import { bookingLabels, estimate } from '../src/features/bookings/rules';

const now='2026-10-05T01:00:00.000Z';
const user={id:'1',full_name:'Customer fixture',capabilities:['CUSTOMER','OWNER']};
const slots=Array.from({length:3},(_,i)=>({start_at:new Date(Date.UTC(2026,9,5,2,i*30)).toISOString(),end_at:new Date(Date.UTC(2026,9,5,2,(i+1)*30)).toISOString(),state:'AVAILABLE',slot_amount:'40000.5'}));
const facility={id:'1',name:'Facility fixture',address:'Địa chỉ fixture',district:'Phường Hải Châu',opening_time:'06:00',closing_time:'22:00',gallery:[],amenities:[],price_rules:[],cancellation_policy:null,courts:[{id:'2',name:'Court fixture'}],external_key:null,data_classification:null,booking_eligibility:'BOOKABLE',demo_disclosure:null};
const booking={id:'91',court_id:'2',status:'PENDING_PAYMENT',booking_flow_version:1,confirmation_expires_at:null,confirmed_by_user_id:null,cancellation_cutoff_hours_snapshot:null,start_at:slots[0].start_at,end_at:slots[1].end_at,expires_at:'2026-10-05T01:05:00.000Z',created_at:now,total_amount:'80001',deposit_amount:'24000',remaining_amount:'56001',facility_name_snapshot:'Snapshot fixture',facility_address_snapshot:'Địa chỉ snapshot',court_name_snapshot:'Court snapshot',bank_name_snapshot:'Fixture Bank',account_number_snapshot:'00123456789',account_holder_snapshot:'NGUYEN VAN A',qr_image_url:null,qr_image_expires_at:null,refund:null,slots:slots.slice(0,2).map(s=>({...s,hourly_rate_snapshot:'80001'}))};
const v3Booking=patch=>({...booking,booking_flow_version:3,transfer_reference:'CLDN 91',confirmation_expires_at:null,bank_bin_snapshot:'970436',facility_phone_snapshot:'0900000000',
  transfer_claimed_at:null,payment_issue_reported_at:null,payment_issue_reason:null,payment_recheck_requested_at:null,payment_issue_closed_at:null,payment_issue_close_reason:null,
  confirmed_at:null,completed_at:null,cancelled_at:null,cancelled_by:null,cancellation_reason:null,...patch});
const directBooking=patch=>({id:'91',court_id:'2',status:'PENDING_CONFIRMATION',booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',
  start_at:slots[0].start_at,end_at:slots[1].end_at,expires_at:null,confirmation_expires_at:null,created_at:now,
  total_amount:'80001',deposit_amount:'24000',remaining_amount:'56001',facility_name_snapshot:'Snapshot fixture',facility_address_snapshot:'Địa chỉ snapshot',court_name_snapshot:'Court snapshot',
  create_request_id:'123e4567-e89b-42d3-a456-426614174000',facility_contact:{phone:'0901234567',zalo:'0907654321'},
  cancellation_cutoff_hours_snapshot:2,confirmed_at:null,confirmed_by_user_id:null,completed_at:null,cancelled_at:null,cancelled_by:null,cancellation_reason:null,
  refund:null,slots:booking.slots,reconciliation_history:[{id:'1',action:'CUSTOMER_DIRECT_BOOKING_CREATED',previous_status:'PENDING_CONFIRMATION',next_status:'PENDING_CONFIRMATION',reason:null,created_at:now,actor:{id:'1',full_name:'Customer fixture'}}],...patch});
const ok=(data,meta={},status=200)=>new Response(JSON.stringify({data,meta:{server_time:now,...meta}}),{status});
const fail=(status,code)=>new Response(JSON.stringify({error:{code}}),{status});
function transport({create,detail,list,session,availability,cancel,recovery,publicFacility=facility}={}) {
  const calls=[];
  vi.stubGlobal('fetch',vi.fn(async(url,options)=>{
    const u=new URL(url);calls.push({u,options});expect(options.credentials).toBe('include');
    if(u.pathname.endsWith('/auth/session'))return session?session():ok({user,csrf_token:'csrf-test'});
    if(u.pathname.endsWith('/auth/login'))return ok({user,csrf_token:'csrf-test'});
    if(u.pathname.endsWith('/facilities/1'))return ok(publicFacility);
    if(u.pathname.endsWith('/availability'))return availability?availability():ok({court_id:'2',date:'2026-10-05',slots});
    if(u.pathname.endsWith('/facilities'))return ok([],{page:1,page_size:4,total:0});
    if(u.pathname==='/api/v1/bookings' && options.method==='POST')return create?create(options):ok(booking,{},201);
    if(u.pathname==='/api/v1/bookings')return list?list(u):ok([booking],{page:1,page_size:20,total:1});
    if(u.pathname.includes('/bookings/by-create-request/'))return recovery?recovery(u):fail(404,'RESOURCE_NOT_FOUND');
    if(u.pathname==='/api/v1/bookings/91/cancel'&&options.method==='POST')return cancel?cancel(options):ok({booking:{id:'91',status:'CANCELLED',cancelled_by:'CUSTOMER',cancellation_reason:null,cancelled_at:now},refund:{id:'8',booking_id:'91',amount:'24000',status:'PENDING',requested_at:now}});
    if(u.pathname.startsWith('/api/v1/bookings/'))return detail?detail(u):ok(booking);
    throw new Error('Unexpected test request '+u.pathname);
  }));return calls;
}
function Location(){const loc=useLocation();return <output data-testid="location">{loc.pathname+loc.search}</output>;}
function BookingSwitcher(){const navigate=useNavigate();return <button onClick={()=>navigate('/bookings/92')}>Mở booking 92</button>;}
function mount(path='/facilities/1'){return render(<StrictMode><MemoryRouter initialEntries={[path]}><AuthProvider><Location/><AppRoutes/></AuthProvider></MemoryRouter></StrictMode>);}
function mountWithSwitcher(path='/bookings/91'){return render(<StrictMode><MemoryRouter initialEntries={[path]}><AuthProvider><Location/><BookingSwitcher/><AppRoutes/></AuthProvider></MemoryRouter></StrictMode>);}
it.each(['PENDING_CONFIRMATION','CONFIRMED','REJECTED','CANCELLED'])('redirects a %s TERMS_V2 payment URL without a payment request', async status => {
  const terms = directBooking({
    status, booking_contract:'TERMS_V2',
    accepted_terms:{text:'Điều khoản đã lưu',revision:'123e4567-e89b-42d3-a456-426614174000',accepted_at:now},
    facility_contact:{phone:'0901234567',zalo:null}, deposit_amount:null, remaining_amount:null,
    confirmed_at:status==='CONFIRMED'?now:null, confirmed_by_user_id:status==='CONFIRMED'?'5':null,
    rejected_at:status==='REJECTED'?now:null, rejection_reason:status==='REJECTED'?'Không thể phục vụ':null,
    cancelled_at:status==='CANCELLED'?now:null, cancelled_by:status==='CANCELLED'?'CUSTOMER':null,
    cancellation_reason:status==='CANCELLED'?'Đổi lịch':null, reconciliation_history:[],
  });
  const calls = transport({detail:()=>ok(terms)});
  mount('/bookings/91/payment');
  expect(await screen.findByText('Điều khoản đã lưu')).toBeTruthy();
  expect(screen.getByTestId('location').textContent).toBe('/bookings/91');
  expect(calls.every(({u,options})=>['/api/v1/auth/session','/api/v1/bookings/91'].includes(u.pathname)&&options.method==='GET')).toBe(true);
});
it.each(['PENDING_CONFIRMATION','CONFIRMED'])('renders %s TERMS_V2 details and limits Customer cancellation',async status=>{
  const terms=directBooking({status,booking_contract:'TERMS_V2',accepted_terms:{text:'Điều khoản đã lưu',revision:'123e4567-e89b-42d3-a456-426614174000',accepted_at:now},
    confirmed_at:status==='CONFIRMED'?now:null,confirmed_by_user_id:status==='CONFIRMED'?'5':null,
    facility_contact:{phone:'0901234567',zalo:null},deposit_amount:null,remaining_amount:null,
    rejected_at:null,rejection_reason:null,reconciliation_history:[]});
  const calls=transport({detail:()=>ok(terms)});
  mount('/bookings/91');
  expect(await screen.findByText('Điều khoản đã lưu')).toBeTruthy();
  expect(screen.queryAllByRole('button',{name:'Hủy đặt sân'})).toHaveLength(status==='PENDING_CONFIRMATION'?1:0);
  expect(screen.queryByRole('link',{name:'Mở Zalo'})).toBeNull();
  expect(screen.queryByText('Trao đổi tiền cọc trực tiếp')).toBeNull();
  expect(calls.every(({options})=>options.method==='GET')).toBe(true);
});
it('shows published Terms and contact, totals available slots, and changes date from the server clock',async()=>{
  const calls=transport({publicFacility:{...facility,phone:'0901234567',terms_available:true,
    booking_terms:{text:'Điều khoản fixture đã công bố',revision:'123e4567-e89b-42d3-a456-426614174000'}}});
  mount();
  expect(await screen.findByText('Điều khoản fixture đã công bố')).toBeTruthy();
  expect(screen.queryByRole('heading',{name:'Chính sách hủy'})).toBeNull();
  expect(screen.getByRole('link',{name:'0901234567'}).getAttribute('href')).toBe('tel:0901234567');
  fireEvent.click(await screen.findByRole('button',{name:/09:00–09:30/}));
  expect(screen.getByText('Tổng giá trị dự kiến')).toBeTruthy();
  expect(screen.getByText('40.001 ₫')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Ngày mai'}));
  await waitFor(()=>expect(calls.some(({u})=>u.pathname.endsWith('/availability')&&u.searchParams.get('date')==='2026-10-06')).toBe(true));
});

it('returns a facility opened from recurring results to the original recurring search',async()=>{
  const calls=transport();
  const query='mode=recurring&weekday=1&start_date=2026-10-05&end_date=2026-10-12&start_time=09%3A00&end_time=09%3A30';
  mount('/facilities/1?'+query);
  const back=await screen.findByRole('link',{name:'Về kết quả lịch cố định'});
  expect(new URL(back.getAttribute('href'),'http://app.local').searchParams.get('weekday')).toBe('1');
  expect(back.getAttribute('href')).toContain('mode=recurring');
  expect(calls.some(({u})=>u.pathname.endsWith('/availability'))).toBe(false);
});

it('renders each authoritative slot state and only enables available slots',async()=>{
  const states=['AVAILABLE','HELD','BOOKED','BLOCKED','UNPRICED','PAST'];
  const daySlots=states.map((state,index)=>({
    start_at:new Date(Date.UTC(2026,9,5,2,index*30)).toISOString(),
    end_at:new Date(Date.UTC(2026,9,5,2,(index+1)*30)).toISOString(),
    slot_amount:state==='UNPRICED'?null:'40000',state,
  }));
  transport({availability:()=>ok({court_id:'2',date:'2026-10-05',slots:daySlots})});
  mount();
  await screen.findByRole('button',{name:/09:00–09:30/});
  const buttons=Array.from(document.querySelectorAll('.fd-slot'));
  expect(buttons).toHaveLength(6);
  for (const [index,button] of buttons.entries()) {
    expect(button.classList.contains(states[index])).toBe(true);
    expect(button.disabled).toBe(index!==0);
  }
});

it('shows one return action, the selected slot values and no developer inspector in the normal confirmation',async()=>{
  const calls=transport();
  mount();await confirm();
  expect(screen.getAllByRole('link',{name:'Quay lại'})).toHaveLength(1);
  expect(screen.queryByRole('region',{name:'Chẩn đoán recovery development'})).toBeNull();
  expect(screen.getByText('80.001 ₫')).toBeTruthy();
  expect(creates(calls)).toHaveLength(0);
});
async function confirm(){
  await screen.findByText('Customer fixture');
  fireEvent.click(await screen.findByRole('button',{name:/09:00–09:30/}));
  fireEvent.click(screen.getByRole('button',{name:/09:30–10:00/}));
  fireEvent.click(screen.getByRole('button',{name:'Tiếp tục đặt sân ›'}));
  await screen.findByRole('heading',{name:'Xác nhận đặt sân'});
}
const creates=calls=>calls.filter(c=>c.options.method==='POST' && c.u.pathname==='/api/v1/bookings');
afterEach(()=>vi.useRealTimers());

it('malformed Booking list shows error instead of empty state',async()=>{transport({list:()=>ok(null,{page:1,page_size:20,total:0})});mount('/bookings');expect(await screen.findByRole('alert')).toBeTruthy();expect(screen.queryByText(/Bạn chưa có lịch đặt sân/)).toBeNull();});
it('Direct Customer history rejects detail-field leakage and renders the corrected summary',async()=>{
  const direct={id:'47',court_id:'8',status:'CONFIRMED',booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',
    start_at:'2026-11-02T01:00:00.000Z',end_at:'2026-11-02T02:00:00.000Z',expires_at:null,confirmation_expires_at:null,
    created_at:now,total_amount:'80000',deposit_amount:'24000',remaining_amount:'56000',facility_name_snapshot:'BOOKING_V3_MANUAL_DEMO',
    facility_address_snapshot:'Địa chỉ demo',court_name_snapshot:'Sân demo',create_request_id:'123e4567-e89b-42d3-a456-426614174000',
    facility_contact:{phone:'0901234567',zalo:'0907654321'}};
  transport({list:()=>ok([{...direct,confirmed_by_user_id:null}],{page:1,page_size:20,total:1})});
  const first=mount('/bookings');expect(await screen.findByRole('alert')).toBeTruthy();first.unmount();
  transport({list:()=>ok([direct],{page:1,page_size:20,total:1})});mount('/bookings');
  expect(await screen.findByText('BOOKING_V3_MANUAL_DEMO')).toBeTruthy();expect(screen.getByText('BOOKING #47')).toBeTruthy();
});
it('malformed Booking detail required slots shows error instead of crashing',async()=>{transport({detail:()=>ok({...booking,slots:null})});mount('/bookings/91');expect(await screen.findByRole('alert')).toBeTruthy();expect(screen.queryByText('Chi tiết đặt sân')).toBeTruthy();});
it('confirmed booking renders cutoff deadline and cancels through accessible modal',async()=>{
  let cancelled=false;const confirmed={...booking,status:'CONFIRMED',start_at:'2026-10-06T02:00:00.000Z',end_at:'2026-10-06T03:00:00.000Z',cancellation_cutoff_hours_snapshot:2};
  const calls=transport({detail:()=>ok({...confirmed,status:cancelled?'CANCELLED':'CONFIRMED'}),cancel:()=>{cancelled=true;return ok({booking:{id:'91',status:'CANCELLED',cancelled_by:'CUSTOMER',cancellation_reason:null,cancelled_at:now},refund:{id:'8',booking_id:'91',amount:'24000',status:'PENDING',requested_at:now}})}});
  mount('/bookings/91');expect(await screen.findByText('Tiền cọc đã được xác nhận')).toBeTruthy();expect(screen.getByText('2 giờ')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Hủy đặt sân'}));expect(screen.getByRole('dialog',{name:'Xác nhận hủy đặt sân?'})).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));
  await screen.findByRole('heading',{name:'Thông tin hủy đặt sân'});expect(screen.queryByText('Booking đã được hủy.')).toBeNull();expect(screen.queryByRole('heading',{name:'Cập nhật trạng thái'})).toBeNull();expect(calls.filter(call=>call.options.method==='POST'&&call.u.pathname.endsWith('/cancel'))).toHaveLength(1);
});
it('Customer V3 PENDING_PAYMENT can cancel once without inventing a Refund',async()=>{
  let cancelled=false;const pending=v3Booking({expires_at:'2026-10-05T01:05:00.000Z'});
  const calls=transport({detail:()=>ok(cancelled?{...pending,status:'CANCELLED',cancelled_at:now,cancelled_by:'CUSTOMER',cancellation_reason:null,refund:null}:pending),cancel:()=>{cancelled=true;return ok({booking:{id:'91',status:'CANCELLED',cancelled_by:'CUSTOMER',cancellation_reason:null,cancelled_at:now},refund:null});}});
  mount('/bookings/91');expect(await screen.findByRole('heading',{name:'Hủy yêu cầu đặt sân'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Hủy đặt sân'}));expect(screen.getAllByText(/không tạo yêu cầu hoàn tiền/)).toHaveLength(2);fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));
  expect(await screen.findByRole('heading',{name:'Thông tin hủy đặt sân'})).toBeTruthy();expect(screen.queryByRole('heading',{name:'Hoàn cọc'})).toBeNull();expect(calls.filter(call=>call.u.pathname.endsWith('/cancel'))).toHaveLength(1);
});
it('Direct PENDING_CONFIRMATION requires reason and an explicit transfer declaration before one cancellation request',async()=>{
  let reads=0;const pending=directBooking({});
  const calls=transport({detail:()=>{reads++;return ok(pending);},cancel:()=>Promise.reject(new TypeError('response lost'))});
  mount('/bookings/91');expect(await screen.findByRole('heading',{name:'Hủy yêu cầu đặt sân'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Hủy đặt sân'}));
  const submit=screen.getByRole('button',{name:'Xác nhận hủy'});expect(submit.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Lý do (bắt buộc)'),{target:{value:'Không tiếp tục đặt sân'}});expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('Chưa chuyển tiền cọc'));expect(submit.disabled).toBe(false);
  const before=reads;fireEvent.click(submit);fireEvent.click(submit);
  await waitFor(()=>expect(reads).toBeGreaterThan(before));
  const posts=calls.filter(call=>call.u.pathname.endsWith('/cancel')&&call.options.method==='POST');expect(posts).toHaveLength(1);
  expect(JSON.parse(posts[0].options.body)).toEqual({reason:'Không tiếp tục đặt sân',deposit_transfer_status:'NOT_TRANSFERRED'});
  expect(screen.getByRole('button',{name:'Hủy đặt sân'}).disabled).toBe(true);
});
it('Direct pending cancellation sends transferred-unconfirmed exactly and blocks an overlong reason',async()=>{
  const calls=transport({detail:()=>ok(directBooking({})),cancel:()=>Promise.reject(new TypeError('response lost'))});mount('/bookings/91');
  fireEvent.click(await screen.findByRole('button',{name:'Hủy đặt sân'}));const reason=screen.getByLabelText('Lý do (bắt buộc)'),submit=screen.getByRole('button',{name:'Xác nhận hủy'});
  fireEvent.change(reason,{target:{value:'x'.repeat(501)}});fireEvent.click(screen.getByLabelText('Đã chuyển nhưng chủ sân chưa xác nhận'));expect(submit.disabled).toBe(true);expect(calls.filter(call=>call.u.pathname.endsWith('/cancel'))).toHaveLength(0);
  fireEvent.change(reason,{target:{value:'Cần chủ sân đối soát'}});fireEvent.click(submit);
  await waitFor(()=>expect(calls.filter(call=>call.u.pathname.endsWith('/cancel'))).toHaveLength(1));expect(JSON.parse(calls.find(call=>call.u.pathname.endsWith('/cancel')).options.body).deposit_transfer_status).toBe('TRANSFERRED_UNCONFIRMED');
});
it('Direct cancellation is absent for CANCELLED or inaccessible Customer bookings',async()=>{
  transport({detail:()=>ok(directBooking({status:'CANCELLED',cancelled_at:now,cancelled_by:'CUSTOMER',cancellation_reason:'Đổi kế hoạch'}))});mount('/bookings/91');expect(await screen.findByRole('heading',{name:'Thông tin hủy đặt sân'})).toBeTruthy();expect(screen.queryByRole('button',{name:'Hủy đặt sân'})).toBeNull();
});
it('Customer cannot reach cancellation controls for a booking the backend does not expose to them',async()=>{transport({detail:()=>fail(404,'RESOURCE_NOT_FOUND')});mount('/bookings/91');expect(await screen.findByRole('alert')).toBeTruthy();expect(screen.queryByRole('button',{name:'Hủy đặt sân'})).toBeNull();});
it('Customer V3 CONFIRMED cancellation renders only the authoritative PENDING Refund',async()=>{
  let cancelled=false;const confirmed=v3Booking({status:'CONFIRMED',start_at:'2026-10-06T02:00:00.000Z',end_at:'2026-10-06T03:00:00.000Z',cancellation_cutoff_hours_snapshot:2,transfer_claimed_at:now,confirmed_at:now,confirmed_by_user_id:'10'});
  const refund={id:'8',booking_id:'91',amount:'24000',status:'PENDING',reason:'Đổi kế hoạch',requested_at:now,proof_submitted_at:null,confirmed_at:null,refunded_at:null};
  transport({detail:()=>ok(cancelled?{...confirmed,status:'CANCELLED',cancelled_at:now,cancelled_by:'CUSTOMER',cancellation_reason:'Đổi kế hoạch',refund}:confirmed),cancel:()=>{cancelled=true;return ok({booking:{id:'91',status:'CANCELLED',cancelled_by:'CUSTOMER',cancellation_reason:'Đổi kế hoạch',cancelled_at:now},refund:{id:'8',booking_id:'91',amount:'24000',status:'PENDING',requested_at:now}});}});
  mount('/bookings/91');fireEvent.click(await screen.findByRole('button',{name:'Hủy đặt sân'}));fireEvent.change(screen.getByLabelText('Lý do (không bắt buộc)'),{target:{value:'Đổi kế hoạch'}});fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));
  expect(await screen.findByText('Chờ hoàn tiền')).toBeTruthy();expect(screen.queryByText('Đã hoàn tiền')).toBeNull();
});
it('transfer claim alone never creates a Refund UI without an authoritative refund object',async()=>{
  transport({detail:()=>ok(v3Booking({status:'CANCELLED',transfer_claimed_at:now,cancelled_at:now,cancelled_by:'OWNER',cancellation_reason:'Không thể phục vụ',refund:null}))});mount('/bookings/91');
  expect(await screen.findByRole('heading',{name:'Thông tin hủy đặt sân'})).toBeTruthy();expect(screen.queryByRole('heading',{name:'Hoàn cọc'})).toBeNull();expect(screen.queryByText(/Chờ hoàn tiền|Đã hoàn tiền/)).toBeNull();
});
it.each([[0,true],[null,false],[2,false]])('confirmed cutoff %s eligibility follows server time',async(cutoff,enabled)=>{
  const start=enabled?'2026-10-05T02:00:00.000Z':'2026-10-05T01:00:00.000Z';transport({detail:()=>ok({...booking,status:'CONFIRMED',start_at:start,end_at:'2026-10-05T03:00:00.000Z',cancellation_cutoff_hours_snapshot:cutoff})});mount('/bookings/91');await screen.findByText('Tiền cọc đã được xác nhận');
  const button=screen.queryByRole('button',{name:'Hủy đặt sân'});expect(Boolean(button&&!button.disabled)).toBe(enabled);
});
it('disables cancellation when the deadline passes while the detail page remains open',async()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-10-05T01:00:00.000Z'));
  try{
    transport({detail:()=>ok({...booking,status:'CONFIRMED',start_at:'2026-10-05T02:00:00.000Z',end_at:'2026-10-05T03:00:00.000Z',cancellation_cutoff_hours_snapshot:0})});
    mount('/bookings/91');await act(async()=>{await Promise.resolve();});
    expect(screen.getByRole('button',{name:'Hủy đặt sân'}).disabled).toBe(false);
    await act(async()=>{vi.setSystemTime(new Date('2026-10-05T02:00:00.000Z'));await vi.advanceTimersByTimeAsync(1000);});
    expect(screen.getByRole('button',{name:'Hủy đặt sân'}).disabled).toBe(true);
    expect(screen.getByText('Đã qua thời hạn cho phép hủy booking.')).toBeTruthy();
  }finally{vi.useRealTimers();}
});
it('malformed cancellation response fails closed but a valid authoritative recovery resolves uncertainty',async()=>{let reads=0;transport({detail:()=>{reads++;return ok({...booking,status:'CONFIRMED',start_at:'2026-10-06T02:00:00.000Z',cancellation_cutoff_hours_snapshot:2});},cancel:()=>ok({booking:{id:'91',status:'CANCELLED'},refund:null})});mount('/bookings/91');fireEvent.click(await screen.findByRole('button',{name:'Hủy đặt sân'}));const before=reads;fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));await waitFor(()=>expect(reads).toBeGreaterThan(before));expect(screen.queryByText(/Kết quả yêu cầu chưa rõ|Chưa xác minh được trạng thái/)).toBeNull();expect(screen.getByRole('button',{name:'Hủy đặt sân'}).disabled).toBe(false);});

it.each([
  ['wrong booking id',{id:'92',amount:'24000'}],
  ['wrong refund amount',{id:'91',amount:'1'}],
])('strict cancellation response rejects %s and performs one authoritative recovery',async(_label,bad)=>{
  let reads=0;const confirmed={...booking,status:'CONFIRMED',start_at:'2026-10-06T02:00:00.000Z',cancellation_cutoff_hours_snapshot:2};
  const calls=transport({detail:()=>{reads++;return ok(confirmed);},cancel:()=>ok({booking:{id:bad.id,status:'CANCELLED',cancelled_by:'CUSTOMER',cancellation_reason:null,cancelled_at:now},refund:{id:'8',booking_id:bad.id,amount:bad.amount,status:'PENDING',requested_at:now}})});
  mount('/bookings/91');fireEvent.click(await screen.findByRole('button',{name:'Hủy đặt sân'}));const before=reads;fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));
  await waitFor(()=>expect(reads).toBeGreaterThan(before));expect(calls.filter(call=>call.u.pathname.endsWith('/cancel'))).toHaveLength(1);expect(screen.getByRole('button',{name:'Hủy đặt sân'}).disabled).toBe(false);
});

it('cancellation timeout refetches authority and never retries the mutation',async()=>{
  let reads=0;const confirmed={...booking,status:'CONFIRMED',start_at:'2026-10-06T02:00:00.000Z',cancellation_cutoff_hours_snapshot:2};
  const calls=transport({detail:()=>{reads++;return ok(confirmed);},cancel:options=>new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true}))});
  mount('/bookings/91');fireEvent.click(await screen.findByRole('button',{name:'Hủy đặt sân'}));vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));
  await act(async()=>{await vi.advanceTimersByTimeAsync(20001);});vi.useRealTimers();await waitFor(()=>expect(reads).toBeGreaterThan(1));expect(calls.filter(call=>call.u.pathname.endsWith('/cancel'))).toHaveLength(1);
});

it('unknown cancellation result is cleared only after a validated authoritative recovery',async()=>{
  let reads=0;const confirmed={...booking,status:'CONFIRMED',start_at:'2026-10-06T02:00:00.000Z',cancellation_cutoff_hours_snapshot:2};
  transport({detail:()=>{reads++;return ok(confirmed);},cancel:()=>Promise.reject(new TypeError('lost response'))});mount('/bookings/91');
  fireEvent.click(await screen.findByRole('button',{name:'Hủy đặt sân'}));const before=reads;fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));
  await waitFor(()=>expect(reads).toBeGreaterThan(before));expect(screen.queryByText(/Kết quả yêu cầu chưa rõ|Chưa xác minh được trạng thái/)).toBeNull();expect(screen.getByRole('button',{name:'Hủy đặt sân'}).disabled).toBe(false);
});

it('failed unknown-result recovery preserves snapshot, warning and mutation protection until retry succeeds',async()=>{
  let reads=0,failRecovery=true;const confirmed={...booking,status:'CONFIRMED',start_at:'2026-10-06T02:00:00.000Z',cancellation_cutoff_hours_snapshot:2};
  transport({detail:()=>{reads++;return reads<=1||!failRecovery?ok(confirmed):fail(503,'UNAVAILABLE');},cancel:()=>Promise.reject(new TypeError('lost response'))});mount('/bookings/91');
  fireEvent.click(await screen.findByRole('button',{name:'Hủy đặt sân'}));fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));
  expect(await screen.findByText(/Kết quả yêu cầu chưa rõ và chưa thể xác minh/)).toBeTruthy();expect(screen.getByText('Snapshot fixture')).toBeTruthy();expect(screen.getByRole('button',{name:'Hủy đặt sân'}).disabled).toBe(true);
  failRecovery=false;fireEvent.click(screen.getByRole('button',{name:'Đồng bộ lại'}));await waitFor(()=>expect(screen.queryByText(/Kết quả yêu cầu chưa rõ|Chưa xác minh được trạng thái/)).toBeNull());expect(screen.getByRole('button',{name:'Hủy đặt sân'}).disabled).toBe(false);
});

it('409 recovery clears stale state after a valid refetch and does not retry the mutation',async()=>{
  let reads=0,posts=0;const confirmed={...booking,status:'CONFIRMED',start_at:'2026-10-06T02:00:00.000Z',cancellation_cutoff_hours_snapshot:2};
  transport({detail:()=>{reads++;return ok(confirmed);},cancel:()=>{posts++;return fail(409,'INVALID_BOOKING_STATE');}});mount('/bookings/91');
  fireEvent.click(await screen.findByRole('button',{name:'Hủy đặt sân'}));const before=reads;fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));await waitFor(()=>expect(reads).toBeGreaterThan(before));expect(posts).toBe(1);expect(screen.queryByText(/Chưa xác minh|Trạng thái có thể đã thay đổi/)).toBeNull();
});

it.each([
  ['malformed', bookingValue=>ok({...bookingValue,slots:null})],
  ['wrong booking id', bookingValue=>ok({...bookingValue,id:'92'})],
])('%s recovery response cannot clear unknown-result protection',async(_label,recovery)=>{
  let reads=0;const confirmed={...booking,status:'CONFIRMED',start_at:'2026-10-06T02:00:00.000Z',cancellation_cutoff_hours_snapshot:2};
  transport({detail:()=>{reads++;return reads<=1?ok(confirmed):recovery(confirmed);},cancel:()=>Promise.reject(new TypeError('lost response'))});mount('/bookings/91');
  fireEvent.click(await screen.findByRole('button',{name:'Hủy đặt sân'}));fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));expect(await screen.findByText(/Kết quả yêu cầu chưa rõ và chưa thể xác minh/)).toBeTruthy();expect(screen.getByRole('button',{name:'Hủy đặt sân'}).disabled).toBe(true);expect(screen.getByText('Snapshot fixture')).toBeTruthy();
});

it('selection → confirmation shows exact estimates; POST is explicit, whitelist + CSRF, then real snapshot detail',async()=>{
  const calls=transport();mount();await confirm();expect(creates(calls)).toHaveLength(0);
  expect(screen.getByText('Tổng tiền dự kiến')).toBeTruthy();expect(screen.getByText('80.001 ₫')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Xác nhận đặt sân'}));
  await screen.findByRole('heading',{name:'Chi tiết đặt sân'});
  expect(screen.getByText('Snapshot fixture')).toBeTruthy();expect(screen.getByText('Chờ thanh toán')).toBeTruthy();
  expect(screen.queryByText('Đã xác nhận')).toBeNull();expect(creates(calls)).toHaveLength(1);
  const post=creates(calls)[0].options;expect(post.headers['X-CSRF-Token']).toBe('csrf-test');
  expect(JSON.parse(post.body)).toEqual({court_id:'2',start_at:slots[0].start_at,end_at:slots[1].end_at});
  expect(screen.getByTestId('location').textContent).toBe('/bookings/91');
});
it('successful V2 create routes directly to its read-only transfer instructions',async()=>{
  const v2={...booking,status:'PENDING_CONFIRMATION',booking_flow_version:2,confirmation_expires_at:'2026-10-05T01:30:00.000Z',transfer_reference:'CLDN 91'};
  const calls=transport({create:()=>ok(v2,{},201),detail:()=>ok(v2)});mount();await confirm();
  fireEvent.click(screen.getByRole('button',{name:'Xác nhận đặt sân'}));
  await screen.findByRole('heading',{name:'Hướng dẫn chuyển tiền cọc'});
  expect(screen.getByTestId('location').textContent).toBe('/bookings/91/payment');
  expect(creates(calls)).toHaveLength(1);expect(screen.queryByRole('button',{name:'Gửi minh chứng'})).toBeNull();
});
it('successful V3 create validates the strict detail response and routes to payment',async()=>{
  const v3=v3Booking({
    qr_image_url:'data:image/png;base64,ZmFrZQ==',
    qr_image_expires_at:null,
  });
  const calls=transport({create:()=>ok(v3,{},201),detail:()=>ok(v3)});mount();await confirm();
  fireEvent.click(screen.getByRole('button',{name:/Xác nhận đặt sân/}));
  await screen.findByText('CLDN 91');
  expect(screen.getByTestId('location').textContent).toBe('/bookings/91/payment');
  expect(creates(calls)).toHaveLength(1);
});

it('malformed V3 create response is treated as unknown and is never retried automatically',async()=>{
  const malformed=v3Booking({bank_bin_snapshot:null});
  const calls=transport({create:()=>ok(malformed,{},201)});mount();await confirm();
  fireEvent.click(screen.getByRole('button',{name:/Xác nhận đặt sân/}));
  await screen.findByText(/Chưa xác định được kết quả tạo booking/);
  expect(creates(calls)).toHaveLength(1);
  expect(screen.getByTestId('location').textContent).toBe('/facilities/1/booking-confirm');
});

it('back preserves valid memory selection, while remount/direct confirmation has no selection and never POSTs',async()=>{
  const calls=transport();const view=mount();await confirm();fireEvent.click(screen.getByRole('link',{name:'Quay lại'}));
  await screen.findByRole('button',{name:/09:00–09:30/});expect(screen.getAllByRole('button',{pressed:true}).filter(b=>b.classList.contains('fd-slot'))).toHaveLength(2);
  view.unmount();mount('/facilities/1/booking-confirm');await screen.findByText(/Thông tin khung giờ đã chọn không còn/);
  expect(screen.getByRole('link',{name:/Chọn lại khung giờ/}).getAttribute('href')).toBe('/facilities/1');expect(creates(calls)).toHaveLength(0);
});
it('returning to Detail revalidates saved selection against changed availability',async()=>{
  let blocked=false;transport({availability:()=>ok({court_id:'2',slots:slots.map(s=>({...s,state:blocked?'HELD':'AVAILABLE'}))})});mount();await confirm();blocked=true;
  fireEvent.click(screen.getByRole('link',{name:'Quay lại'}));await screen.findByRole('button',{name:/09:00–09:30/});expect(screen.getByRole('button',{name:'Tiếp tục đặt sân ›'}).disabled).toBe(true);
});
it('double submit sends only one POST while pending',async()=>{
  let finish;const calls=transport({create:()=>new Promise(resolve=>{finish=resolve;})});mount();await confirm();
  const button=screen.getByRole('button',{name:'Xác nhận đặt sân'});fireEvent.click(button);fireEvent.click(button);expect(creates(calls)).toHaveLength(1);expect(button.disabled).toBe(true);
  await act(async()=>finish(ok(booking,{},201)));await screen.findByText('Snapshot fixture');
});
it.each([[403,'FORBIDDEN'],[409,'SLOT_UNAVAILABLE'],[422,'BOOKING_TOO_FAR'],[422,'BOOKING_AMOUNT_TOO_LARGE']])('create %s %s is a visible error, no automatic retry',async(status,code)=>{
  const calls=transport({create:()=>fail(status,code)});mount();await confirm();fireEvent.click(screen.getByRole('button',{name:'Xác nhận đặt sân'}));
  await screen.findByRole('alert');expect(creates(calls)).toHaveLength(1);expect(screen.getByRole('button',{name:'Xác nhận đặt sân'}).disabled).toBe(true);
});
it.each([
  ['PENDING_BOOKING_LIMIT_REACHED','Bạn đã có tối đa 2 đơn đặt sân đang chờ xác nhận. Vui lòng chờ chủ sân xử lý hoặc hủy một đơn trước khi đặt tiếp.'],
  ['PENDING_OCCURRENCE_LIMIT_REACHED','Bạn đã đạt giới hạn 14 buổi đặt sân đang chờ xác nhận. Vui lòng chờ chủ sân xử lý hoặc hủy lịch trước khi đặt tiếp.'],
])('pending limit %s is definitive and shows exact guidance without recovery',async(code,message)=>{
  const calls=transport({create:()=>fail(409,code)});mount();await confirm();
  fireEvent.click(screen.getByRole('button',{name:'Xác nhận đặt sân'}));
  expect(await screen.findByText(message)).toBeTruthy();
  expect(screen.getByTestId('location').textContent).toContain('/facilities/1/booking-confirm');
  expect(screen.queryByText(/Chưa xác định được kết quả/)).toBeNull();
  expect(creates(calls)).toHaveLength(1);
  expect(calls.some(call=>call.u.pathname.includes('/by-create-request/'))).toBe(false);
  expect(history.state?.bookingV3DirectCreate??null).toBeNull();
});
it('a pending create record does not start recovery GET while its POST is still in flight',async()=>{
  history.replaceState({},'');
  let finishCreate;
  const calls=transport({
    create:()=>new Promise(resolve=>{finishCreate=resolve;}),
    recovery:()=>fail(404,'RESOURCE_NOT_FOUND'),
  });
  mount();await confirm();fireEvent.click(screen.getByRole('button',{name:'Xác nhận đặt sân'}));
  await waitFor(()=>expect(creates(calls)).toHaveLength(1));
  await act(async()=>new Promise(resolve=>setTimeout(resolve,0)));
  expect(calls.filter(call=>call.u.pathname.includes('/by-create-request/'))).toHaveLength(0);
  await act(async()=>finishCreate(fail(409,'PENDING_BOOKING_LIMIT_REACHED')));
  expect(await screen.findByText('Bạn đã có tối đa 2 đơn đặt sân đang chờ xác nhận. Vui lòng chờ chủ sân xử lý hoặc hủy một đơn trước khi đặt tiếp.')).toBeTruthy();
  expect(screen.queryByText(/Chưa xác định được kết quả/)).toBeNull();
});
it('stale recovery from another Facility cannot race a new pending-limit 409 into UNKNOWN_RESULT',async()=>{
  history.replaceState({bookingV3DirectCreate:{
    create_request_id:'123e4567-e89b-42d3-a456-426614174099',outcome:'unknown',
    intent:{facility_id:'999',court_id:'998',start_at:slots[0].start_at,end_at:slots[1].end_at},
  }},'');
  let finishCreate;
  const calls=transport({
    create:()=>new Promise(resolve=>{finishCreate=resolve;}),
    recovery:()=>fail(404,'RESOURCE_NOT_FOUND'),
  });
  mount();await confirm();
  const submit=screen.getByRole('button',{name:'Xác nhận đặt sân'});expect(submit.disabled).toBe(false);
  fireEvent.click(submit);await waitFor(()=>expect(creates(calls)).toHaveLength(1));
  await act(async()=>finishCreate(fail(409,'PENDING_BOOKING_LIMIT_REACHED')));
  expect(await screen.findByText('Bạn đã có tối đa 2 đơn đặt sân đang chờ xác nhận. Vui lòng chờ chủ sân xử lý hoặc hủy một đơn trước khi đặt tiếp.')).toBeTruthy();
  expect(screen.queryByText(/Chưa xác định được kết quả/)).toBeNull();
  expect(calls.filter(call=>call.u.pathname.includes('/by-create-request/'))).toHaveLength(0);
  expect(history.state?.bookingV3DirectCreate?.create_request_id).toBe('123e4567-e89b-42d3-a456-426614174099');
});
it('401 create clears session and returns to login, no restore/POST after login',async()=>{
  const calls=transport({create:()=>fail(401,'SESSION_EXPIRED')});mount();await confirm();fireEvent.click(screen.getByRole('button',{name:'Xác nhận đặt sân'}));
  await screen.findByRole('heading',{name:'Đăng nhập'});expect(screen.getByTestId('location').textContent).toBe('/login');expect(creates(calls)).toHaveLength(1);
});
it.each(['network',500])('unknown create %s locks retry and links history without claiming failure',async(kind)=>{
  const calls=transport({create:()=>kind===500?fail(500,'INTERNAL_ERROR'):Promise.reject(new TypeError(kind))});mount();await confirm();
  fireEvent.click(screen.getByRole('button',{name:'Xác nhận đặt sân'}));await screen.findByText(/Chưa xác định được kết quả tạo booking/);
  expect(screen.getByRole('link',{name:'Lịch đặt sân của tôi'}).getAttribute('href')).toBe('/bookings');
  fireEvent.click(screen.getByRole('button',{name:'Xác nhận đặt sân'}));expect(creates(calls)).toHaveLength(1);
  fireEvent.click(screen.getByRole('link',{name:'Quay lại'}));await screen.findByRole('button',{name:/09:00–09:30/});
  fireEvent.click(screen.getByRole('button',{name:'Tiếp tục đặt sân ›'}));expect(screen.getByText(/Yêu cầu trước chưa xác định/)).toBeTruthy();expect(creates(calls)).toHaveLength(1);
});
it('actual API timeout aborts once, locks POST retry and offers recovery',async()=>{
  const calls=transport({create:options=>new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true}))});
  mount();await confirm();vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});fireEvent.click(screen.getByRole('button',{name:'Xác nhận đặt sân'}));
  await act(async()=>{await vi.advanceTimersByTimeAsync(20001);});vi.useRealTimers();await screen.findByText(/Chưa xác định được kết quả tạo booking/);expect(creates(calls)).toHaveLength(1);
});
it('navigation back while POST is in flight cannot issue a second create',async()=>{
  let finish;const calls=transport({create:()=>new Promise(resolve=>{finish=resolve;})});mount();await confirm();fireEvent.click(screen.getByRole('button',{name:'Xác nhận đặt sân'}));
  fireEvent.click(screen.getByRole('link',{name:'Quay lại'}));await screen.findByRole('button',{name:/09:00–09:30/});fireEvent.click(screen.getByRole('button',{name:'Tiếp tục đặt sân ›'}));
  expect(screen.getByText(/Yêu cầu trước chưa xác định/)).toBeTruthy();expect(creates(calls)).toHaveLength(1);await act(async()=>finish(ok(booking,{},201)));await screen.findByText('Snapshot fixture');
});
it('guest booking intent survives login in memory and returns to confirmation without auto-create',async()=>{
  let authenticated=false;
  const calls=transport({session:()=>authenticated?ok({user,csrf_token:'csrf-test'}):fail(401,'SESSION_EXPIRED')});
  const loginCall=globalThis.fetch;
  loginCall.mockImplementation(async(url,options)=>{
    const u=new URL(url);calls.push({u,options});expect(options.credentials).toBe('include');
    if(u.pathname.endsWith('/auth/session'))return authenticated?ok({user,csrf_token:'csrf-test'}):fail(401,'SESSION_EXPIRED');
    if(u.pathname.endsWith('/auth/login')){authenticated=true;return ok({user,csrf_token:'csrf-test'});}
    if(u.pathname.endsWith('/facilities/1'))return ok(facility);
    if(u.pathname.endsWith('/availability'))return ok({court_id:'2',date:'2026-10-05',slots});
    if(u.pathname.endsWith('/facilities'))return ok([],{page:1,page_size:4,total:0});
    throw new Error('Unexpected test request '+u.pathname);
  });
  mount();fireEvent.click(await screen.findByRole('button',{name:/09:00–09:30/}));
  expect(screen.getByText(/Đăng nhập để tiếp tục với sân và khung giờ đang chọn/)).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'Tiếp tục đặt sân ›'}));
  await screen.findByRole('heading',{name:'Đăng nhập'});
  fireEvent.change(screen.getByLabelText('Email'),{target:{value:'test@example.com'}});fireEvent.change(screen.getByLabelText('Mật khẩu',{exact:true}),{target:{value:'TestPassword1'}});
  fireEvent.click(screen.getByRole('button',{name:'Đăng nhập'}));await waitFor(()=>expect(screen.getByTestId('location').textContent).toBe('/facilities/1/booking-confirm'));expect(screen.getByRole('heading',{name:'Xác nhận đặt sân'})).toBeTruthy();expect(creates(calls)).toHaveLength(0);
});
it('Admin cannot access personal booking routes or call their API',async()=>{
  const calls=transport({session:()=>ok({user:{...user,capabilities:['ADMIN']},csrf_token:'test'})});mount('/bookings');await screen.findByText('Không có quyền truy cập');expect(calls.some(c=>c.u.pathname==='/api/v1/bookings')).toBe(false);
});
it('list uses snapshots, all seven statuses, real IDs and pagination without photos or fake code',async()=>{
  const calls=transport({list:u=>ok(Object.keys(bookingLabels).map((status,i)=>({...booking,id:String(i+1),status})),{page:Number(u.searchParams.get('page')||1),page_size:10,total:17})});mount('/bookings?page=1&page_size=7');
  await screen.findByText('Chờ thanh toán');
  const bookingList = within(screen.getByRole('main'));
  for(const label of Object.values(bookingLabels))expect(bookingList.getByText(label)).toBeTruthy();
  expect(screen.queryByRole('img')).toBeNull();expect(screen.queryByText(/BK202/)).toBeNull();expect(screen.getAllByRole('link',{name:'Xem chi tiết'})[0].getAttribute('href')).toBe('/bookings/1');
  expect(screen.getByRole('button',{name:'Trang trước'}).disabled).toBe(true);fireEvent.click(screen.getByRole('button',{name:'Trang sau'}));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Trang sau'}).disabled).toBe(true));expect(calls.some(c=>c.u.search==='?page=2&page_size=10')).toBe(true);
});
it('list forwards only supported pagination query and ignores unrelated page tracking parameters',async()=>{
  const calls=transport({list:u=>ok([booking],{page:Number(u.searchParams.get('page')||1),page_size:Number(u.searchParams.get('page_size')),total:21})});
  mount('/bookings?utm_source=chatgpt.com&utm_medium=referral&utm_campaign=demo&page=1&page_size=20&unknown=value');
  expect(await screen.findByText('Snapshot fixture')).toBeTruthy();
  const reads=()=>calls.filter(call=>call.u.pathname==='/api/v1/bookings');
  expect(reads()).toHaveLength(1);
  expect(reads()[0].u.search).toBe('?page=1&page_size=10');
  fireEvent.click(screen.getByRole('button',{name:'Trang sau'}));
  await waitFor(()=>expect(reads()).toHaveLength(2));
  expect(reads()[1].u.search).toBe('?page=2&page_size=10');
  expect(screen.getByTestId('location').textContent).toContain('utm_source=chatgpt.com');
});
it.each([0, 1, 10, 11, 20, 21])('list paginates %i records in groups of ten', async total => {
  const calls = transport({list: url => {
    const page = Number(url.searchParams.get('page') || 1);
    const size = Number(url.searchParams.get('page_size'));
    const offset = (page - 1) * size;
    const rows = Array.from({length: Math.min(size, total - offset)}, (_, index) => ({...booking, id: String(offset + index + 1)}));
    return ok(rows, {page, page_size: size, total});
  }});
  mount('/bookings');
  const previous = () => screen.getByRole('button', {name: 'Trang trước'});
  const next = () => screen.getByRole('button', {name: 'Trang sau'});
  const details = () => screen.getAllByRole('link', {name: 'Xem chi tiết'});
  const pages = Math.ceil(total / 10);
  if (pages === 0) {
    await screen.findByText(/Bạn chưa có lịch đặt sân/);
    expect(screen.queryByRole('navigation', {name: 'Phân trang booking'})).toBeNull();
  }
  for (let page = 1; page <= pages; page += 1) {
    const offset = (page - 1) * 10;
    await waitFor(() => expect(details()[0].getAttribute('href')).toBe('/bookings/' + (offset + 1)));
    expect(details()).toHaveLength(Math.min(10, total - offset));
    expect(previous().disabled).toBe(page === 1);
    expect(next().disabled).toBe(page === pages);
    if (page < pages) fireEvent.click(next());
  }
  if (pages > 1) {
    fireEvent.click(previous());
    await waitFor(() => expect(details()[0].getAttribute('href')).toBe('/bookings/' + ((pages - 2) * 10 + 1)));
  }
  const reads = calls.filter(call => call.u.pathname === '/api/v1/bookings');
  expect(reads.length).toBeGreaterThanOrEqual(Math.max(1, pages));
  for (const {u} of reads) expect(u.searchParams.get('page_size')).toBe('10');
});
it('list distinguishes error and empty, explicit retry uses GET only',async()=>{
  let error=true;const calls=transport({list:()=>error?fail(503,'UNAVAILABLE'):ok([],{page:1,page_size:20,total:0})});mount('/bookings');await screen.findByRole('alert');expect(screen.queryByText(/Bạn chưa có lịch/)).toBeNull();error=false;fireEvent.click(screen.getByRole('button',{name:'Thử lại'}));await screen.findByText(/Bạn chưa có lịch/);expect(creates(calls)).toHaveLength(0);
});
it('ownership 404 hides detail and offers history recovery',async()=>{
  transport({detail:()=>fail(404,'RESOURCE_NOT_FOUND')});mount('/bookings/999');await screen.findByText(/Không tìm thấy booking hoặc/);expect(screen.queryByText('Snapshot fixture')).toBeNull();expect(screen.getByRole('link',{name:/Lịch đặt sân của tôi/}).getAttribute('href')).toBe('/bookings');
});
it('reload countdown uses server time, not client wall time or a fresh five minutes',async()=>{
  transport({detail:()=>ok(booking,{server_time:'2026-10-05T01:03:00.000Z'})});const view=mount('/bookings/91');
  expect((await screen.findByRole('timer')).textContent).toBe('02:00');view.unmount();mount('/bookings/91');expect((await screen.findByRole('timer')).textContent).toBe('02:00');
});
it('pending payment detail exposes payment CTA only while server-time hold remains',async()=>{
  transport();mount('/bookings/91');expect((await screen.findByRole('link',{name:'Thanh toán tiền cọc'})).getAttribute('href')).toBe('/bookings/91/payment');
});
it('focus refetch synchronizes server status and removes countdown',async()=>{
  let status='PENDING_PAYMENT';transport({detail:()=>ok({...booking,status})});mount('/bookings/91');await screen.findByRole('timer');status='EXPIRED';fireEvent(window,new Event('focus'));
  await screen.findByText('Đã hết hạn');expect(screen.queryByRole('timer')).toBeNull();
});
it('countdown zero refetches and uses server EXPIRED, with no mutation',async()=>{
  let tick=0;vi.spyOn(performance,'now').mockImplementation(()=>tick);
  let expired=false;const calls=transport({detail:()=>ok({...booking,status:expired?'EXPIRED':'PENDING_PAYMENT',expires_at:'2026-10-05T01:00:01.000Z'})});mount('/bookings/91');await screen.findByRole('timer');expired=true;
  tick=1500;await act(async()=>new Promise(resolve=>setTimeout(resolve,300)));
  // Focus is not needed: the interval must initiate the read.
  await screen.findByText('Đã hết hạn');expect(creates(calls)).toHaveLength(0);
});
it('sync error does not invent EXPIRED; explicit recovery works',async()=>{
  let error=false;transport({detail:()=>error?fail(503,'UNAVAILABLE'):ok(booking)});mount('/bookings/91');await screen.findByRole('timer');error=true;fireEvent(window,new Event('focus'));
  await screen.findByText(/Chưa xác minh được trạng thái hiện tại/);expect(screen.queryByText('Hết hạn')).toBeNull();expect(screen.queryByRole('timer')).toBeNull();error=false;fireEvent.click(screen.getByRole('button',{name:'Đồng bộ lại'}));await screen.findByRole('timer');expect(screen.queryByText(/Chưa xác minh được trạng thái hiện tại/)).toBeNull();
});
it('initial detail failure is blocking when no validated snapshot exists',async()=>{
  transport({detail:()=>fail(503,'UNAVAILABLE')});mount('/bookings/91');expect(await screen.findByRole('alert')).toBeTruthy();expect(screen.queryByText('Snapshot fixture')).toBeNull();expect(screen.getByRole('button',{name:'Thử lại'})).toBeTruthy();
});
it('aborted stale booking response cannot overwrite or warn on the next booking resource',async()=>{
  let resolveA;const bookingB={...booking,id:'92',status:'CONFIRMED',facility_name_snapshot:'Booking B facility'};
  transport({detail:u=>u.pathname.endsWith('/91')?new Promise(resolve=>{resolveA=resolve;}):ok(bookingB)});mountWithSwitcher();
  await waitFor(()=>expect(resolveA).toBeTypeOf('function'));fireEvent.click(screen.getByRole('button',{name:'Mở booking 92'}));expect(await screen.findByText('Booking B facility')).toBeTruthy();
  await act(async()=>resolveA(ok({...booking,status:'EXPIRED'})));expect(screen.getByText('Booking B facility')).toBeTruthy();expect(screen.queryByText('Snapshot fixture')).toBeNull();expect(screen.queryByText(/Chưa xác minh được trạng thái hiện tại/)).toBeNull();expect(screen.getByTestId('location').textContent).toBe('/bookings/92');
});
it('zero and failed sync do not create a refetch loop or local expiry',async()=>{
  let count=0;const calls=transport({detail:()=>{count++;return count<=1?ok({...booking,expires_at:now}):fail(503,'UNAVAILABLE');}});mount('/bookings/91');
  await screen.findByText(/Chưa xác minh được trạng thái hiện tại/);const previous=calls.length;await act(async()=>new Promise(resolve=>setTimeout(resolve,350)));expect(calls).toHaveLength(previous);expect(screen.queryByText('Hết hạn')).toBeNull();
});
it.each([
  ['PENDING_CONFIRMATION','Minh chứng đã được gửi. Vui lòng chờ chủ sân xác nhận.'],
  ['CONFIRMED','Đặt sân và khoản tiền cọc đã được chủ sân xác nhận. Số tiền còn lại 70% thanh toán tại sân.'],
  ['REJECTED','Minh chứng thanh toán đã bị từ chối. Booking này không thể gửi lại minh chứng.'],
  ['EXPIRED','Booking đã hết thời gian thanh toán.'],['COMPLETED','Booking đã hoàn thành.'],
])('%s has friendly state and no countdown/payment action',async(status,text)=>{
  transport({detail:()=>ok({...booking,status})});mount('/bookings/91');
  await screen.findByText(booking.facility_name_snapshot);
  const bookingDetail = within(screen.getByRole('main'));
  await bookingDetail.findByText(bookingLabels[status]);expect(screen.queryByRole('timer')).toBeNull();expect(bookingDetail.getByText(text)).toBeTruthy();expect(screen.queryByText(/Bước thanh toán sẽ được hỗ trợ/)).toBeNull();expect(screen.queryByRole('button',{name:/chuyển khoản|proof|Hủy/i})).toBeNull();
});
it('COMPLETED detail renders its authoritative completion timestamp',async()=>{
  transport({detail:()=>ok({...booking,status:'COMPLETED',completed_at:now})});mount('/bookings/91');
  await screen.findByText(bookingLabels.COMPLETED);expect(screen.getByText('Thời điểm hoàn tất')).toBeTruthy();
});

it('cancelled detail presents verified cancellation metadata with a neutral missing-reason fallback',async()=>{
  transport({detail:()=>ok({...booking,status:'CANCELLED',cancelled_at:now,cancelled_by:'OWNER',cancellation_reason:null})});mount('/bookings/91');
  expect(await screen.findByRole('heading',{name:'Thông tin hủy đặt sân'})).toBeTruthy();
  expect(screen.getByText('Chủ sân')).toBeTruthy();
  expect(screen.getByText('Không có lý do được ghi nhận.')).toBeTruthy();
  expect(screen.getAllByText('05/10/2026 08:00')).toHaveLength(2);
  expect(screen.queryByText('Booking đã được hủy.')).toBeNull();
  expect(screen.queryByRole('heading',{name:'Cập nhật trạng thái'})).toBeNull();
});
it('estimate preserves decimal and applies half-up only to total and deposit',()=>{
  expect(estimate([{slot_amount:'0.5'},{slot_amount:'0.5'}])).toEqual({total_amount:'1',deposit_amount:'0',remaining_amount:'1'});
  expect(estimate([{slot_amount:'5'}])).toEqual({total_amount:'5',deposit_amount:'2',remaining_amount:'3'});
  expect(estimate([{slot_amount:'999999999999.5'}]).total_amount).toBe('1000000000000');expect(estimate([{slot_amount:null}])).toBeNull();
});

it('V2 pending confirmation renders its authoritative countdown without a payment action',async()=>{
  transport({detail:()=>ok({...booking,status:'PENDING_CONFIRMATION',booking_flow_version:2,confirmation_expires_at:'2026-10-05T01:30:00.000Z',transfer_reference:'CLDN 91'})});
  mount('/bookings/91');expect((await screen.findByRole('timer')).textContent).toBe('30:00');
  expect(screen.getByText('Yêu cầu đặt sân đang chờ chủ sân xác nhận.')).toBeTruthy();
  expect(screen.queryByRole('link',{name:'Thanh toán tiền cọc'})).toBeNull();
});

it('Direct pending confirmation describes the off-site conversation without inventing a transfer declaration',async()=>{
  transport({detail:()=>ok(directBooking())});mount('/bookings/91');
  expect(await screen.findByText('Yêu cầu đang chờ chủ sân xác nhận sau khi hai bên trao đổi trực tiếp.')).toBeTruthy();
  expect(screen.queryByText(/Bạn đã khai báo chuyển khoản/)).toBeNull();
});

it('Direct confirmed keeps the manual deposit-confirmation copy',async()=>{
  const confirmed=directBooking({status:'CONFIRMED',confirmed_at:now,confirmed_by_user_id:'2',reconciliation_history:[
    ...directBooking().reconciliation_history,
    {id:'2',action:'OWNER_DIRECT_DEPOSIT_CONFIRMED',previous_status:'PENDING_CONFIRMATION',next_status:'CONFIRMED',reason:null,created_at:now,actor:{id:'2',full_name:'Owner fixture'}},
  ]});
  transport({detail:()=>ok(confirmed)});mount('/bookings/91');
  expect(await screen.findByText('Chủ sân đã đối chiếu và xác nhận nhận tiền cọc của booking này.')).toBeTruthy();
  expect(screen.getByText('Chủ sân đã đối chiếu và xác nhận nhận tiền cọc. Số tiền còn lại 70% thanh toán tại sân.')).toBeTruthy();
});

it('historical VietQR V3 pending retains transfer-reconciliation copy',async()=>{
  transport({detail:()=>ok(v3Booking({status:'PENDING_CONFIRMATION',transfer_claimed_at:now}))});mount('/bookings/91');
  expect(await screen.findByText('Bạn đã khai báo chuyển khoản. Slot vẫn được giữ trong khi chủ sân đối chiếu tiền thực nhận. Đây chưa phải xác nhận thanh toán thành công.')).toBeTruthy();
  expect(screen.queryByText('Yêu cầu đang chờ chủ sân xác nhận sau khi hai bên trao đổi trực tiếp.')).toBeNull();
});

it('legacy pending confirmation without a variant retains proof-submission copy',async()=>{
  transport({detail:()=>ok({...booking,status:'PENDING_CONFIRMATION'})});mount('/bookings/91');
  expect(await screen.findByText('Minh chứng đã được gửi. Vui lòng chờ chủ sân xác nhận.')).toBeTruthy();
  expect(screen.queryByText('Yêu cầu đang chờ chủ sân xác nhận sau khi hai bên trao đổi trực tiếp.')).toBeNull();
});

it('V3 confirmed detail uses reconciliation copy instead of proof approval copy',async()=>{
  const v3={...booking,status:'CONFIRMED',booking_flow_version:3,bank_bin_snapshot:'970436',facility_phone_snapshot:'0900000000',transfer_reference:'CLDN 91',
    transfer_claimed_at:now,payment_issue_reported_at:null,payment_issue_reason:null,payment_recheck_requested_at:null,payment_issue_closed_at:null,payment_issue_close_reason:null,
    confirmed_at:now,confirmed_by_user_id:'2',completed_at:null,cancelled_at:null,cancelled_by:null,cancellation_reason:null};
  transport({detail:()=>ok(v3)});mount('/bookings/91');
  expect(await screen.findByText('Chủ sân đã đối chiếu và xác nhận nhận tiền cọc của booking này.')).toBeTruthy();
  expect(screen.getByText('Chủ sân đã đối chiếu và xác nhận nhận tiền cọc. Số tiền còn lại 70% thanh toán tại sân.')).toBeTruthy();
  expect(screen.queryByText('Chủ sân đã duyệt minh chứng chuyển khoản của booking này.')).toBeNull();
});
