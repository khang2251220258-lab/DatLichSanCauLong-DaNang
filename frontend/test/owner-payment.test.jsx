import { expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ownerBookingListResponse } from '../src/services/responseValidators';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import { AppRoutes } from '../src/routes/AppRoutes';
import { AuthProvider } from '../src/features/auth/AuthContext';

const now='2026-10-06T01:00:00.000Z';
const proofExpiry=new Date(Date.parse(now)+300000).toISOString();
const user={id:'10',full_name:'Owner Fixture',capabilities:['CUSTOMER','OWNER']};
const proof={id:'13',status:'SUBMITTED',submitted_at:now,reviewed_at:null,rejection_reason:null};
const booking={id:'112',status:'PENDING_CONFIRMATION',booking_flow_version:1,transfer_reference:null,confirmation_expires_at:null,confirmed_by_user_id:null,start_at:'2026-10-07T02:00:00.000Z',end_at:'2026-10-07T03:00:00.000Z',created_at:now,total_amount:'120000',deposit_amount:'36000',remaining_amount:'84000',confirmed_at:null,completed_at:null,rejected_at:null,rejection_reason:null,cancelled_at:null,cancelled_by:null,cancellation_reason:null,customer:{id:'20',full_name:'Customer Fixture',phone:'0900000000'},facility:{id:'30',name:'Facility Fixture'},court:{id:'40',name:'Sân 1'},payment_proof:proof,refund:null,slots:[{start_at:'2026-10-07T02:00:00.000Z',end_at:'2026-10-07T02:30:00.000Z',hourly_rate_snapshot:'120000',slot_amount:'60000'},{start_at:'2026-10-07T02:30:00.000Z',end_at:'2026-10-07T03:00:00.000Z',hourly_rate_snapshot:'120000',slot_amount:'60000'}]};
const v3Booking=patch=>({...booking,booking_flow_version:3,transfer_reference:'CLDN 112',confirmation_expires_at:null,payment_proof:null,
  transfer_claimed_at:now,payment_issue_reported_at:null,payment_issue_reason:null,payment_recheck_requested_at:null,payment_issue_closed_at:null,payment_issue_close_reason:null,reconciliation_history:[],...patch});
const directBooking=patch=>{const {transfer_reference:_transferReference,payment_proof:_paymentProof,...base}=booking;return {...base,booking_flow_version:3,
  booking_flow_variant:'DIRECT_OWNER_CONTACT',confirmation_expires_at:null,create_request_id:'123e4567-e89b-42d3-a456-426614174000',
  facility_contact:{phone:'0901234567',zalo:'0907654321'},reconciliation_history:[{id:'501',action:'CUSTOMER_DIRECT_BOOKING_CREATED',
    previous_status:'PENDING_CONFIRMATION',next_status:'PENDING_CONFIRMATION',reason:null,created_at:now,actor:{id:'20',full_name:'Customer Fixture'}}],...patch};};
const ok=(data,meta={},status=200)=>new Response(JSON.stringify({data,meta:{server_time:now,...meta}}),{status});
const fail=(status,code)=>new Response(JSON.stringify({error:{code}}),{status});
function transport(overrides={}){const calls=[];vi.stubGlobal('fetch',vi.fn(async(url,options)=>{const u=new URL(url);calls.push({u,options});
  if(u.pathname.endsWith('/auth/session'))return ok({user:overrides.user||user,csrf_token:'a'.repeat(64)});
  if(u.pathname==='/api/v1/owner/bookings'&&options.method==='GET')return overrides.list?.()||ok([booking],{page:1,page_size:20,total:1});
  if(u.pathname==='/api/v1/owner/bookings/112')return overrides.detail?.()||ok(booking);
  if(u.pathname==='/api/v1/owner/bookings/112/cancel'&&options.method==='POST')return overrides.cancel?.(options)||ok({booking:{id:'112',status:'CANCELLED',cancelled_by:'OWNER',cancellation_reason:'Bảo trì sân',cancelled_at:now},refund:{id:'71',booking_id:'112',amount:'36000',status:'PENDING',requested_at:now}});
  if(u.pathname==='/api/v1/owner/bookings/112/confirm'&&options.method==='POST'&&overrides.directConfirm)return overrides.directConfirm(options);
  if(u.pathname==='/api/v1/owner/bookings/112/complete'&&options.method==='POST')return overrides.complete?.(options)||ok({booking:{id:'112',status:'COMPLETED',completed_at:now}});
  if(['/api/v1/owner/bookings/112/payment-confirm','/api/v1/owner/bookings/112/payment-not-received','/api/v1/owner/bookings/112/payment-issue-close'].includes(u.pathname)&&options.method==='POST')return overrides.v3Action?.(u.pathname,options)||ok({booking:{id:'112',status:u.pathname.endsWith('payment-confirm')?'CONFIRMED':u.pathname.endsWith('payment-not-received')?'PAYMENT_ISSUE':'REJECTED',confirmed_at:u.pathname.endsWith('payment-confirm')?now:null,confirmed_by_user_id:u.pathname.endsWith('payment-confirm')?'10':null,rejected_at:u.pathname.endsWith('payment-issue-close')?now:null,rejection_reason:u.pathname.endsWith('payment-issue-close')?'Đã đối soát':null}});
  if(u.pathname==='/api/v1/owner/payments/13'&&options.method==='GET')return overrides.proof?.()||ok({...proof,proof_image_url:'https://private.invalid/proof',proof_image_expires_at:proofExpiry,booking:{id:booking.id,status:booking.status,start_at:booking.start_at,end_at:booking.end_at,total_amount:booking.total_amount,deposit_amount:booking.deposit_amount,remaining_amount:booking.remaining_amount},customer:booking.customer,facility:booking.facility,court:booking.court});
  if(u.pathname.endsWith('/confirm'))return overrides.confirm?.()||ok({proof:{...proof,status:'APPROVED'},booking:{id:'112',status:'CONFIRMED'}});
  if(u.pathname.endsWith('/reject'))return overrides.reject?.(options)||ok({proof:{...proof,status:'REJECTED'},booking:{id:'112',status:'REJECTED'}});
  throw new Error('Unexpected '+u.pathname);
}));return calls;}
it('shows the Owner TERMS_V2 schedule, value and accepted Terms with no legacy actions',async()=>{
  const terms=directBooking({booking_contract:'TERMS_V2',deposit_amount:null,remaining_amount:null,reconciliation_history:[],
    accepted_terms:{text:'Điều khoản đã lưu',revision:'123e4567-e89b-42d3-a456-426614174000',accepted_at:now}});
  const calls=transport({detail:()=>ok(terms)});
  mount('/owner/bookings/112');
  expect(await screen.findByText('Điều khoản đã lưu')).toBeTruthy();
  expect(screen.getByText('Booking #112')).toBeTruthy();
  expect(screen.getByText('Customer Fixture')).toBeTruthy();
  expect(screen.getByText('07/10/2026')).toBeTruthy();
  expect(screen.getByText('09:00–10:00')).toBeTruthy();
  expect(screen.getByText('60 phút')).toBeTruthy();
  expect(screen.getAllByText('60.000 ₫')).toHaveLength(2);
  expect(screen.getByText(/Tổng giá trị đặt sân: 120.000/)).toBeTruthy();
  expect(screen.getByRole('button',{name:'Xác nhận đặt sân'})).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Xác nhận đã nhận tiền cọc'})).toBeNull();
  expect(calls.every(call=>call.options.method==='GET')).toBe(true);
});
it('Owner list refetches on focus so a booking created in another window becomes visible',async()=>{
  let reads=0;
  const calls=transport({list:()=>{
    reads+=1;
    const rows=reads===1?[]:[v3Booking({status:'PENDING_PAYMENT',transfer_claimed_at:null})];
    return ok(rows,{page:1,page_size:20,total:rows.length});
  }});
  mount('/owner/bookings');
  await waitFor(()=>expect(reads).toBe(1));
  fireEvent(window,new Event('focus'));
  expect(await screen.findByText('#112')).toBeTruthy();
  expect(calls.filter(call=>call.u.pathname==='/api/v1/owner/bookings')).toHaveLength(2);
});

