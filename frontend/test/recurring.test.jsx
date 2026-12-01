import { StrictMode } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import { expect, it, vi } from 'vitest';
import { AuthProvider } from '../src/features/auth/AuthContext';
import { AppRoutes } from '../src/routes/AppRoutes';

const now='2026-10-17T01:00:00.000Z',deadline='2026-10-17T01:30:00.000Z';
const customer={id:'10',full_name:'Khách định kỳ',capabilities:['CUSTOMER']},owner={id:'20',full_name:'Chủ sân',capabilities:['CUSTOMER','OWNER']};
const occurrence=(id='501')=>({booking_id:id,start_at:'2026-10-21T11:00:00.000Z',end_at:'2026-10-21T12:00:00.000Z',total_amount:'100000',deposit_amount:'30000',remaining_amount:'70000',status:'PENDING_CONFIRMATION',can_cancel:false,cancellation_deadline:'2026-10-20T11:00:00.000Z',cancellation_block_reason:'INVALID_BOOKING_STATE',cancelled_at:null,cancelled_by:null,cancellation_reason:null,refund:null});
const series={booking_flow_version:2,booking_flow_variant:null,create_request_id:null,contact:null,cancelled_at:null,cancelled_by:null,cancellation_reason:null,deposit_transfer_status:null,id:'41',status:'PENDING_CONFIRMATION',weekday:3,start_date:'2026-10-21',end_date:'2026-10-21',start_time:'18:00',end_time:'19:00',occurrence_count:1,total_amount:'100000',deposit_amount:'30000',remaining_amount:'70000',confirmation_expires_at:deadline,transfer_reference:'CLDNS 41',created_at:now,facility:{id:'1',name:'Cơ sở định kỳ',address:'Địa chỉ demo'},court:{id:'2',name:'Sân 1'},bank:{bank_name:'Demo Bank',account_number:'00112233',account_holder:'DEMO OWNER',has_qr_image:true,qr_image_url:'https://example.test/qr',qr_image_expires_at:'2026-10-17T01:05:00.000Z'},confirmed_at:null,confirmed_by_user_id:null,rejected_at:null,rejection_reason:null,occurrences:[occurrence()]};
const demoMetadata={external_key:null,data_classification:null,booking_eligibility:'BOOKABLE',demo_disclosure:null};
const facility={id:'1',name:'Cơ sở định kỳ',address:'Địa chỉ demo',district:'Phường Hải Châu',opening_time:'06:00',closing_time:'22:00',gallery:[],amenities:[],price_rules:[],cancellation_policy:null,courts:[{id:'2',name:'Sân 1'}],...demoMetadata};
const searchFacility={id:'1',name:'Cơ sở định kỳ',district:'Phường Hải Châu',address:'Địa chỉ demo',cover_image_url:null,amenities:[],matching_courts:[{id:'2',name:'Sân 1'}],...demoMetadata};
const ok=(data,meta={},status=200)=>new Response(JSON.stringify({data,meta:{server_time:now,...meta}}),{status});
const fail=(status,code)=>new Response(JSON.stringify({error:{code}}),{status});
function Location(){const location=useLocation(),navigate=useNavigate();return <><output data-testid="location">{location.pathname+location.search}</output><button hidden data-testid="change-recurring-intent" onClick={()=>navigate('/facilities/1/recurring-confirm?court_id=2&weekday=2&start_date=2026-11-24&end_date=2026-12-15&start_time=18%3A00&end_time=18%3A30')}>Change intent</button></>}
function mount(path){return render(<StrictMode><MemoryRouter initialEntries={[path]}><AuthProvider><Location/><AppRoutes/></AuthProvider></MemoryRouter></StrictMode>)}
function quoteEnvelope(parsed){const count=parsed.searchParams.get('start_date')==='2026-11-24'?4:1,dates=count===4?['2026-11-24','2026-12-01','2026-12-08','2026-12-15']:['2026-10-21'],occurrences=dates.map(date=>({start_at:`${date}T11:00:00.000Z`,end_at:`${date}T11:30:00.000Z`,total_amount:'30000',deposit_amount:'9000',remaining_amount:'21000'}));return ok({court_id:parsed.searchParams.get('court_id'),weekday:Number(parsed.searchParams.get('weekday')),start_date:parsed.searchParams.get('start_date'),end_date:parsed.searchParams.get('end_date'),start_time:parsed.searchParams.get('start_time'),end_time:parsed.searchParams.get('end_time'),occurrence_count:count,occurrences,total_amount:String(count*30000),deposit_amount:String(count*9000),remaining_amount:String(count*21000)});}
function transport({user=customer,guest=false,post,quote,list,detail,search}={}){const calls=[];let loggedIn=!guest;vi.stubGlobal('fetch',vi.fn(async(url,options)=>{const parsed=new URL(url);calls.push({parsed,options});if(parsed.pathname.endsWith('/auth/session'))return loggedIn?ok({user,csrf_token:'csrf'}):fail(401,'UNAUTHENTICATED');if(['/api/v1/auth/login','/api/v1/auth/customer/login'].includes(parsed.pathname)){loggedIn=true;return ok({user,csrf_token:'csrf'});}if(parsed.pathname==='/api/v1/facilities/recurring-search')return search?search(parsed):ok([searchFacility],{page:1,page_size:20,total:1,occurrence_count:1});if(parsed.pathname==='/api/v1/facilities/1')return ok(facility);if(parsed.pathname==='/api/v1/bookings/recurring/quote')return quote?quote(parsed):quoteEnvelope(parsed);if(parsed.pathname==='/api/v1/bookings/recurring')return post?post(options):ok(series,{},201);if(parsed.pathname==='/api/v1/booking-series')return list?list(parsed):ok([{...series,bank:{...series.bank,qr_image_url:null,qr_image_expires_at:null},occurrences:[]}],{page:1,page_size:20,total:1});if(parsed.pathname==='/api/v1/booking-series/41')return detail?detail(parsed):ok(series);if(parsed.pathname==='/api/v1/owner/booking-series')return list?list(parsed):ok([{...series,bank:{...series.bank,qr_image_url:null,qr_image_expires_at:null},occurrences:[],customer:{full_name:'Khách định kỳ',phone:'0900000000'}}],{page:1,page_size:20,total:1});if(parsed.pathname==='/api/v1/owner/booking-series/41')return detail?detail(parsed):ok({...series,customer:{full_name:'Khách định kỳ',phone:'0900000000'}});if(parsed.pathname==='/api/v1/owner/booking-series/41/confirm')return post?post(options):ok(series);if(parsed.pathname==='/api/v1/owner/booking-series/41/reject')return post?post(options):ok({...series,status:'REJECTED',rejected_at:now,rejection_reason:'Không khớp giao dịch',occurrences:[{...occurrence(),status:'REJECTED'}]});if(parsed.pathname.endsWith('/facilities'))return ok([],{page:1,page_size:4,total:0});throw new Error('Unexpected '+parsed.pathname);}));return calls;}

