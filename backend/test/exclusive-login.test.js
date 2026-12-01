import assert from 'node:assert/strict';
import test from 'node:test';
import argon2 from 'argon2';
import { createAuthService } from '../src/modules/auth/service.js';
import { createOwnerRequestService } from '../src/modules/users/owner-requests/service.js';

test('exclusive onboarding rejects submissions and both decisions before database access',async()=>{
  const db = new Proxy({}, {get:()=>assert.fail('retired onboarding accessed database')});
  const service = createOwnerRequestService(db,{exclusiveRoles:true});
  const customer={user:{id:'1',role:'CUSTOMER'}}, admin={user:{id:'2',role:'ADMIN'}};
  await assert.rejects(service.create(customer),{code:'OWNER_ONBOARDING_RETIRED'});
  await assert.rejects(service.decide(admin,1n,true),{code:'OWNER_ONBOARDING_RETIRED'});
  await assert.rejects(service.decide(admin,1n,false,'Reason'),{code:'OWNER_ONBOARDING_RETIRED'});
});

test('exclusive login uses the locked account role and wrong portals create no session',async()=>{
  const password='fixture-only-password';
  const hash=await argon2.hash(password);
  const now=new Date();
  for(const role of ['CUSTOMER','OWNER','ADMIN']){
    const user={id:1n,role,password_hash:hash,status:'ACTIVE',ownerProfile:{}};
    let inserts=0;
    const tx={user:{findUnique:async()=>user},authSession:{create:async()=>{inserts++;}},$queryRaw:async()=>[{now}]};
    const db={...tx,$transaction:async work=>work(tx)};
    const auth=createAuthService(db,null,{exclusiveRoles:true});
    for(const portal of ['CUSTOMER','OWNER','ADMIN']){
      if(portal===role)assert.deepEqual((await auth.login({email:'test@example.test',password},portal)).user.capabilities,[role]);
      else await assert.rejects(auth.login({email:'test@example.test',password},portal),{code:'INVALID_CREDENTIALS'});
    }
    assert.equal(inserts,1);
    user.status='LOCKED';
    await assert.rejects(auth.login({email:'test@example.test',password},role),{code:'ACCOUNT_LOCKED'});
    assert.equal(inserts,1);
  }
});
