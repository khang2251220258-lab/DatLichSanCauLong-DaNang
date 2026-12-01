import { chromium } from '@playwright/test';

const baseUrl=process.env.E2E_BASE_URL||'http://localhost:5173',time='2030-01-01T00:00:00.000Z';
const admin={id:'1',full_name:'Admin Demo',email:'admin@example.invalid',status:'ACTIVE',role:'ADMIN',capabilities:['ADMIN'],has_password:true};
const user={id:'3',full_name:'Owner Demo',email:'owner@example.invalid',phone:null,status:'ACTIVE',capabilities:['CUSTOMER','OWNER'],has_local_password:true,created_at:time,locked_at:null,locked_reason:null};
const booking={id:'50',status:'PENDING_CONFIRMATION',booking_flow_version:3,booking_flow_variant:'DIRECT_OWNER_CONTACT',start_at:'2030-01-02T01:00:00.000Z',end_at:'2030-01-02T02:00:00.000Z',total_amount:'80000',deposit_amount:'24000',remaining_amount:'56000',facility_name_snapshot:'Cơ sở Demo',facility_address_snapshot:'Đà Nẵng',court_name_snapshot:'Sân 1',create_request_id:'00000000-0000-4000-8000-000000000001',facility_contact:{phone:'0900000000',zalo:'0900000001'},customer:{id:'3',full_name:'Customer Demo'},facility:{id:'20'},court:{id:'10'}};
const envelope=(data,meta={})=>JSON.stringify({data,meta:{server_time:time,...meta}});
const routes=['/admin','/admin/bookings','/admin/bookings/50','/admin/users','/admin/users/3'];
const browser=await chromium.launch({headless:true});
try{
  for(const width of [375,768,1280]){
    const page=await browser.newPage({viewport:{width,height:900}});
    await page.route('**/api/v1/**',async route=>{const url=new URL(route.request().url()),path=url.pathname;let body;
      if(path.endsWith('/auth/session'))body=envelope({user:admin,csrf_token:'c'.repeat(64)});
      else if(path==='/api/v1/admin/bookings')body=envelope([booking],{page:Number(url.searchParams.get('page')),page_size:20,total:1});
      else if(path==='/api/v1/admin/bookings/50')body=envelope({...booking,reconciliation_history:[]});
      else if(path==='/api/v1/admin/users')body=envelope([user],{page:Number(url.searchParams.get('page')),page_size:20,total:1});
      else if(path==='/api/v1/admin/users/3')body=envelope(user);
      else return route.fulfill({status:404,contentType:'application/json',body:envelope(null)});
      return route.fulfill({status:200,contentType:'application/json',body});
    });
    for(const path of routes){await page.goto(baseUrl+path,{waitUntil:'networkidle'});await page.locator('#admin-workspace').waitFor();const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);if(overflow>1)throw new Error(`ADMIN_OVERFLOW_${width}_${path}_${overflow}`);}
    if(width===375){await page.goto(baseUrl+'/admin',{waitUntil:'networkidle'});const nav=page.locator('#admin-navigation');if(await nav.isVisible())throw new Error('ADMIN_MOBILE_MENU_NOT_COLLAPSED');await page.getByRole('button',{name:'Mở menu'}).click();if(!await nav.isVisible())throw new Error('ADMIN_MOBILE_MENU_NOT_OPENED');}
    console.log(JSON.stringify({width,routes:routes.length,horizontal_overflow:0,mobile_menu:width===375?'PASS':'NOT_APPLICABLE'}));await page.close();
  }
}finally{await browser.close()}