it('hydrates recurring mode from URL and sends one strict search request with pagination state',async()=>{const calls=transport();mount('/facilities?mode=recurring&district=Ph%C6%B0%E1%BB%9Dng+H%E1%BA%A3i+Ch%C3%A2u&weekday=3&start_date=2026-10-21&end_date=2026-10-21&start_time=18%3A00&end_time=19%3A00&page=1');expect(await screen.findByText('Cơ sở định kỳ')).toBeTruthy();expect(screen.getByRole('button',{name:'Đặt lịch cố định'}).getAttribute('aria-pressed')).toBe('true');expect(screen.getAllByText(/1 buổi/).length).toBeGreaterThanOrEqual(1);await waitFor(()=>expect(calls.filter(call=>call.parsed.pathname.endsWith('/recurring-search'))).toHaveLength(1));});

it('selects one recurring Court at a time and preserves the exact intent in the confirmation URL',async()=>{const second={id:'3',name:'Sân 2'};transport({search:()=>ok([{...searchFacility,matching_courts:[...searchFacility.matching_courts,second]}],{page:1,page_size:20,total:1,occurrence_count:1})});mount('/facilities?mode=recurring&weekday=3&start_date=2026-10-21&end_date=2026-10-21&start_time=18%3A00&end_time=19%3A00&page=1');const cta=await screen.findByRole('button',{name:'Tiếp tục đặt lịch cố định'});expect(cta.disabled).toBe(true);const first=screen.getByRole('radio',{name:'Sân 1'}),next=screen.getByRole('radio',{name:'Sân 2'});first.focus();expect(document.activeElement).toBe(first);fireEvent.click(next);expect(first.checked).toBe(false);expect(next.checked).toBe(true);expect(cta.disabled).toBe(false);fireEvent.click(cta);await waitFor(()=>expect(screen.getByTestId('location').textContent).toBe('/facilities/1/recurring-confirm?court_id=3&weekday=3&start_date=2026-10-21&end_date=2026-10-21&start_time=18%3A00&end_time=19%3A00'));});

