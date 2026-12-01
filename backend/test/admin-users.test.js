import assert from 'node:assert/strict';
import test from 'node:test';
import { createAdminUserService } from '../src/modules/users/admin/service.js';
import { adminUserId, adminUserQuery } from '../src/modules/users/admin/validation.js';

const date=new Date('2026-11-10T00:00:00Z');
const customer={id:3n,full_name:'Customer',email:'customer@example.invalid',phone:null,role:'CUSTOMER',status:'ACTIVE',password_hash:'hash',created_at:date,locked_at:null,locked_reason:null,ownerProfile:null};
const owner={...customer,id:4n,full_name:'Owner',ownerProfile:{user_id:4n}};

test('Admin user query is strict and normalizes pagination/search',()=>{
  assert.deepEqual(adminUserQuery({page:'2',page_size:'10',status:'ACTIVE',capability:'OWNER',q:'  Owner  '}),{page:2,page_size:10,status:'ACTIVE',capability:'OWNER',q:'Owner'});
  for(const query of [{extra:'x'},{page:'0'},{page_size:'101'},{status:'ADMIN'},{capability:'ADMIN'},{q:'   '}])assert.throws(()=>adminUserQuery(query),/./);
  assert.equal(adminUserId('3'),3n);assert.throws(()=>adminUserId('0'),/./);
});

test('Admin user list excludes ADMIN structurally and returns strict capability DTOs',async()=>{
  let seen;
  const tx={user:{findMany:async args=>(seen=args,[customer,owner]),count:async()=>2}};
  const db={$transaction:async callback=>callback(tx)};
  const result=await createAdminUserService(db).list(adminUserQuery({capability:'OWNER',q:'own'}));
  assert.equal(seen.where.role,'CUSTOMER');assert.deepEqual(seen.where.ownerProfile,{isNot:null});
  assert.deepEqual(result.items.map(row=>row.capabilities),[['CUSTOMER'],['CUSTOMER','OWNER']]);
  assert.equal('password_hash' in result.items[0],false);assert.equal(result.total,2);
});

test('Admin detail never exposes ADMIN or password hash',async()=>{
  const service=createAdminUserService({user:{findFirst:async args=>{assert.deepEqual(args.where,{id:3n,role:'CUSTOMER'});return customer;}}});
  const value=await service.detail(3n);assert.equal(value.id,'3');assert.equal(value.has_local_password,true);assert.equal('password_hash' in value,false);
  const missing=createAdminUserService({user:{findFirst:async()=>null}});await assert.rejects(()=>missing.detail(1n),error=>error.status===404);
});
