import { chromium } from '@playwright/test';

const baseUrl=process.env.E2E_BASE_URL||'http://localhost:5173',time='2030-01-01T00:00:00.000Z';
const owner={id:'3',full_name:'Owner Demo',email:'owner@example.invalid',status:'ACTIVE',role:'CUSTOMER',capabilities:['CUSTOMER','OWNER'],has_password:true};
const facility={id:'30',owner_id:'3',name:'Cơ sở Demo',address:'123 Đường Test',district:'Phường Hải Châu',phone:'0900000000',zalo_contact:'0900000001',description:'Dữ liệu minh họa',latitude:null,longitude:null,opening_time:'06:00',closing_time:'22:00',status:'DRAFT',submitted_at:null,reviewed_by:null,reviewed_at:null,rejection_reason:null,suspended_at:null,suspension_reason:null,created_at:time,updated_at:time,court_count:2};
const booking={id:'50',status:'CONFIRMED',booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',start_at:'2030-01-02T01:00:00.000Z',end_at:'2030-01-02T02:00:00.000Z',created_at:time,total_amount:'80000',deposit_amount:'24000',remaining_amount:'56000',confirmation_expires_at:null,confirmed_at:time,confirmed_by_user_id:'3',transfer_reference:null,customer:{id:'8',full_name:'Customer Demo',phone:'0900000008'},facility:{id:'30',name:'Cơ sở Demo'},court:{id:'40',name:'Sân 1'},payment_proof:null};
const responsiveBooking={id:'50',status:'CONFIRMED',booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',create_request_id:'123e4567-e89b-42d3-a456-426614174000',facility_contact:{phone:'0900000000',zalo:'0900000001'},confirmation_expires_at:null,start_at:'2030-01-02T01:00:00.000Z',end_at:'2030-01-02T02:00:00.000Z',total_amount:'80000',deposit_amount:'24000',created_at:time,customer:booking.customer,facility:booking.facility,court:booking.court};
const summary={confirmed_booking_count:4,completed_booking_count:1,cancelled_booking_count:2,confirmed_hours:'5.5',confirmed_booking_value:'560000',confirmed_deposit_amount:'168000',refunded_deposit_amount:'30000',net_known_deposit_amount:'138000',operational_capacity_slots:20,confirmed_occupied_slots:11,utilization_rate:'55'};
const analyticsCourt={court_id:'40',court_name:'Sân 1',facility_id:'30',facility_name:'Cơ sở Demo',confirmed_booking_count:4,confirmed_hours:'5.5',confirmed_booking_value:'560000',capacity_slots:20,occupied_slots:11,blocked_slots:2,available_slots:7,utilization_rate:'55'};
const envelope=(data,meta={})=>JSON.stringify({data,meta:{server_time:time,...meta}});
const routes=['/owner','/owner/facilities','/owner/bookings','/owner/analytics'];
const browser=await chromium.launch({headless:true});
try{
  for(const width of [375,768,1280]){
    const page=await browser.newPage({viewport:{width,height:900}});
    await page.route('**/api/v1/**',async route=>{const url=new URL(route.request().url()),path=url.pathname;let body;
      if(path.endsWith('/auth/session'))body=envelope({user:owner,csrf_token:'c'.repeat(64)});
      else if(path==='/api/v1/owner/facilities')body=envelope([facility],{page:1,page_size:Number(url.searchParams.get('page_size')||20),total:1});
      else if(path==='/api/v1/owner/bookings')body=envelope([responsiveBooking],{page:1,page_size:20,total:1});
      else if(path==='/api/v1/owner/analytics/overview')body=envelope({range:{from:url.searchParams.get('from'),to:url.searchParams.get('to'),timezone:'Asia/Ho_Chi_Minh',facility_id:null},summary,monthly_trend:[{month:'2030-01',confirmed_count:4,cancelled_count:2,confirmed_booking_value:'560000'}],weekday_usage:Array.from({length:7},(_,i)=>({weekday:i+1,confirmed_count:i?0:4,occupied_slots:i?0:11,capacity_slots:20,utilization_rate:i?'0':'55'})),hourly_heatmap:[{weekday:1,start_time:'18:00',occupied_slots:2,capacity_slots:4,blocked_slots:0,available_slots:2,utilization_rate:'50'}],daily_capacity:[{date:url.searchParams.get('to'),capacity_slots:20,occupied_slots:4,blocked_slots:2,available_slots:14}]});
      else if(path==='/api/v1/owner/analytics/courts')body=envelope([analyticsCourt],{page:Number(url.searchParams.get('page')||1),page_size:Number(url.searchParams.get('page_size')||10),total:1});
      else return route.fulfill({status:404,contentType:'application/json',body:envelope(null)});
      return route.fulfill({status:200,contentType:'application/json',body});
    });
    for(const path of routes){
      await page.goto(baseUrl+path,{waitUntil:'networkidle'});
      await page.locator('#owner-workspace').waitFor();
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
      if(overflow>1){
        const widest=await page.evaluate(()=>({innerWidth:window.innerWidth,rowStyle:getComputedStyle(document.querySelector('.ofl-row')||document.body).gridTemplateColumns,elements:[...document.querySelectorAll('body *')].map(element=>{const box=element.getBoundingClientRect();return {tag:element.tagName,className:String(element.className||''),left:Math.round(box.left),right:Math.round(box.right),width:Math.round(box.width)}}).sort((a,b)=>b.right-a.right).slice(0,3)}));
        throw new Error(`OWNER_OVERFLOW_${width}_${path}_${overflow}_${JSON.stringify(widest)}`);
      }
      if(path==='/owner/bookings'){
        const action=page.getByRole('link',{name:'Xem chi tiết booking 50'});
        await action.scrollIntoViewIfNeeded();
        const box=await action.boundingBox();
        if(!box||box.x<0||box.x+box.width>width)throw new Error(`OWNER_BOOKING_ACTION_CLIPPED_${width}`);
      }
      if(path==='/owner/analytics'){
        if(await page.locator('[data-layout="weekday-row"]').count()!==7)throw new Error(`OWNER_WEEKDAY_LAYOUT_${width}`);
        if(await page.locator('.oa-heat-scroll').count()!==1)throw new Error(`OWNER_HEATMAP_SCROLL_${width}`);
      }
    }
    if(width===375){await page.goto(baseUrl+'/owner',{waitUntil:'networkidle'});const nav=page.locator('#owner-navigation');if(await nav.isVisible())throw new Error('OWNER_MOBILE_MENU_NOT_COLLAPSED');await page.getByRole('button',{name:'Mở menu'}).click();if(!await nav.isVisible())throw new Error('OWNER_MOBILE_MENU_NOT_OPENED');}
    console.log(JSON.stringify({width,routes:routes.length,horizontal_overflow:0,mobile_menu:width===375?'PASS':'NOT_APPLICABLE'}));await page.close();
  }
}finally{await browser.close()}