it('preselects the only matching Court without creating a booking',async()=>{const calls=transport();mount('/facilities?mode=recurring&weekday=3&start_date=2026-10-21&end_date=2026-10-21&start_time=18%3A00&end_time=19%3A00&page=1');expect((await screen.findByRole('radio',{name:'Sân 1'})).checked).toBe(true);expect(screen.getByRole('button',{name:'Tiếp tục đặt lịch cố định'}).disabled).toBe(false);expect(calls.some(call=>call.parsed.pathname==='/api/v1/bookings/recurring')).toBe(false);expect(screen.getByRole('link',{name:'Xem thông tin cơ sở'})).toBeTruthy();});

it('shows one series-level explanation for pending TERMS_V2 Customer cancellation',async()=>{
  const revision='123e4567-e89b-42d3-a456-426614174000';
  const pending={...series,booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',booking_contract:'TERMS_V2',
    create_request_id:revision,bank:null,deposit_amount:null,remaining_amount:null,confirmation_expires_at:null,transfer_reference:null,
    contact:{phone:'0900000000',zalo:null},accepted_terms:{text:'Điều khoản nguyên văn',revision,accepted_at:now},
    occurrences:series.occurrences.map(item=>({...item,deposit_amount:null,remaining_amount:null,cancellation_deadline:null}))};
  const calls=transport({detail:()=>ok(pending)});
  mount('/booking-series/41');
  expect(await screen.findByText('Điều khoản nguyên văn')).toBeTruthy();
  expect(screen.getAllByText(/Bạn có thể hủy toàn bộ lịch đang chờ xác nhận/)).toHaveLength(1);
  expect(screen.getByRole('button',{name:'Hủy lịch cố định'})).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Hủy buổi này'})).toBeNull();
  expect(document.querySelector('.rc-occurrences .rc-blocked')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Hủy lịch cố định'}));
  const dialog=within(screen.getByRole('dialog',{name:'Xác nhận hủy lịch cố định'}));
  expect(dialog.getByText('Hủy toàn bộ lịch cố định sẽ giải phóng các khung giờ đã giữ.')).toBeTruthy();
  fireEvent.change(dialog.getByLabelText('Lý do hủy'),{target:{value:'   '}});
  expect(dialog.getByRole('button',{name:'Xác nhận hủy'}).disabled).toBe(true);
  fireEvent.click(dialog.getByRole('button',{name:'Quay lại'}));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(calls.every(call=>call.options.method==='GET')).toBe(true);
});

it('shows the actual TERMS_V2 series value in the Owner list without legacy countdown or payment controls',async()=>{
  const row={...series,id:'242',booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',
    booking_contract:'TERMS_V2',create_request_id:'123e4567-e89b-42d3-a456-426614174000',
    total_amount:'280000',deposit_amount:null,remaining_amount:null,bank:null,confirmation_expires_at:null,transfer_reference:null,
    contact:{phone:'0900000000',zalo:null},accepted_terms:{text:'Điều khoản lưu',revision:'123e4567-e89b-42d3-a456-426614174000',accepted_at:now},
    facility:{...series.facility,name:'Sân Demo trong lịch sử'},
    occurrences:[],customer:{full_name:'Khách định kỳ',phone:null}};
  const calls=transport({user:owner,list:()=>ok([row],{page:1,page_size:20,total:1})});
  mount('/owner/booking-series',owner);
  expect(await screen.findByText('280.000 ₫')).toBeTruthy();
  expect(screen.getByRole('heading',{name:'Sân Demo trong lịch sử'})).toBeTruthy();
  expect(screen.getByText('Giá trị đặt sân')).toBeTruthy();
  expect(screen.getByRole('link',{name:/Xem chi tiết/}).getAttribute('href')).toBe('/owner/booking-series/242');
  expect(screen.queryByText(/Tiền cọc|Thời gian xác nhận còn lại|NaN/)).toBeNull();
  expect(screen.queryByRole('button',{name:'Xác nhận'})).toBeNull();
  expect(calls.every(call=>call.options.method==='GET')).toBe(true);
});

it.each([
  ['PENDING_CONFIRMATION',['PENDING_CONFIRMATION','PENDING_CONFIRMATION'],0],
  ['CONFIRMED',['CONFIRMED','CONFIRMED'],2],
  ['REJECTED',['REJECTED','REJECTED'],0],
  ['CONFIRMED',['CANCELLED','CONFIRMED'],1],
  ['CANCELLED',['CANCELLED','CANCELLED'],0],
])('shows Owner TERMS_V2 detail for %s with occurrences %j',async(status,states,cancellable)=>{
  const revision='123e4567-e89b-42d3-a456-426614174000';
  const confirmed=status==='CONFIRMED'||status==='CANCELLED';
  const row={...series,status,occurrence_count:2,total_amount:'200000',end_date:'2026-10-28',
    booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',booking_contract:'TERMS_V2',create_request_id:revision,
    bank:null,deposit_amount:null,remaining_amount:null,confirmation_expires_at:null,transfer_reference:null,
    contact:{phone:'0900000000',zalo:null},accepted_terms:{text:'Điều khoản lưu đầy đủ',revision,accepted_at:now},
    customer:{full_name:'Khách hàng kiểm thử',phone:'0900000001'},
    confirmed_at:confirmed?now:null,confirmed_by_user_id:confirmed?'20':null,
    rejected_at:status==='REJECTED'?now:null,rejection_reason:status==='REJECTED'?'Lý do từ chối kiểm thử':null,
    cancelled_at:status==='CANCELLED'?now:null,cancelled_by:status==='CANCELLED'?'OWNER':null,cancellation_reason:status==='CANCELLED'?'Lý do hủy lịch kiểm thử':null,
    occurrences:states.map((state,index)=>({...occurrence(String(501+index)),status:state,
      start_at:index?'2026-10-28T11:00:00.000Z':'2026-10-21T11:00:00.000Z',
      end_at:index?'2026-10-28T12:00:00.000Z':'2026-10-21T12:00:00.000Z',
      deposit_amount:null,remaining_amount:null,cancellation_deadline:null,
      cancelled_at:state==='CANCELLED'?now:null,cancelled_by:state==='CANCELLED'?'OWNER':null,
      cancellation_reason:state==='CANCELLED'?'Bảo trì kiểm thử':null}))};
  const calls=transport({user:owner,detail:()=>ok(row)});
  mount('/owner/booking-series/41',owner);
  expect(await screen.findByText('Điều khoản lưu đầy đủ')).toBeTruthy();
  expect(screen.getByText('Khách hàng kiểm thử')).toBeTruthy();
  expect(screen.getByText('0900000001')).toBeTruthy();
  expect(screen.queryAllByRole('button',{name:/^Hủy buổi /})).toHaveLength(cancellable);
  const occurrenceCards=screen.getAllByRole('listitem').filter(card=>card.closest('.rc-occurrences'));
  occurrenceCards.forEach((card,index)=>{
    expect(within(card).queryByRole('button',{name:/^Hủy buổi /})!==null).toBe(status==='CONFIRMED'&&states[index]==='CONFIRMED');
  });
  const summary=document.querySelector('.rc-detail-grid > aside');
  expect(within(summary).queryByRole('button',{name:/^Hủy buổi /})).toBeNull();
  expect(Boolean(within(summary).queryByRole('button',{name:'Hủy tất cả buổi đủ điều kiện'}))).toBe(cancellable>0);
  expect(document.querySelector('.rc-occurrences .rc-blocked')).toBeNull();
  if(cancellable){
    fireEvent.click(screen.getAllByRole('button',{name:/^Hủy buổi /})[0]);
    const dialog=await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button',{name:'Xác nhận hủy'}).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Lý do hủy'),{target:{value:'Bảo trì'}});
    expect(within(dialog).getByRole('button',{name:'Xác nhận hủy'}).disabled).toBe(false);
  }
  if(status==='PENDING_CONFIRMATION'){
    expect(screen.getByRole('button',{name:'Xác nhận'})).toBeTruthy();
    expect(screen.getByRole('button',{name:'Từ chối'})).toBeTruthy();
    expect(document.querySelector('.rc-occurrences .rc-blocked')).toBeNull();
  }
  if(status==='REJECTED')expect(screen.getByText('Lý do từ chối kiểm thử')).toBeTruthy();
  if(states.includes('CANCELLED'))expect(screen.getAllByText(/Bảo trì kiểm thử/)).toHaveLength(states.filter(value=>value==='CANCELLED').length);
  expect(calls.every(call=>call.options.method==='GET')).toBe(true);
});