function Location(){const l=useLocation();return <output data-testid="location">{l.pathname}</output>;}
function NavigateProbe(){const navigate=useNavigate();return <button hidden data-testid="navigate-booking-b" onClick={()=>navigate('/owner/bookings/113')}>B</button>;}
function mount(path){return render(<MemoryRouter initialEntries={[path]}><AuthProvider><Location/><NavigateProbe/><AppRoutes/></AuthProvider></MemoryRouter>);}

it('Owner list labels booking value and historical deposit separately in mixed results',async()=>{
  const {remaining_amount,confirmed_at,completed_at,rejected_at,rejection_reason,cancelled_at,cancelled_by,cancellation_reason,
    confirmed_by_user_id,slots,refund,reconciliation_history,...summary}=directBooking({});
  const legacy={...summary,booking_contract:'LEGACY'};
  const terms={...summary,id:'113',booking_contract:'TERMS_V2',status:'REJECTED',deposit_amount:null,facility_contact:{phone:'0901234567',zalo:null}};
  const meta={page:1,page_size:20,total:2,server_time:now};
  expect(ownerBookingListResponse({data:[legacy,terms],meta})).toBe(true);
  expect(ownerBookingListResponse({data:[{...legacy,deposit_amount:null},terms],meta})).toBe(false);
  expect(ownerBookingListResponse({data:[legacy,{...terms,deposit_amount:'0'}],meta})).toBe(false);
  transport({list:()=>ok([legacy,terms],meta)});
  mount('/owner/bookings');
  const termsRow=(await screen.findByText('#113')).closest('[role="row"]');
  const legacyRow=screen.getByText('#112').closest('[role="row"]');
  expect(within(termsRow).getByText('Giá trị đặt sân').parentElement.textContent).toMatch(/120[.\s]000/);
  expect(within(termsRow).queryByText('Tiền cọc')).toBeNull();
  expect(within(legacyRow).getByText('Tiền cọc').parentElement.textContent).toMatch(/36[.\s]000/);
});

it('rapid Owner navigation keeps booking B proof authoritative when A resolves last',async()=>{
  let resolveA;const bookingB={...booking,id:'113',payment_proof:{...proof,id:'14'},facility:{id:'31',name:'Facility B'}};
  vi.stubGlobal('fetch',vi.fn(async(url,options)=>{const p=new URL(url).pathname;
    if(p.endsWith('/auth/session'))return ok({user,csrf_token:'a'.repeat(64)});
    if(p==='/api/v1/owner/bookings/112')return ok(booking);
    if(p==='/api/v1/owner/bookings/113')return ok(bookingB);
    if(p==='/api/v1/owner/payments/13')return new Promise(resolve=>{resolveA=resolve;});
    if(p==='/api/v1/owner/payments/14')return ok({...proof,id:'14',proof_image_url:'https://private.invalid/proof-b',proof_image_expires_at:proofExpiry,booking:{id:bookingB.id,status:bookingB.status,start_at:bookingB.start_at,end_at:bookingB.end_at,total_amount:bookingB.total_amount,deposit_amount:bookingB.deposit_amount,remaining_amount:bookingB.remaining_amount},customer:bookingB.customer,facility:bookingB.facility,court:bookingB.court});
    throw new Error('Unexpected '+p+' '+options.method);
  }));
  mount('/owner/bookings/112');await screen.findByText('Booking #112');fireEvent.click(screen.getByTestId('navigate-booking-b'));
  expect((await screen.findByAltText('Minh chứng thanh toán')).getAttribute('src')).toContain('proof-b');
  resolveA(ok({...proof,proof_image_url:'https://private.invalid/proof-a',proof_image_expires_at:proofExpiry,booking:{id:booking.id,status:booking.status,start_at:booking.start_at,end_at:booking.end_at,total_amount:booking.total_amount,deposit_amount:booking.deposit_amount,remaining_amount:booking.remaining_amount},customer:booking.customer,facility:booking.facility,court:booking.court}));
  await waitFor(()=>expect(screen.getByAltText('Minh chứng thanh toán').getAttribute('src')).toContain('proof-b'));
});

it('malformed Owner booking list shows error instead of empty state',async()=>{transport({list:()=>ok({},{page:1,page_size:20,total:0})});mount('/owner/bookings');expect(await screen.findByRole('alert')).toBeTruthy();expect(screen.queryByText('Chưa có đơn đặt sân')).toBeNull();});

