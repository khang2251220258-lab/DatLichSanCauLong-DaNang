import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdminUserService } from '../src/modules/users/admin/service.js';
import { createFacilityService } from '../src/modules/facilities/service.js';

import { createAuthService } from '../src/modules/auth/service.js';

const now = new Date('2026-11-25T08:00:00Z');
const actor = {id:'session',user:{id:'8'}};
function fixture(role = 'ADMIN') {
  const calls = [];
  const tx = {
    $queryRaw: async (parts, id) => {
      if (id !== undefined) calls.push(id);
      return [{now}];
    },
    authSession:{
      findUnique:async () => ({user_id:8n,expires_at:new Date(+now + 60000),user:{role,status:'ACTIVE'}}),
      updateMany:async () => calls.push('sessions'),
    },
    user:{
      findFirst:async ({where}) => where.OR ? null : ({id:2n}),
      update:async ({data}) => { calls.push(data.status); return {id:2n,created_at:now,...data}; },
      delete:async () => { throw Object.assign(new Error(), {code:'P2003'}); },
      findUnique:async () => ({role:'OWNER',status:'ACTIVE',ownerProfile:{user_id:2n}}),
    },
    ownerProfile:{findUnique:async () => ({user_id:2n})},
    facility:{create:async ({data}) => ({id:11n,reviewed_by:null,...data})},
  };
  return {calls, db:{$transaction:fn => fn(tx)}};
}
test('lock serializes users and revokes sessions, unlock does not restore them', async () => {
  const {db,calls} = fixture();
  const service = createAdminUserService(db,{exclusiveRoles:true});
  await service.access(actor,2n,'lock',{reason:'Report'});
  await service.access(actor,2n,'unlock',{});
  assert.deepEqual(calls,[2n,8n,'sessions','LOCKED',2n,8n,'ACTIVE']);
});
test('authoritative role and protected dependencies prevent writes or deletion', async () => {
  const denied = fixture('CUSTOMER');
  await assert.rejects(createAdminUserService(denied.db,{exclusiveRoles:true}).access(actor,2n,'lock',{reason:'Report'}),{code:'FORBIDDEN'});
  assert.deepEqual(denied.calls,[2n,8n]);
  await assert.rejects(createAdminUserService(fixture().db,{exclusiveRoles:true}).remove(actor,2n),{code:'ACCOUNT_HAS_DEPENDENCIES'});
});
test('Admin creates assigned draft with sorted user locks', async () => {
  const {db,calls} = fixture();
  const service = createFacilityService(db,['Area'],{exclusiveRoles:true});
  const result = await service.createAssigned(actor,2n,{name:'Court hall',address:'Demo',district:'Area',phone:'00000000',opening_time:'06:00',closing_time:'22:00'});
  assert.deepEqual(calls,[2n,8n]);
  assert.equal(result.owner_id,'2');
  assert.equal(result.status,'DRAFT');
});

test('provisions owner with nested provenance and rejects unsupported schema', async () => {
  const input = {role:'OWNER',full_name:'Owner Test',email:'OWNER@example.invalid',password:'offlineTest123'};
  for (const unavailable of [false,true]) {
    const {db} = fixture();
    const transact = db.$transaction;
    let draft;
    db.$transaction = fn => transact(tx => {
      tx.user.create = async ({data}) => {
        draft = data;
        if (unavailable) throw Object.assign(new Error('mock'),{code:'P2022'});
        return {...data,id:22n,phone:null};
      };
      return fn(tx);
    });
    const result = createAdminUserService(db,{exclusiveRoles:true}).create(actor,input);
    if (unavailable) {
      await assert.rejects(result,{code:'OWNER_PROVISIONING_UNAVAILABLE'});
    } else {
      const dto = await result;
      assert.deepEqual(dto.capabilities,['OWNER']);
      assert.equal(dto.password_hash,undefined);
    }
    assert.equal(draft.email,'owner@example.invalid');
    assert.match(draft.password_hash,/^\$argon2id\$/);
    assert.deepEqual(draft.ownerProfile.create,{
      provisioning_source:'ADMIN_PROVISIONED',provisioned_by_admin_id:8n,created_at:now,
    });
  }
});

test('provisioned Owner signs in and receives multiple DRAFT facilities before approval', async () => {
  const users = new Map([[8n,{id:8n,role:'ADMIN',status:'ACTIVE'}]]);
  const houses = new Map();
  let ownerSession;
  const tx = {
    $queryRaw:async () => [{now}],
    user:{
      create:async ({data}) => {
        const row = {...data,id:22n,phone:null,ownerProfile:{user_id:22n}};
        users.set(row.id,row);
        return row;
      },
      findUnique:async ({where}) => where.id ? users.get(where.id) : users.get(22n),
    },
    authSession:{
      findUnique:async ({where}) => {
        const user_id = where.id === actor.id ? 8n : 22n;
        return {user_id,user:users.get(user_id),expires_at:new Date(+now+60000)};
      },
      create:async ({data}) => { ownerSession = data; },
    },
    facility:{
      create:async ({data}) => {
        const row = {id:BigInt(houses.size+1),reviewed_by:null,...data};
        houses.set(row.id,row);
        return row;
      },
      findFirst:async ({where}) => {
        const row = houses.get(where.id);
        return row && (where.owner_id === undefined || where.owner_id === row.owner_id) ? row : null;
      },
      update:async ({where,data}) => Object.assign(houses.get(where.id),data),
    },
  };
  const db = {...tx,$transaction:fn=>fn(tx)};
  const config = {exclusiveRoles:true};
  const email='owner@example.invalid',password='Fixture123456';
  const account = await createAdminUserService(db,config).create(actor,{role:'OWNER',full_name:'Owner',email,password});
  assert.deepEqual((await createAuthService(db,null,config).login({email,password},'OWNER')).user.capabilities,['OWNER']);
  assert.equal(ownerSession.user_id,22n);
  const service = createFacilityService(db,['Area'],config);
  const core = {name:'Court hall',address:'Demo',district:'Area',phone:'00000000',opening_time:'06:00',closing_time:'22:00'};
  const first = await service.createAssigned(actor,BigInt(account.id),core);
  const second = await service.createAssigned(actor,BigInt(account.id),{...core,name:'Second hall'});
  assert.deepEqual([first.status,second.status],['DRAFT','DRAFT']);
  await assert.rejects(service.transition(actor,1n,'approve'),{code:'INVALID_FACILITY_STATE'});
  await assert.rejects(service.createAssigned(actor,8n,core),{code:'FACILITY_OWNER_UNAVAILABLE'});
  const owner = {id:'owner-session',user:{id:account.id}};
  await assert.rejects(service.patch({...owner,user:{id:'23'}},1n,{name:'Other'}),{code:'RESOURCE_NOT_FOUND'});
  await service.patch(owner,1n,{name:'Configured hall'});
  assert.equal((await service.transition(owner,1n,'submit')).status,'PENDING');
  assert.equal((await service.transition(actor,1n,'approve')).status,'ACTIVE');
  users.get(22n).status='LOCKED';
  await assert.rejects(service.createAssigned(actor,22n,core),{code:'FACILITY_OWNER_UNAVAILABLE'});
});