it.each([false,true])('restores recurring intent through the exclusive gateway (slot lost: %s)',async lost=>{
  vi.stubEnv('VITE_EXCLUSIVE_ROLES','1');
  try {
    const calls=transport({guest:true,quote:lost?()=>fail(409,'SLOT_UNAVAILABLE'):undefined});
    const search='weekday=3&start_date=2026-10-21&end_date=2026-10-21&start_time=18%3A00&end_time=19%3A00';
    mount('/facilities?mode=recurring&'+search);
    fireEvent.click(await screen.findByRole('button',{name:'Tiếp tục đặt lịch cố định'}));
    fireEvent.click(await screen.findByRole('link',{name:'Khách hàng'}));
    fireEvent.change(await screen.findByLabelText('Email'),{target:{value:'demo@example.test'}});
    fireEvent.change(screen.getByPlaceholderText('Nhập mật khẩu'),{target:{value:'Password1'}});
    fireEvent.click(screen.getByRole('button',{name:'Đăng nhập'}));
    if(lost) expect(await screen.findByText('Lịch đã chọn không còn khả dụng. Vui lòng tìm lại lịch cố định.')).toBeTruthy();
    else expect(await screen.findByText('Khả dụng tại thời điểm báo giá')).toBeTruthy();
    expect(calls.find(call=>call.parsed.pathname.endsWith('/quote'))?.parsed.search.slice(1)).toBe('court_id=2&'+search);
    expect(calls.filter(call=>call.options.method!=='GET').map(call=>call.parsed.pathname)).toEqual(['/api/v1/auth/customer/login']);
  } finally {vi.unstubAllEnvs();}
});