it('Owner list renders management hierarchy, real data, filter, pagination and detail navigation',async()=>{const calls=transport();mount('/owner/bookings');expect(await screen.findByText('#112')).toBeTruthy();expect(screen.getByText('Vận hành đặt sân')).toBeTruthy();expect(screen.getByRole('heading',{level:1,name:'Quản lý đặt sân'})).toBeTruthy();expect(screen.getByText('Customer Fixture')).toBeTruthy();expect(screen.getByText('Facility Fixture')).toBeTruthy();expect(screen.getByText('36.000 ₫')).toBeTruthy();expect(screen.queryByText(/BK2026/)).toBeNull();fireEvent.change(screen.getByLabelText('Trạng thái'),{target:{value:'PENDING_CONFIRMATION'}});await waitFor(()=>expect(calls.some(c=>c.u.searchParams.get('status')==='PENDING_CONFIRMATION')).toBe(true));fireEvent.click(screen.getByRole('link',{name:'Xem chi tiết booking 112'}));expect(screen.getByTestId('location').textContent).toBe('/owner/bookings/112');});
it('Owner list flags a past PENDING_CONFIRMATION without expiring or mutating it',async()=>{const past={...booking,start_at:'2026-10-05T02:00:00.000Z',end_at:'2026-10-05T03:00:00.000Z'};const calls=transport({list:()=>ok([past],{page:1,page_size:20,total:1})});mount('/owner/bookings');expect(await screen.findByText('Lịch chơi đã qua · cần kiểm tra thủ công')).toBeTruthy();expect(screen.getByText('Cần xử lý')).toBeTruthy();expect(screen.getAllByText('Chờ chủ sân xác nhận').length).toBeGreaterThan(0);expect(calls.every(call=>call.options.method==='GET')).toBe(true);});
it.each([
  ['PENDING_CONFIRMATION',null,null,'Tiền cọc dự kiến'],
  ['CONFIRMED',now,'10','Tiền cọc đã xác nhận'],
])('Direct Owner financial label reflects deposit evidence for %s',async(status,confirmedAt,confirmedBy,label)=>{
  transport({detail:()=>ok(directBooking({status,confirmed_at:confirmedAt,confirmed_by_user_id:confirmedBy}))});
  mount('/owner/bookings/112');expect(await screen.findByText(label)).toBeTruthy();
  expect(screen.queryByText(label==='Tiền cọc dự kiến'?'Tiền cọc đã ghi nhận':'Tiền cọc dự kiến')).toBeNull();
});
it('Direct pending actions use explicit primary and warning styles without mutating on render',async()=>{
  const calls=transport({detail:()=>ok(directBooking({status:'PENDING_CONFIRMATION',confirmed_at:null,confirmed_by_user_id:null}))});
  mount('/owner/bookings/112');
  const confirm=await screen.findByRole('button',{name:'Xác nhận đã nhận tiền cọc'}),cancel=screen.getByRole('button',{name:'Hủy booking chưa thanh toán'});
  expect(confirm.classList.contains('primary')).toBe(true);expect(cancel.classList.contains('warning')).toBe(true);
  expect(calls.every(call=>call.options.method==='GET')).toBe(true);
});
it('Direct Owner confirmation accepts the backend response contract and refreshes to CONFIRMED',async()=>{
  let confirmed=false;const calls=transport({detail:()=>ok(directBooking({status:confirmed?'CONFIRMED':'PENDING_CONFIRMATION',confirmed_at:confirmed?now:null,confirmed_by_user_id:confirmed?'10':null,reconciliation_history:confirmed?[{id:'502',action:'OWNER_DIRECT_DEPOSIT_CONFIRMED',previous_status:'PENDING_CONFIRMATION',next_status:'CONFIRMED',reason:null,created_at:now,actor:{id:'10',full_name:'Owner Fixture'}}]:directBooking({}).reconciliation_history})),directConfirm:()=>{confirmed=true;return ok({booking:{id:'112',status:'CONFIRMED',confirmed_at:now,confirmed_by_user_id:'10',cancelled_at:null,cancelled_by:null,cancellation_reason:null},refund:null});}});
  mount('/owner/bookings/112');fireEvent.click(await screen.findByRole('button',{name:'Xác nhận đã nhận tiền cọc'}));fireEvent.click(screen.getByRole('button',{name:'Xác nhận đã nhận tiền'}));
  expect(await screen.findByText('Đã xác nhận nhận tiền cọc')).toBeTruthy();expect(calls.filter(call=>call.u.pathname.endsWith('/confirm'))).toHaveLength(1);
});
it('Direct Owner lost response reconciles with one GET and never repeats the mutation',async()=>{
  let confirmed=false,reads=0;const calls=transport({detail:()=>{reads++;return ok(directBooking({status:confirmed?'CONFIRMED':'PENDING_CONFIRMATION',confirmed_at:confirmed?now:null,confirmed_by_user_id:confirmed?'10':null,reconciliation_history:confirmed?[{id:'502',action:'OWNER_DIRECT_DEPOSIT_CONFIRMED',previous_status:'PENDING_CONFIRMATION',next_status:'CONFIRMED',reason:null,created_at:now,actor:{id:'10',full_name:'Owner Fixture'}}]:directBooking({}).reconciliation_history}));},directConfirm:()=>{confirmed=true;return Promise.reject(new TypeError('response lost'));}});
  mount('/owner/bookings/112');fireEvent.click(await screen.findByRole('button',{name:'Xác nhận đã nhận tiền cọc'}));fireEvent.click(screen.getByRole('button',{name:'Xác nhận đã nhận tiền'}));
  expect(await screen.findByText('Đã xác nhận nhận tiền cọc')).toBeTruthy();expect(reads).toBeGreaterThan(1);expect(calls.filter(call=>call.u.pathname.endsWith('/confirm'))).toHaveLength(1);
});
it('Direct Owner unresolved timeout stays locked when GET still shows pending',async()=>{
  const calls=transport({detail:()=>ok(directBooking({status:'PENDING_CONFIRMATION',confirmed_at:null,confirmed_by_user_id:null})),directConfirm:()=>Promise.reject(new TypeError('timeout'))});
  mount('/owner/bookings/112');fireEvent.click(await screen.findByRole('button',{name:'Xác nhận đã nhận tiền cọc'}));fireEvent.click(screen.getByRole('button',{name:'Xác nhận đã nhận tiền'}));
  expect(await screen.findByText(/Kết quả chưa xác định/)).toBeTruthy();expect(screen.getByRole('button',{name:'Xác nhận đã nhận tiền cọc'}).disabled).toBe(true);expect(calls.filter(call=>call.u.pathname.endsWith('/confirm'))).toHaveLength(1);
});
it('Owner list separates loading, empty and error',async()=>{let resolve;transport({list:()=>new Promise(r=>resolve=r)});mount('/owner/bookings');expect(await screen.findByText(/Đang tải danh sách/)).toBeTruthy();await waitFor(()=>expect(typeof resolve).toBe('function'));resolve(ok([],{page:1,page_size:20,total:0}));expect(await screen.findByText('Chưa có đơn đặt sân')).toBeTruthy();});
it('Owner list API error is not empty',async()=>{transport({list:()=>fail(503,'SERVICE_UNAVAILABLE')});mount('/owner/bookings');expect(await screen.findByRole('alert')).toBeTruthy();expect(screen.queryByText('Chưa có đơn đặt sân')).toBeNull();});
it('Detail loads private proof without storage identifier and image errors can reload',async()=>{const calls=transport();mount('/owner/bookings/112');const image=await screen.findByAltText('Minh chứng thanh toán');expect(image).toBeTruthy();expect(calls.some(c=>c.u.pathname==='/api/v1/owner/payments/13')).toBe(true);expect(document.body.textContent).not.toContain('image_path');fireEvent.error(image);await waitFor(()=>expect(calls.filter(c=>c.u.pathname==='/api/v1/owner/payments/13').length).toBe(2));fireEvent.error(screen.getByAltText('Minh chứng thanh toán'));expect(await screen.findByText('Không thể xem minh chứng thanh toán.')).toBeTruthy();fireEvent.click(screen.getByText('Tải lại minh chứng'));await waitFor(()=>expect(calls.filter(c=>c.u.pathname==='/api/v1/owner/payments/13').length).toBe(3));});
it.each([
  ['PENDING_PAYMENT',null,'Chờ khách thanh toán'],
  ['PENDING_CONFIRMATION','SUBMITTED','Cần kiểm tra minh chứng'],
  ['CONFIRMED','APPROVED','Đã xác nhận tiền cọc'],
  ['COMPLETED','APPROVED','Booking đã hoàn thành'],
  ['REJECTED','REJECTED','Minh chứng đã bị từ chối'],
  ['EXPIRED',null,'Booking đã hết hạn'],
  ['CANCELLED','APPROVED','Booking đã bị hủy'],
])('renders operational hierarchy for %s without invalid actions',async(status,proofStatus,guidance)=>{transport({detail:()=>ok({...booking,status,payment_proof:proofStatus?{...proof,status:proofStatus,reviewed_at:proofStatus==='SUBMITTED'?null:now,rejection_reason:proofStatus==='REJECTED'?'Không khớp':null}:null,confirmed_at:status==='CONFIRMED'||status==='COMPLETED'?now:null,completed_at:status==='COMPLETED'?now:null,rejected_at:status==='REJECTED'?now:null,rejection_reason:status==='REJECTED'?'Không khớp':null,cancelled_at:status==='CANCELLED'?now:null,cancelled_by:status==='CANCELLED'?'CUSTOMER':null,cancellation_reason:status==='CANCELLED'?'Đổi kế hoạch':null,refund:null})});mount('/owner/bookings/112');expect(await screen.findByRole('heading',{name:'Chi tiết đặt sân'})).toBeTruthy();expect(screen.getByText(guidance)).toBeTruthy();expect(screen.getByRole('heading',{name:'Thông tin khách đặt sân'})).toBeTruthy();expect(screen.getByRole('heading',{name:'Thông tin đặt sân'})).toBeTruthy();expect(screen.getByRole('heading',{name:'Tổng quan thanh toán'})).toBeTruthy();if(status==='COMPLETED')expect(screen.getByText('Hoàn tất lúc')).toBeTruthy();if(status!=='PENDING_CONFIRMATION'){expect(screen.queryByText('Xác nhận đã nhận tiền')).toBeNull();expect(screen.queryByText('Từ chối minh chứng')).toBeNull();}if(status!=='CONFIRMED')expect(screen.queryByRole('button',{name:'Hủy đặt sân'})).toBeNull();});
it('Owner detail and private proof responses fail closed on extra fields or mismatched resources',async()=>{
  transport({detail:()=>ok({...booking,image_path:'private-id'})});mount('/owner/bookings/112');expect(await screen.findByRole('alert')).toBeTruthy();expect(document.body.textContent).not.toContain('private-id');
});
it('Owner private proof rejects a mismatched booking and storage identifier',async()=>{
  transport({proof:()=>ok({...proof,proof_image_url:'https://private.invalid/proof',proof_image_expires_at:proofExpiry,image_path:'private-id',booking:{id:'999',status:booking.status,start_at:booking.start_at,end_at:booking.end_at,total_amount:booking.total_amount,deposit_amount:booking.deposit_amount,remaining_amount:booking.remaining_amount},customer:booking.customer,facility:booking.facility,court:booking.court})});mount('/owner/bookings/112');
  expect(await screen.findByText('Không thể xem minh chứng thanh toán.')).toBeTruthy();expect(screen.queryByAltText('Minh chứng thanh toán')).toBeNull();expect(document.body.textContent).not.toContain('private-id');
});
it('Owner detail preserves its verified snapshot when an authoritative refresh fails',async()=>{let reads=0;transport({detail:()=>{reads++;return reads===1?ok(booking):Promise.reject(new TypeError('offline'));},confirm:()=>fail(503,'SERVICE_UNAVAILABLE')});mount('/owner/bookings/112');fireEvent.click(await screen.findByText('Xác nhận đã nhận tiền'));fireEvent.click(screen.getByRole('button',{name:'Xác nhận'}));expect(await screen.findByText(/Chi tiết gần nhất vẫn được giữ lại/)).toBeTruthy();expect(screen.getByText('Booking #112')).toBeTruthy();expect(screen.getByText('Customer Fixture')).toBeTruthy();});
it('Confirm requires second click, blocks duplicate and cannot dismiss while mutation is pending',async()=>{let finish,reads=0;const calls=transport({detail:()=>ok({...booking,status:reads++?'CONFIRMED':'PENDING_CONFIRMATION',payment_proof:{...proof,status:reads>1?'APPROVED':'SUBMITTED',reviewed_at:reads>1?now:null}}),confirm:()=>new Promise(r=>finish=r)});mount('/owner/bookings/112');fireEvent.click(await screen.findByText('Xác nhận đã nhận tiền'));expect(screen.getByRole('dialog')).toBeTruthy();expect(calls.filter(c=>c.u.pathname.endsWith('/confirm'))).toHaveLength(0);fireEvent.click(screen.getByRole('button',{name:'Xác nhận'}));fireEvent.click(screen.getByRole('button',{name:'Đang xử lý…'}));expect(calls.filter(c=>c.u.pathname.endsWith('/confirm'))).toHaveLength(1);fireEvent.keyDown(screen.getByRole('dialog'),{key:'Escape'});expect(screen.getByRole('dialog')).toBeTruthy();finish(ok({proof:{status:'APPROVED'},booking:{status:'CONFIRMED'}}));expect((await screen.findAllByText('Đã xác nhận')).length).toBeGreaterThan(0);expect(screen.queryByText('APPROVED')).toBeNull();expect(screen.queryByText('Xác nhận đã nhận tiền')).toBeNull();});
it('shared modal traps focus, closes with Escape and returns focus to trigger',async()=>{transport();mount('/owner/bookings/112');const trigger=await screen.findByText('Xác nhận đã nhận tiền');await waitFor(()=>expect(trigger.disabled).toBe(false));trigger.focus();fireEvent.click(trigger);const dialog=screen.getByRole('dialog',{name:'Xác nhận đã nhận tiền?'});expect(dialog.getAttribute('aria-modal')).toBe('true');expect(dialog.getAttribute('aria-describedby')).toBeTruthy();const confirm=screen.getByRole('button',{name:'Xác nhận'}),cancel=screen.getByRole('button',{name:'Hủy'});expect(document.activeElement).toBe(cancel);fireEvent.keyDown(dialog,{key:'Tab',shiftKey:true});expect(document.activeElement).toBe(confirm);fireEvent.keyDown(dialog,{key:'Tab'});expect(document.activeElement).toBe(cancel);fireEvent.keyDown(dialog,{key:'Escape'});expect(screen.queryByRole('dialog')).toBeNull();expect(document.activeElement).toBe(trigger);});
it('Owner booking rows expose grouped mobile field labels without duplicating data',async()=>{transport();mount('/owner/bookings');const row=(await screen.findByText('#112')).closest('[role="row"]');expect(row.querySelector('[data-label="Booking / Khách hàng"]')).toBeTruthy();expect(row.querySelector('[data-label="Cơ sở / Sân"]')).toBeTruthy();expect(row.querySelector('[data-label="Lịch chơi"]')).toBeTruthy();expect(row.querySelector('[data-label="Số tiền"]')).toBeTruthy();expect(row.querySelector('[data-label="Trạng thái"]')).toBeTruthy();});
it('Owner booking list omits unavailable customer phone instead of rendering a fake fallback',async()=>{transport({list:()=>ok([{...booking,customer:{...booking.customer,phone:null}}],{page:1,page_size:20,total:1})});mount('/owner/bookings');expect(await screen.findByText('Customer Fixture')).toBeTruthy();expect(screen.queryByText(/Chưa có SĐT|Chưa cập nhật/)).toBeNull();});
it('Owner booking list distinguishes a filtered empty result',async()=>{transport({list:()=>ok([],{page:1,page_size:20,total:0})});mount('/owner/bookings?status=CONFIRMED');expect(await screen.findByText('Không có đơn ở trạng thái này')).toBeTruthy();expect(screen.getByText('Hãy chọn trạng thái khác để xem các đơn còn lại.')).toBeTruthy();});
it('Owner booking list preserves the verified snapshot during a failed background filter refresh',async()=>{let reads=0,rejectRefresh;transport({list:()=>{reads+=1;if(reads===1)return ok([booking],{page:1,page_size:20,total:1});return new Promise((resolve,reject)=>{rejectRefresh=reject;});}});mount('/owner/bookings');expect(await screen.findByText('Customer Fixture')).toBeTruthy();fireEvent.change(screen.getByLabelText('Trạng thái'),{target:{value:'CONFIRMED'}});expect(await screen.findByText('Đang cập nhật…')).toBeTruthy();expect(screen.getByText('Customer Fixture')).toBeTruthy();await act(async()=>rejectRefresh(new TypeError('network unavailable')));expect(await screen.findByText(/Danh sách gần nhất vẫn được giữ lại/)).toBeTruthy();expect(screen.getByText('Customer Fixture')).toBeTruthy();});

