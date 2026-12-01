import assert from 'node:assert/strict';
import test from 'node:test';
import { createPresentationService } from '../src/modules/facilities/presentation/service.js';
import { createBookingConfigurationService } from '../src/modules/facilities/booking-configuration/service.js';

import { createFacilityService } from '../src/modules/facilities/service.js';
const actor={id:1n,user:{id:'2',role:'OWNER'}};
const now=new Date('2026-11-25T00:00:00Z');
for(const [label,invoke] of [
  ['upload',({images})=>images.upload(actor,44n,Buffer.alloc(0))],
  ['delete image',({images})=>images.deleteImage(actor,44n,8n)],
  ['amenities',({images})=>images.replaceAmenities(actor,44n,[])],
  ['contact',({config})=>config.putContact(actor,44n,{phone:'0900000000',zalo_contact:'0900000000'})],
  ['terms',({config})=>config.putTerms(actor,44n,{text:'Điều khoản'} )],
  ['opening hours',({facility})=>facility.patch(actor,44n,{opening_time:'06:00',closing_time:'22:00'})],
  ['price rules',({config})=>config.put(actor,44n,'price-rules',{rules:[]})],
])test(`exclusive Owner ${label} rejects unauthorized actors before side effects`,async()=>{
  for(const [role,status,revoked_at,belongs,http] of [
    ['CUSTOMER','ACTIVE',null,true,403],['ADMIN','ACTIVE',null,true,403],
    ['OWNER','LOCKED',null,true,401],['OWNER','ACTIVE',now,true,401],['OWNER','ACTIVE',null,false,404],
  ]){
    const noWrite=()=>assert.fail('unexpected persistence or storage call');
    const tx={
      $queryRaw:async()=>[{now}],
      authSession:{findUnique:async()=>({user_id:2n,expires_at:new Date(+now+60000),revoked_at,user:{role,status,ownerProfile:{}}})},
      facility:{findFirst:async({where})=>belongs&&where.owner_id===2n?{id:44n,owner_id:2n,status:'ACTIVE'}:null,update:noWrite},
      facilityImage:{count:noWrite,create:noWrite,delete:noWrite},
      facilityAmenity:{deleteMany:noWrite,createMany:noWrite},
      priceRule:{deleteMany:noWrite,createMany:noWrite},
      courtSlotLock:{deleteMany:noWrite,createMany:noWrite},
    };
    const db={...tx,$transaction:async fn=>fn(tx)};
    const mode={exclusiveRoles:true};
    const images=createPresentationService(db,{ready:noWrite,upload:noWrite,destroy:noWrite},console,mode);
    const config=createBookingConfigurationService(db,mode);
    await assert.rejects(invoke({images,config,facility:createFacilityService(db,undefined,mode)}),{status:http});
  }
});