it('keeps preview-only recurring results visible but removes their booking action',async()=>{const preview={...searchFacility,external_key:'DEMO-FAC-001',data_classification:'SYNTHETIC_GRADUATION_DEMO',booking_eligibility:'PREVIEW_ONLY',demo_disclosure:'Dữ liệu mô phỏng phục vụ đồ án.'};transport({search:()=>ok([preview],{page:1,page_size:20,total:1,occurrence_count:1})});mount('/facilities?mode=recurring&weekday=3&start_date=2026-10-21&end_date=2026-10-21&start_time=18%3A00&end_time=19%3A00&page=1');expect(await screen.findByText('Chỉ xem trước · Không nhận đặt sân')).toBeTruthy();expect(screen.queryByRole('button',{name:'Tiếp tục đặt lịch cố định'})).toBeNull();expect(screen.getByRole('link',{name:'Xem thông tin cơ sở'})).toBeTruthy();});

it('guest recurring choice preserves exact intent through Register, Login, and the destination',async()=>{transport({guest:true});mount('/facilities?mode=recurring&weekday=3&start_date=2026-10-21&end_date=2026-10-21&start_time=18%3A00&end_time=19%3A00',null);fireEvent.click(await screen.findByRole('button',{name:'Tiếp tục đặt lịch cố định'}));expect(await screen.findByRole('heading',{name:'Đăng nhập'})).toBeTruthy();fireEvent.click(screen.getByRole('link',{name:'Đăng ký ngay'}));expect(await screen.findByRole('heading',{name:'Tạo tài khoản'})).toBeTruthy();fireEvent.click(screen.getByRole('link',{name:'Đăng nhập'}));fireEvent.change(screen.getByLabelText('Email'),{target:{value:'demo@example.test'}});fireEvent.change(screen.getByPlaceholderText('Nhập mật khẩu'),{target:{value:'Password1'}});fireEvent.click(screen.getByRole('button',{name:'Đăng nhập'}));await waitFor(()=>expect(screen.getByTestId('location').textContent).toContain('/facilities/1/recurring-confirm?court_id=2&weekday=3'));});