it.each(['/owner/bookings','/owner/bookings/112'])('Owner workspace shell keeps Booking navigation active on %s',async route=>{transport();mount(route);await screen.findByText(route.endsWith('/112')?'Booking #112':'#112');const nav=screen.getByRole('navigation',{name:'Quản lý chủ sân'});expect(nav.querySelectorAll('a')).toHaveLength(4);expect(nav.querySelector('a[href="/owner"]').getAttribute('aria-current')).toBeNull();expect(nav.querySelector('a[href="/owner/bookings"]')?.getAttribute('aria-current')).toBe('page');expect(screen.getByRole('link',{name:/Cơ sở của tôi/}).getAttribute('aria-current')).toBeNull();expect(nav.querySelector('a[href="/owner/analytics"]').getAttribute('aria-current')).toBeNull();expect(screen.getByRole('button',{name:'Owner Fixture'})).toBeTruthy();});

it.each([['APPROVED','CONFIRMED','Đã xác nhận'],['REJECTED','REJECTED','Đã từ chối']])('terminal proof %s is localized and has no review action',async(proofStatus,bookingStatus,label)=>{transport({detail:()=>ok({...booking,status:bookingStatus,payment_proof:{...proof,status:proofStatus,reviewed_at:now,rejection_reason:proofStatus==='REJECTED'?'Không khớp':null},rejection_reason:proofStatus==='REJECTED'?'Không khớp':null})});mount('/owner/bookings/112');expect((await screen.findAllByText(label)).length).toBeGreaterThan(0);expect(screen.queryByText(proofStatus)).toBeNull();expect(screen.queryByText('Xác nhận đã nhận tiền')).toBeNull();expect(screen.queryByText('Từ chối minh chứng')).toBeNull();});
it('Reject modal validates reason and sends trimmed body once',async()=>{const calls=transport();mount('/owner/bookings/112');fireEvent.click(await screen.findByText('Từ chối minh chứng'));fireEvent.click(screen.getByRole('button',{name:'Từ chối'}));expect(await screen.findByText('Vui lòng nhập lý do từ chối.')).toBeTruthy();fireEvent.change(screen.getByLabelText('Lý do'),{target:{value:'  Không khớp  '}});fireEvent.click(screen.getByRole('button',{name:'Từ chối'}));await waitFor(()=>expect(calls.filter(c=>c.u.pathname.endsWith('/reject'))).toHaveLength(1));expect(JSON.parse(calls.find(c=>c.u.pathname.endsWith('/reject')).options.body)).toEqual({reason:'Không khớp'});});
it('409 and unknown mutation results trigger detail recovery without retry',async()=>{let detailReads=0;const calls=transport({detail:()=>{detailReads++;return ok(booking);},confirm:()=>fail(409,'INVALID_PROOF_STATE')});mount('/owner/bookings/112');fireEvent.click(await screen.findByText('Xác nhận đã nhận tiền'));fireEvent.click(screen.getByRole('button',{name:'Xác nhận'}));await screen.findByText(/Trạng thái đã thay đổi/);expect(detailReads).toBeGreaterThan(1);expect(calls.filter(c=>c.u.pathname.endsWith('/confirm'))).toHaveLength(1);});
it('unknown network result reads backend before allowing another action',async()=>{let detailReads=0;const calls=transport({detail:()=>{detailReads++;return ok(booking);},confirm:()=>Promise.reject(new TypeError('lost'))});mount('/owner/bookings/112');fireEvent.click(await screen.findByText('Xác nhận đã nhận tiền'));fireEvent.click(screen.getByRole('button',{name:'Xác nhận'}));await screen.findByText(/Kết quả chưa xác định/);expect(detailReads).toBeGreaterThan(1);expect(calls.filter(c=>c.u.pathname.endsWith('/confirm'))).toHaveLength(1);});
it('non Owner is guarded before Owner API',async()=>{const calls=transport({user:{...user,capabilities:['CUSTOMER']}});mount('/owner/bookings');expect(await screen.findByText('Không có quyền truy cập')).toBeTruthy();expect(calls.some(c=>c.u.pathname==='/api/v1/owner/bookings')).toBe(false);});
it('Detail 404 and terminal states do not expose review actions',async()=>{transport({detail:()=>fail(404,'RESOURCE_NOT_FOUND')});mount('/owner/bookings/112');expect(await screen.findByRole('alert')).toBeTruthy();});

