import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveFrontendOrigin } from '../src/config/runtime-mode.js';

test('production frontend must be an HTTPS origin, and CORS receives a canonical origin',()=>{
  assert.equal(resolveFrontendOrigin('https://booking.example.invalid/',{production:true}),'https://booking.example.invalid');
  assert.equal(resolveFrontendOrigin('http://localhost:5173'),'http://localhost:5173');
  assert.throws(()=>resolveFrontendOrigin(undefined,{production:true}),{message:'FRONTEND_URL_REQUIRED'});
  for (const value of ['http://booking.example.invalid','https://booking.example.invalid/path',
    'https://booking.example.invalid/?test=1','https://booking.example.invalid/#route','not-an-origin'])
    assert.throws(()=>resolveFrontendOrigin(value,{production:true}),{message:'FRONTEND_URL_INVALID'});
});