it('renders four server-priced occurrences and aggregate amounts without creating a booking',async()=>{const calls=transport();mount('/facilities/1/recurring-confirm?court_id=2&weekday=2&start_date=2026-11-24&end_date=2026-12-15&start_time=18%3A00&end_time=18%3A30');expect(await screen.findByText('24/11/2026')).toBeTruthy();expect(screen.getByText('01/12/2026')).toBeTruthy();expect(screen.getByText('08/12/2026')).toBeTruthy();expect(screen.getByText('15/12/2026')).toBeTruthy();expect(await screen.findByText('120.000 ₫')).toBeTruthy();expect(screen.getByText('36.000 ₫')).toBeTruthy();expect(screen.getByText('84.000 ₫')).toBeTruthy();expect(screen.getAllByText('30.000 ₫')).toHaveLength(4);expect(screen.getAllByText('Khả dụng tại thời điểm báo giá')).toHaveLength(4);expect(screen.getByRole('button',{name:'Xác nhận đặt lịch cố định'}).disabled).toBe(false);expect(calls.filter(call=>call.parsed.pathname==='/api/v1/bookings/recurring/quote')).toHaveLength(1);expect(calls.some(call=>call.parsed.pathname==='/api/v1/bookings/recurring')).toBe(false);});

it('confirmation exposes a visible loading state and sends the exact body once',async()=>{let resolve;const pending=new Promise(done=>{resolve=done});const calls=transport({post:()=>pending});mount('/facilities/1/recurring-confirm?court_id=2&weekday=3&start_date=2026-10-21&end_date=2026-10-21&start_time=18%3A00&end_time=19%3A00');const button=await screen.findByRole('button',{name:'Xác nhận đặt lịch cố định'});fireEvent.click(button);fireEvent.click(button);expect(await screen.findByRole('button',{name:'Đang tạo lịch…'})).toBeTruthy();expect(screen.getByRole('button',{name:'Đang tạo lịch…'}).disabled).toBe(true);expect(calls.filter(call=>call.parsed.pathname.endsWith('/bookings/recurring'))).toHaveLength(1);resolve(ok(series,{},201));expect(await screen.findByText('HƯỚNG DẪN CHUYỂN TIỀN CỌC')).toBeTruthy();expect(screen.getByTestId('location').textContent).toBe('/booking-series/41');expect(JSON.parse(calls.find(call=>call.parsed.pathname.endsWith('/bookings/recurring')).options.body)).toEqual({court_id:'2',weekday:3,start_date:'2026-10-21',end_date:'2026-10-21',start_time:'18:00',end_time:'19:00'});});