it('confirmed approved booking exposes accessible cancellation with read-only refund amount and exact body',async()=>{let cancelled=false;const confirmed={...booking,status:'CONFIRMED',payment_proof:{...proof,status:'APPROVED',reviewed_at:now}};const refund={id:'71',booking_id:'112',amount:'36000',status:'PENDING',reason:'Bảo trì sân',requested_at:now,proof_submitted_at:null,confirmed_at:null,refunded_at:null};const calls=transport({detail:()=>ok(cancelled?{...confirmed,status:'CANCELLED',cancelled_by:'OWNER',cancellation_reason:'Bảo trì sân',cancelled_at:now,refund}:confirmed),cancel:()=>{cancelled=true;return ok({booking:{id:'112',status:'CANCELLED',cancelled_by:'OWNER',cancellation_reason:'Bảo trì sân',cancelled_at:now},refund:{id:'71',booking_id:'112',amount:'36000',status:'PENDING',requested_at:now}})}});mount('/owner/bookings/112');
  const trigger=await screen.findByRole('button',{name:'Hủy đặt sân'});await waitFor(()=>expect(trigger.disabled).toBe(false));trigger.focus();fireEvent.click(trigger);const dialog=screen.getByRole('dialog',{name:'Hủy đặt sân'});expect(dialog.getAttribute('aria-modal')).toBe('true');expect(screen.getAllByText('36.000 ₫').length).toBeGreaterThan(1);expect(screen.queryByRole('textbox',{name:/Số tiền/})).toBeNull();expect(document.body.textContent).not.toContain('cutoff');
  fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));expect(await screen.findByText('Vui lòng nhập lý do hủy đặt sân.')).toBeTruthy();const input=screen.getByLabelText('Lý do hủy *');fireEvent.change(input,{target:{value:'  Bảo trì sân  '}});expect(screen.getByText('15/500')).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));await screen.findByText('Chờ hoàn tiền');const sent=calls.find(call=>call.u.pathname.endsWith('/cancel'));expect(JSON.parse(sent.options.body)).toEqual({reason:'Bảo trì sân'});expect(calls.filter(call=>call.u.pathname.endsWith('/cancel'))).toHaveLength(1);
});

