
import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { AuthProvider } from '../src/features/auth/AuthContext';
import { AppRoutes } from '../src/routes/AppRoutes';
import { analyticsPercentage, defaultAnalyticsRange, normalizeAnalyticsQuery } from '../src/features/owner/OwnerAnalytics';
import { ownerAnalyticsOverviewResponse } from '../src/services/responseValidators';

const serverTime='2026-10-17T04:00:00.000Z',owner={id:'10',full_name:'Owner Analytics',capabilities:['CUSTOMER','OWNER']},meta={server_time:serverTime};
const summary={confirmed_booking_count:4,completed_booking_count:1,cancelled_booking_count:2,confirmed_hours:'5.5',confirmed_booking_value:'560000',confirmed_deposit_amount:'168000',refunded_deposit_amount:'30000',net_known_deposit_amount:'138000',operational_capacity_slots:120,confirmed_occupied_slots:11,utilization_rate:'9.17'};
const overview={range:{from:'2026-09-18',to:'2026-10-17',timezone:'Asia/Ho_Chi_Minh',facility_id:null},summary,monthly_trend:[{month:'2026-10',confirmed_count:4,cancelled_count:2,confirmed_booking_value:'560000'}],weekday_usage:Array.from({length:7},(_,i)=>({weekday:i+1,confirmed_count:i?0:4,occupied_slots:i?0:11,capacity_slots:20,utilization_rate:i?'0':'55'})),hourly_heatmap:[{weekday:1,start_time:'18:00',occupied_slots:2,capacity_slots:4,blocked_slots:0,available_slots:2,utilization_rate:'50'}],daily_capacity:[{date:'2026-10-17',capacity_slots:20,occupied_slots:4,blocked_slots:2,available_slots:14}]};
const court={court_id:'31',court_name:'Sân A',facility_id:'21',facility_name:'Cơ sở Demo',confirmed_booking_count:4,confirmed_hours:'5.5',confirmed_booking_value:'560000',capacity_slots:60,occupied_slots:11,blocked_slots:2,available_slots:47,utilization_rate:'18.33'};
const period={occurrences:3,one_time:3,recurring:0,cancelled:0,customers:2,booking_value:'560000',completed_value:'0',cancellation_rate:0};
const insights={current:period,previous:period,previous_from:'2026-09-11',previous_to:'2026-09-17',returning_customers:1,
  groups:[{kind:'date',label:'2026-10-17',count:3},{kind:'status',label:'CONFIRMED',count:3}]};
const response=(data,responseMeta=meta,status=200)=>new Response(JSON.stringify(status===200?{data,meta:responseMeta}:{error:{code:'INTERNAL_ERROR'},meta}),{status});
function transport({user=owner,overviewData=overview,fail=false}={}){const calls=[];vi.stubGlobal('fetch',vi.fn(async(url)=>{const parsed=new URL(url);calls.push(parsed.pathname+parsed.search);if(parsed.pathname.endsWith('/auth/session'))return response({user,csrf_token:'c'.repeat(64)});if(parsed.pathname==='/api/v1/owner/facilities')return response([{id:'21',name:'Cơ sở Demo'}],{server_time:serverTime,page:1,page_size:100,total:1});if(parsed.pathname==='/api/v1/owner/analytics/overview')return fail?response(null,meta,500):response({...overviewData,range:{...overviewData.range,from:parsed.searchParams.get('from'),to:parsed.searchParams.get('to'),facility_id:parsed.searchParams.get('facility_id')}});if(parsed.pathname==='/api/v1/owner/analytics/insights')return response(insights,{...meta,graduation_demo_analytics:true});if(parsed.pathname==='/api/v1/owner/analytics/courts')return response([court],{server_time:serverTime,page:Number(parsed.searchParams.get('page')),page_size:20,total:21});throw new Error(`Unexpected ${parsed.pathname}`)}));return calls}
const mount=(entry='/owner/analytics')=>render(<MemoryRouter initialEntries={[entry]}><AuthProvider><AppRoutes/></AuthProvider></MemoryRouter>);