it('keeps a deterministic create error fail-closed until an explicit read-only recheck succeeds',async()=>{const calls=transport({post:()=>fail(409,'RECURRING_SLOT_UNAVAILABLE')});mount('/facilities/1/recurring-confirm?court_id=2&weekday=3&start_date=2026-10-21&end_date=2026-10-21&start_time=18%3A00&end_time=19%3A00');fireEvent.click(await screen.findByRole('button',{name:'Xác nhận đặt lịch cố định'}));expect(await screen.findByRole('alert')).toBeTruthy();expect(screen.getByTestId('location').textContent).toContain('/facilities/1/recurring-confirm');expect(calls.filter(call=>call.parsed.pathname==='/api/v1/bookings/recurring')).toHaveLength(1);expect(screen.getByRole('button',{name:'Xác nhận đặt lịch cố định'}).disabled).toBe(true);fireEvent.click(screen.getByRole('button',{name:'Kiểm tra lại giá và khả dụng'}));await waitFor(()=>expect(calls.filter(call=>call.parsed.pathname==='/api/v1/bookings/recurring/quote')).toHaveLength(2));expect(await screen.findByRole('button',{name:'Xác nhận đặt lịch cố định'})).toBeTruthy();expect(screen.getByRole('button',{name:'Xác nhận đặt lịch cố định'}).disabled).toBe(false);expect(calls.filter(call=>call.parsed.pathname==='/api/v1/bookings/recurring')).toHaveLength(1);});

it('blocks confirmation when the read-only quote cannot verify current availability',async()=>{const calls=transport({quote:()=>fail(409,'SLOT_UNAVAILABLE')});mount('/facilities/1/recurring-confirm?court_id=2&weekday=2&start_date=2026-11-24&end_date=2026-12-15&start_time=18%3A00&end_time=18%3A30');expect((await screen.findByRole('alert')).textContent).toContain('Lịch vừa được người khác đặt hoặc thay đổi');expect(screen.getByRole('button',{name:'Xác nhận đặt lịch cố định'}).disabled).toBe(true);expect(screen.getByText('Không thể xác nhận cho đến khi lịch được tìm lại.')).toBeTruthy();expect(calls.some(call=>call.parsed.pathname==='/api/v1/bookings/recurring')).toBe(false);});

it('does not carry a deterministic 409 warning into a newly quoted intent',async()=>{transport({post:()=>fail(409,'INVALID_SERIES_STATE')});mount('/facilities/1/recurring-confirm?court_id=2&weekday=3&start_date=2026-10-21&end_date=2026-10-21&start_time=18%3A00&end_time=19%3A00');fireEvent.click(await screen.findByRole('button',{name:'Xác nhận đặt lịch cố định'}));expect((await screen.findByRole('alert')).textContent).toContain('không còn hợp lệ theo trạng thái mới nhất');fireEvent.click(screen.getByTestId('change-recurring-intent'));expect(await screen.findByText('120.000 ₫')).toBeTruthy();expect(screen.queryByText(/không còn hợp lệ theo trạng thái mới nhất/)).toBeNull();expect(screen.getByRole('button',{name:'Xác nhận đặt lịch cố định'}).disabled).toBe(false);});