it('Owner cancellation action is hidden outside CONFIRMED plus APPROVED',async()=>{transport({detail:()=>ok({...booking,status:'PENDING_CONFIRMATION',payment_proof:{...proof,status:'SUBMITTED'}})});mount('/owner/bookings/112');await screen.findByText('Booking #112');expect(screen.queryByRole('button',{name:'Hủy đặt sân'})).toBeNull();});

it('Owner V3 cancellation requires authoritative OWNER_PAYMENT_CONFIRMED history',async()=>{
  const confirmed=v3Booking({status:'CONFIRMED',confirmed_at:now,confirmed_by_user_id:'10'});
  transport({detail:()=>ok(confirmed)});mount('/owner/bookings/112');await screen.findByText('Booking #112');expect(screen.queryByRole('button',{name:'Hủy đặt sân'})).toBeNull();
});

it('Owner V3 cancellation with reconciliation evidence creates only the server PENDING Refund',async()=>{
  let cancelled=false;const event={id:'501',action:'OWNER_PAYMENT_CONFIRMED',previous_status:'PENDING_CONFIRMATION',next_status:'CONFIRMED',reason:null,created_at:now};
  const confirmed=v3Booking({status:'CONFIRMED',confirmed_at:now,confirmed_by_user_id:'10',reconciliation_history:[event]});
  const refund={id:'71',booking_id:'112',amount:'36000',status:'PENDING',reason:'Bảo trì sân',requested_at:now,proof_submitted_at:null,confirmed_at:null,refunded_at:null};
  const calls=transport({detail:()=>ok(cancelled?{...confirmed,status:'CANCELLED',cancelled_by:'OWNER',cancellation_reason:'Bảo trì sân',cancelled_at:now,refund}:confirmed),cancel:()=>{cancelled=true;return ok({booking:{id:'112',status:'CANCELLED',cancelled_by:'OWNER',cancellation_reason:'Bảo trì sân',cancelled_at:now},refund:{id:'71',booking_id:'112',amount:'36000',status:'PENDING',requested_at:now}});}});
  mount('/owner/bookings/112');fireEvent.click(await screen.findByRole('button',{name:'Hủy đặt sân'}));fireEvent.change(screen.getByLabelText('Lý do hủy *'),{target:{value:'Bảo trì sân'}});fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));
  expect(await screen.findByText('Chờ hoàn tiền')).toBeTruthy();expect(screen.queryByText('Đã hoàn tiền')).toBeNull();expect(calls.filter(call=>call.u.pathname.endsWith('/cancel'))).toHaveLength(1);
});

it('Owner cancellation rejects over 500, accepts exactly 500 Unicode code points and blocks duplicate submit',async()=>{let finish;const confirmed={...booking,status:'CONFIRMED',payment_proof:{...proof,status:'APPROVED',reviewed_at:now}};const calls=transport({detail:()=>ok(confirmed),cancel:()=>new Promise(resolve=>{finish=resolve})});mount('/owner/bookings/112');fireEvent.click(await screen.findByRole('button',{name:'Hủy đặt sân'}));const input=screen.getByLabelText('Lý do hủy *');fireEvent.change(input,{target:{value:'😀'.repeat(501)}});fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));expect(await screen.findByText('Lý do không được vượt quá 500 ký tự.')).toBeTruthy();expect(calls.filter(call=>call.u.pathname.endsWith('/cancel'))).toHaveLength(0);fireEvent.change(input,{target:{value:'😀'.repeat(500)}});expect(screen.getByText('500/500')).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));fireEvent.click(screen.getByRole('button',{name:'Đang xử lý…'}));expect(calls.filter(call=>call.u.pathname.endsWith('/cancel'))).toHaveLength(1);fireEvent.keyDown(screen.getByRole('dialog'),{key:'Escape'});expect(screen.getByRole('dialog')).toBeTruthy();finish(ok({booking:{id:'112',status:'CANCELLED',cancelled_by:'OWNER',cancellation_reason:'😀'.repeat(500),cancelled_at:now},refund:{id:'71',booking_id:'112',amount:'36000',status:'PENDING',requested_at:now}}));});

it.each([[409,'INVALID_BOOKING_STATE'],[503,'SERVICE_UNAVAILABLE']])('Owner cancellation %s refetches authoritative state without retry',async(status,code)=>{let reads=0;const confirmed={...booking,status:'CONFIRMED',payment_proof:{...proof,status:'APPROVED',reviewed_at:now}};const calls=transport({detail:()=>{reads++;return ok(confirmed)},cancel:()=>fail(status,code)});mount('/owner/bookings/112');fireEvent.click(await screen.findByRole('button',{name:'Hủy đặt sân'}));fireEvent.change(screen.getByLabelText('Lý do hủy *'),{target:{value:'Bảo trì'}});fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));await screen.findByRole('alert');expect(reads).toBeGreaterThan(1);expect(calls.filter(call=>call.u.pathname.endsWith('/cancel'))).toHaveLength(1);});