it('uses Ho Chi Minh local date and normalizes invalid URL state',()=>{expect(defaultAnalyticsRange(new Date('2026-10-16T18:00:00Z'))).toEqual({from:'2026-09-18',to:'2026-10-17'});expect(normalizeAnalyticsQuery(new URLSearchParams('from=x&to=y&page=x'),new Date('2026-10-16T18:00:00Z')).page).toBe(1)});
it('preserves a visible nonzero utilization below the one-decimal rounding boundary',()=>{expect(analyticsPercentage('0.04')).toBe('< 0,1%');expect(analyticsPercentage('0')).toBe('0%');expect(analyticsPercentage(null)).toBe('Không có khung giờ hoạt động')});
it('protects the route with OWNER capability',async()=>{transport({user:{id:'9',full_name:'Customer',capabilities:['CUSTOMER']}});mount();expect(await screen.findByText('Không có quyền truy cập')).toBeTruthy()});
it('renders four KPIs and court data without the removed reports, with one request per Analytics endpoint',async()=>{expect(ownerAnalyticsOverviewResponse({data:overview,meta})).toBe(true);const calls=transport();mount('/owner/analytics?from=2026-09-18&to=2026-10-17');expect(await screen.findByRole('heading',{name:'Thống kê hoạt động'})).toBeTruthy();expect(await screen.findByText(/không phải tổng tiền thực nhận/i)).toBeTruthy();expect(screen.getByText(/18\/09\/2026–17\/10\/2026 · Tất cả cơ sở/)).toBeTruthy();expect(screen.getAllByText('5,5 giờ')).toHaveLength(2);expect(document.querySelectorAll('.oa-kpis article')).toHaveLength(4);expect(screen.getByRole('table',{name:'Hiệu suất từng sân'})).toBeTruthy();expect(screen.getByText('Sân A')).toBeTruthy();for(const name of ['Xu hướng đặt sân','Mức sử dụng theo thứ','Khung giờ sử dụng sân','Tình trạng sân theo ngày'])expect(screen.queryByRole('heading',{name,exact:true})).toBeNull();expect(calls.filter(x=>x.includes('/analytics/overview'))).toHaveLength(1);expect(calls.filter(x=>x.includes('/analytics/courts'))).toHaveLength(1);expect(calls.some(x=>x.includes('/analytics/courts')&&x.includes('page_size=10'))).toBe(true)});
it('hydrates filters, applies Facility/date, resets page, and court pagination does not refetch Overview',async()=>{const calls=transport();mount('/owner/analytics?from=2026-09-01&to=2026-09-30&page=2');await screen.findByText('Sân A');expect(screen.getByLabelText('Từ ngày').value).toBe('2026-09-01');fireEvent.change(screen.getByLabelText('Cơ sở'),{target:{value:'21'}});fireEvent.click(screen.getByRole('button',{name:'Áp dụng'}));await waitFor(()=>expect(calls.some(x=>x.includes('facility_id=21'))).toBe(true));const count=calls.filter(x=>x.includes('/analytics/overview')).length;fireEvent.click(screen.getByRole('button',{name:'Sau'}));await waitFor(()=>expect(calls.filter(x=>x.includes('/analytics/courts')).length).toBeGreaterThan(1));expect(calls.filter(x=>x.includes('/analytics/overview'))).toHaveLength(count)});
it('shows zero-capacity semantics, rejects malformed DTO, and provides retry on initial error',async()=>{const empty={...overview,summary:{...summary,confirmed_booking_count:0,confirmed_hours:'0',confirmed_booking_value:'0',operational_capacity_slots:0,confirmed_occupied_slots:0,utilization_rate:null},weekday_usage:overview.weekday_usage.map(x=>({...x,capacity_slots:0,occupied_slots:0,utilization_rate:null})),hourly_heatmap:[],daily_capacity:[]};transport({overviewData:empty});mount();expect(await screen.findByText('Chưa có lượt đặt sân đã xác nhận trong khoảng thời gian này.')).toBeTruthy();expect(screen.getByText('Không có khung giờ hoạt động để tính tỷ lệ.')).toBeTruthy();expect(ownerAnalyticsOverviewResponse({data:{...overview,summary:{...summary,unknown:1}},meta})).toBe(false)});
it('accepts the signed net-known deposit formula without weakening other monetary fields',()=>{const negativeNet={...overview,summary:{...summary,confirmed_deposit_amount:'0',refunded_deposit_amount:'87000',net_known_deposit_amount:'-87000'}};expect(ownerAnalyticsOverviewResponse({data:negativeNet,meta})).toBe(true);expect(ownerAnalyticsOverviewResponse({data:{...negativeNet,summary:{...negativeNet.summary,confirmed_deposit_amount:'-1'}},meta})).toBe(false)});
it('shows a full error without a verified snapshot',async()=>{transport({fail:true});mount();expect(await screen.findByRole('heading',{name:'Chưa thể tải thống kê'})).toBeTruthy();expect(screen.getByRole('button',{name:'Thử lại'})).toBeTruthy()});

it('validates exclusive booking value metrics and rejects mixed financial fields', () => {
  const active = {...summary,total_booking_value:'620000',completed_booking_value:'140000'};
  for (const key of ['confirmed_deposit_amount','refunded_deposit_amount','net_known_deposit_amount']) delete active[key];
  const envelope = {data:{...overview,summary:active},meta};
  expect(ownerAnalyticsOverviewResponse(envelope)).toBe(true);
  expect(ownerAnalyticsOverviewResponse({data:{...overview,summary:{...active,refunded_deposit_amount:'0'}},meta})).toBe(false);
});

it('keeps the daily trend, status chart and simulation disclosure on the exclusive Owner dashboard', async () => {
  vi.stubEnv('VITE_EXCLUSIVE_ROLES','1');
  try {
    const activeSummary={...summary,total_booking_value:'620000',completed_booking_value:'140000'};
    delete activeSummary.confirmed_deposit_amount;
    delete activeSummary.refunded_deposit_amount;
    delete activeSummary.net_known_deposit_amount;
    const calls=transport({overviewData:{...overview,summary:activeSummary}});
    mount('/owner/analytics?from=2026-09-18&to=2026-10-17');
    expect(await screen.findByRole('heading',{name:'Xu hướng đặt sân theo ngày'})).toBeTruthy();
    expect(screen.getByRole('heading',{name:'Trạng thái đặt sân'})).toBeTruthy();
    expect(screen.getByText('Thống kê có bao gồm dữ liệu mô phỏng.')).toBeTruthy();
    expect(calls.filter(path=>path.includes('/analytics/insights'))).toHaveLength(1);
  } finally {
    vi.unstubAllEnvs();
  }
});