it('keeps the confirmation CTA visible against the shared Facility button rule and full-width on mobile',()=>{const css=readFileSync(join(process.cwd(),'src/features/recurring/recurring.css'),'utf8');expect(css).toMatch(/\.fl-page \.rc-primary\{[^}]*background:var\(--color-brand\);[^}]*color:#fff/);expect(css).toMatch(/\.rc-confirm-action \.rc-primary\{width:100%;justify-content:center\}/);expect(css).toMatch(/\.fl-page \.rc-primary:focus-visible(?:,|\{)/);});

it('customer detail shows aggregate payment instruction without PaymentProof upload',async()=>{transport();mount('/booking-series/41');expect(await screen.findByText('CLDNS 41')).toBeTruthy();expect(screen.getAllByText('30.000 ₫').length).toBeGreaterThan(1);expect(screen.getByText(/không sử dụng upload minh chứng/)).toBeTruthy();expect(screen.queryByText(/Gửi minh chứng|Chọn ảnh/)).toBeNull();});

it('malformed series list fails closed instead of showing an empty state',async()=>{transport({list:()=>ok([{...series,status:'UNKNOWN',occurrences:[]}],{page:1,page_size:20,total:1})});mount('/booking-series');expect(await screen.findByRole('alert')).toBeTruthy();expect(screen.queryByText('Chưa có lịch cố định')).toBeNull();});

it('owner confirms directly from series list with one mutation and authoritative refetch',async()=>{let confirmed=false;const calls=transport({user:owner,list:()=>ok([{...series,status:confirmed?'CONFIRMED':'PENDING_CONFIRMATION',confirmed_at:confirmed?now:null,confirmed_by_user_id:confirmed?'20':null,bank:{...series.bank,qr_image_url:null,qr_image_expires_at:null},occurrences:[],customer:{full_name:'Khách định kỳ',phone:null}}],{page:1,page_size:20,total:1}),post:()=>{confirmed=true;return ok({...series,status:'CONFIRMED',confirmed_at:now,confirmed_by_user_id:'20',occurrences:[{...occurrence(),status:'CONFIRMED'}]});}});mount('/owner/booking-series',owner);fireEvent.click(await screen.findByRole('button',{name:'Xác nhận'}));fireEvent.click(screen.getByRole('button',{name:'Xác nhận lịch'}));await screen.findByText('Đã xác nhận');expect(calls.filter(call=>call.parsed.pathname.endsWith('/confirm'))).toHaveLength(1);expect(calls.filter(call=>call.parsed.pathname==='/api/v1/owner/booking-series').length).toBeGreaterThan(1);});

it.each([
  [500,'INTERNAL_ERROR',null],
  [409,'PENDING_OCCURRENCE_LIMIT_REACHED','Bạn đã đạt giới hạn 14 buổi đặt sân đang chờ xác nhận. Vui lòng chờ chủ sân xử lý hoặc hủy lịch trước khi đặt tiếp.'],
  [409,'PENDING_BOOKING_LIMIT_REACHED','Lịch cố định không còn hợp lệ theo trạng thái mới nhất. Vui lòng kiểm tra lại điều kiện tìm kiếm.'],
])('TERMS_V2 recurring create submits consent once and handles %s %s',async(status,code,message)=>{
  const revision='123e4567-e89b-42d3-a456-426614174000';
  const calls=transport({
    quote:async parsed=>{
      const envelope=await quoteEnvelope(parsed).json(), data=envelope.data;
      return ok({...data,booking_contract:'TERMS_V2',terms_available:true,booking_terms:{revision,text:'Published fixture terms'},
        deposit_amount:null,remaining_amount:null,
        occurrences:data.occurrences.map(item=>({...item,deposit_amount:null,remaining_amount:null}))});
    },
    post:()=>fail(status,code),
  });
  mount('/facilities/1/recurring-confirm?court_id=2&weekday=3&start_date=2026-10-21&end_date=2026-10-21&start_time=18%3A00&end_time=19%3A00');
  await screen.findByText('Published fixture terms');
  expect(document.querySelector('.rc-confirm-action').firstElementChild.classList.contains('rc-quote-summary')).toBe(true);
  expect(screen.getByText(/Xem báo giá không tạo yêu cầu hay giữ sân/)).toBeTruthy();
  const consent=screen.getByRole('checkbox');
  const submit=screen.getByRole('button',{name:/^Xác nhận đặt lịch cố định$/});
  expect(submit.disabled).toBe(true);
  expect(screen.queryByText(/Tiền cọc dự kiến/)).toBeNull();
  fireEvent.click(consent);
  fireEvent.click(submit);
  if (message) {
    expect((await screen.findByRole('alert')).textContent).toBe(message);
    expect(screen.queryByRole('button',{name:'Kiểm tra lại kết quả'})).toBeNull();
    expect(screen.getByTestId('location').textContent).toContain('/facilities/1/recurring-confirm');
  } else {
    await screen.findByRole('button',{name:'Kiểm tra lại kết quả'});
  }
  const posts=calls.filter(call=>call.parsed.pathname==='/api/v1/bookings/recurring');
  expect(posts).toHaveLength(1);
  expect(JSON.parse(posts[0].options.body)).toEqual(expect.objectContaining({
    create_request_id:expect.stringMatching(/^[0-9a-f-]{36}$/),terms_accepted:true,terms_revision:revision,
  }));
  expect(submit.disabled).toBe(true);
  history.replaceState({},'');
});