it('malformed Owner cancellation 2xx fails closed and refetches',async()=>{let reads=0;const confirmed={...booking,status:'CONFIRMED',payment_proof:{...proof,status:'APPROVED',reviewed_at:now}};const calls=transport({detail:()=>{reads++;return ok(confirmed)},cancel:()=>ok({booking:{id:'112',status:'CANCELLED'},refund:null})});mount('/owner/bookings/112');fireEvent.click(await screen.findByRole('button',{name:'Hủy đặt sân'}));fireEvent.change(screen.getByLabelText('Lý do hủy *'),{target:{value:'Bảo trì'}});fireEvent.click(screen.getByRole('button',{name:'Xác nhận hủy'}));await screen.findByRole('alert');expect(reads).toBeGreaterThan(1);expect(calls.filter(call=>call.u.pathname.endsWith('/cancel'))).toHaveLength(1);});

it('V2 pending row exposes deposit, transfer reference, countdown and single-submit quick confirm',async()=>{
  let finish,reads=0;
  const v2={...booking,booking_flow_version:2,transfer_reference:'CLDN 112',confirmation_expires_at:'2026-10-06T01:30:00.000Z',payment_proof:null};
  const calls=transport({list:()=>{reads++;return ok([reads>1?{...v2,status:'CONFIRMED'}:v2],{page:1,page_size:20,total:1})},confirm:()=>new Promise(resolve=>{finish=resolve})});
  mount('/owner/bookings');
  expect(await screen.findByText('CLDN 112',{exact:false})).toBeTruthy();
  expect(screen.getByText('36.000 ₫')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Xác nhận'}));
  expect(screen.getByRole('dialog',{name:'Xác nhận đặt sân'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Xác nhận đặt sân'}));
  fireEvent.click(screen.getByRole('button',{name:'Đang xử lý…'}));
  expect(calls.filter(call=>call.u.pathname.endsWith('/owner/bookings/112/confirm'))).toHaveLength(1);
  finish(ok({booking:{id:'112',status:'CONFIRMED',confirmed_at:now,confirmed_by_user_id:'10',rejected_at:null,rejection_reason:null}}));
  await waitFor(()=>expect(reads).toBeGreaterThan(1));
});

it('V2 detail actions reject with trimmed reason and do not load PaymentProof',async()=>{
  const v2={...booking,booking_flow_version:2,transfer_reference:'CLDN 112',confirmation_expires_at:'2026-10-06T01:30:00.000Z',payment_proof:null};
  const calls=transport({detail:()=>ok(v2),reject:()=>ok({booking:{id:'112',status:'REJECTED',confirmed_at:null,confirmed_by_user_id:null,rejected_at:now,rejection_reason:'Không thấy giao dịch'}})});
  mount('/owner/bookings/112');
  expect(await screen.findByText('CLDN 112')).toBeTruthy();
  expect(calls.some(call=>call.u.pathname.includes('/owner/payments/'))).toBe(false);
  fireEvent.click(screen.getByRole('button',{name:'Từ chối đặt sân'}));
  fireEvent.click(screen.getByRole('button',{name:'Từ chối'}));
  expect(await screen.findByText('Vui lòng nhập lý do từ chối.')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Lý do'),{target:{value:'  Không thấy giao dịch  '}});
  fireEvent.click(screen.getByRole('button',{name:'Từ chối'}));
  await waitFor(()=>expect(calls.filter(call=>call.u.pathname.endsWith('/owner/bookings/112/reject'))).toHaveLength(1));
  expect(JSON.parse(calls.find(call=>call.u.pathname.endsWith('/owner/bookings/112/reject')).options.body)).toEqual({reason:'Không thấy giao dịch'});
});

it('ended CONFIRMED booking completes once through confirmation and authoritative refetch',async()=>{
  let completed=false,reads=0;
  const ended={...booking,status:'CONFIRMED',start_at:'2026-10-05T23:00:00.000Z',end_at:'2026-10-06T00:00:00.000Z',confirmed_at:now,payment_proof:{...proof,status:'APPROVED',reviewed_at:now}};
  const calls=transport({detail:()=>{reads+=1;return ok(completed?{...ended,status:'COMPLETED',completed_at:now}:ended)},complete:options=>{completed=true;expect(JSON.parse(options.body)).toEqual({});return ok({booking:{id:'112',status:'COMPLETED',completed_at:now}})}});
  mount('/owner/bookings/112');const trigger=await screen.findByRole('button',{name:'Đánh dấu hoàn tất'});expect(trigger.classList.contains('primary')).toBe(true);fireEvent.click(trigger);
  expect(screen.getByRole('dialog',{name:'Hoàn tất đặt sân'})).toBeTruthy();expect(calls.filter(call=>call.u.pathname.endsWith('/complete'))).toHaveLength(0);
  fireEvent.click(screen.getByRole('button',{name:'Xác nhận hoàn tất'}));await screen.findByText('Hoàn tất lúc');
  expect(reads).toBeGreaterThan(1);expect(calls.filter(call=>call.u.pathname.endsWith('/complete'))).toHaveLength(1);expect(screen.queryByRole('button',{name:'Đánh dấu hoàn tất'})).toBeNull();
});

it('completion is hidden before end and 409 refetches without retry',async()=>{
  const calls=transport({detail:()=>ok({...booking,status:'CONFIRMED',confirmed_at:now,payment_proof:{...proof,status:'APPROVED',reviewed_at:now}})});
  mount('/owner/bookings/112');await screen.findByText('Booking #112');expect(screen.queryByRole('button',{name:'Đánh dấu hoàn tất'})).toBeNull();expect(calls.some(call=>call.u.pathname.endsWith('/complete'))).toBe(false);
});

it.each([[409,'INVALID_BOOKING_STATE'],[503,'SERVICE_UNAVAILABLE']])('completion %s recovers from authoritative detail without duplicate mutation',async(status,code)=>{
  let reads=0;const ended={...booking,status:'CONFIRMED',start_at:'2026-10-05T23:00:00.000Z',end_at:'2026-10-06T00:00:00.000Z',confirmed_at:now,payment_proof:{...proof,status:'APPROVED',reviewed_at:now}};
  const calls=transport({detail:()=>{reads+=1;return ok(ended)},complete:()=>fail(status,code)});mount('/owner/bookings/112');fireEvent.click(await screen.findByRole('button',{name:'Đánh dấu hoàn tất'}));fireEvent.click(screen.getByRole('button',{name:'Xác nhận hoàn tất'}));await screen.findByRole('alert');expect(reads).toBeGreaterThan(1);expect(calls.filter(call=>call.u.pathname.endsWith('/complete'))).toHaveLength(1);
});

it('V3 payment-not-received accepts PAYMENT_ISSUE and refetches authoritative detail',async()=>{
  let reported=false,reads=0;
  const issue={status:'PAYMENT_ISSUE',payment_issue_reported_at:now,payment_issue_reason:'Chưa nhận được tiền'};
  const calls=transport({
    detail:()=>{reads++;return ok(v3Booking(reported?issue:{}));},
    v3Action:(path,options)=>{expect(path).toBe('/api/v1/owner/bookings/112/payment-not-received');expect(JSON.parse(options.body)).toEqual({reason:'Chưa nhận được tiền'});reported=true;return ok({booking:{id:'112',status:'PAYMENT_ISSUE',confirmed_at:null,confirmed_by_user_id:null,rejected_at:null,rejection_reason:null}});},
  });
  mount('/owner/bookings/112');fireEvent.click(await screen.findByRole('button',{name:'Chưa nhận được tiền'}));
  fireEvent.change(screen.getByLabelText('Ghi chú *'),{target:{value:'  Chưa nhận được tiền  '}});fireEvent.click(screen.getByRole('button',{name:'Ghi nhận'}));
  expect(await screen.findByRole('heading',{name:'Giao dịch đang có vấn đề'})).toBeTruthy();
  expect(reads).toBeGreaterThan(1);expect(calls.filter(call=>call.u.pathname.endsWith('/payment-not-received'))).toHaveLength(1);
});

it.each([[409,'INVALID_BOOKING_STATE'],[503,'SERVICE_UNAVAILABLE']])('V3 Owner action %s refetches without automatic duplicate mutation',async(status,code)=>{
  let reads=0;const calls=transport({detail:()=>{reads++;return ok(v3Booking({}));},v3Action:()=>fail(status,code)});
  mount('/owner/bookings/112');fireEvent.click(await screen.findByRole('button',{name:'Xác nhận đã nhận tiền'}));fireEvent.click(screen.getAllByRole('button',{name:'Xác nhận đã nhận tiền'}).at(-1));
  await screen.findByRole('alert');expect(reads).toBeGreaterThan(1);expect(calls.filter(call=>call.u.pathname.endsWith('/payment-confirm'))).toHaveLength(1);
});

it('V3 reconciliation timeline renders multiple events in chronological order with nullable reasons',async()=>{
  const history=[
    {id:'103',action:'CUSTOMER_RECHECK_REQUESTED',previous_status:'PAYMENT_ISSUE',next_status:'PAYMENT_ISSUE',reason:null,created_at:'2026-10-06T01:03:00.000Z'},
    {id:'101',action:'CUSTOMER_TRANSFER_CLAIMED',previous_status:'PENDING_PAYMENT',next_status:'PENDING_CONFIRMATION',reason:null,created_at:'2026-10-06T01:01:00.000Z'},
    {id:'102',action:'OWNER_PAYMENT_NOT_RECEIVED',previous_status:'PENDING_CONFIRMATION',next_status:'PAYMENT_ISSUE',reason:'Chưa thấy giao dịch từ ngân hàng',created_at:'2026-10-06T01:02:00.000Z'},
  ];
  transport({detail:()=>ok(v3Booking({status:'PAYMENT_ISSUE',payment_issue_reported_at:'2026-10-06T01:02:00.000Z',payment_issue_reason:'Chưa thấy giao dịch từ ngân hàng',payment_recheck_requested_at:'2026-10-06T01:03:00.000Z',reconciliation_history:history}))});
  mount('/owner/bookings/112');const timeline=await screen.findByRole('heading',{name:'Lịch sử đối soát thanh toán'});const section=timeline.closest('section');
  const claim=screen.getByText('Khách hàng khai báo đã chuyển khoản'),issue=screen.getByText('Chủ sân báo chưa nhận được tiền'),recheck=screen.getByText('Khách hàng yêu cầu kiểm tra lại');
  expect(claim.compareDocumentPosition(issue)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();expect(issue.compareDocumentPosition(recheck)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(section.textContent).toContain('Lý do: Chưa thấy giao dịch từ ngân hàng');expect(section.textContent).not.toContain('undefined');expect(section.querySelectorAll('li')).toHaveLength(3);
});

it('V3 empty reconciliation history has an explicit empty state and current state remains authoritative',async()=>{
  transport({detail:()=>ok(v3Booking({reconciliation_history:[]}))});mount('/owner/bookings/112');
  expect(await screen.findByText('Chưa có sự kiện đối soát')).toBeTruthy();expect(screen.getByText('Chờ kiểm tra tiền thực nhận')).toBeTruthy();
  expect(screen.getByRole('button',{name:'Xác nhận đã nhận tiền'})).toBeTruthy();expect(screen.getByRole('button',{name:'Chưa nhận được tiền'})).toBeTruthy();
});

it.each([
  ['CONFIRMED','Đã xác nhận nhận tiền cọc',false,false],
  ['REJECTED','Đã đóng xử lý đối soát',false,false],
  ['PAYMENT_ISSUE','Giao dịch cần đối soát lại',true,true],
])('V3 %s renders state-specific reconciliation copy and only allowed actions',async(status,heading,confirmVisible,closeVisible)=>{
  const patch=status==='CONFIRMED'?{confirmed_at:now,confirmed_by_user_id:'10'}:status==='REJECTED'?{rejected_at:now,rejection_reason:'Đã đối soát',payment_issue_closed_at:now,payment_issue_close_reason:'Đã đối soát'}:{payment_issue_reported_at:now,payment_issue_reason:'Chưa nhận tiền'};
  transport({detail:()=>ok(v3Booking({status,...patch}))});mount('/owner/bookings/112');expect(await screen.findByText(heading)).toBeTruthy();
  expect(Boolean(screen.queryByRole('button',{name:'Xác nhận đã nhận tiền'}))).toBe(confirmVisible);
  expect(Boolean(screen.queryByRole('button',{name:'Đóng tranh chấp'}))).toBe(closeVisible);
  expect(screen.queryByRole('button',{name:'Chưa nhận được tiền'})).toBeNull();
});

it('malformed V3 reconciliation event fails closed before rendering booking data',async()=>{
  const malformed={id:'101',action:'CUSTOMER_TRANSFER_CLAIMED',previous_status:'PENDING_PAYMENT',next_status:'PENDING_CONFIRMATION',reason:null,created_at:now,actor:{id:'20'}};
  transport({detail:()=>ok(v3Booking({reconciliation_history:[malformed]}))});mount('/owner/bookings/112');
  expect(await screen.findByRole('alert')).toBeTruthy();expect(screen.queryByRole('heading',{name:'Lịch sử đối soát thanh toán'})).toBeNull();expect(screen.queryByText('Customer Fixture')).toBeNull();
});

it('V3 Owner timeout refetches authoritative detail and never retries mutation',async()=>{
  let reads=0;const calls=transport({detail:()=>{reads++;return ok(v3Booking({}));},v3Action:(_path,options)=>new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true}))});
  mount('/owner/bookings/112');fireEvent.click(await screen.findByRole('button',{name:'Xác nhận đã nhận tiền'}));vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});fireEvent.click(screen.getAllByRole('button',{name:'Xác nhận đã nhận tiền'}).at(-1));
  await act(async()=>{await vi.advanceTimersByTimeAsync(20001);});vi.useRealTimers();await screen.findByRole('alert');expect(reads).toBeGreaterThan(1);expect(calls.filter(call=>call.u.pathname.endsWith('/payment-confirm'))).toHaveLength(1);
});
