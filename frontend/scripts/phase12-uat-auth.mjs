import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const roles = ['customer-01','customer-02','owner-01','owner-02','admin'];
const root = 'E:/BOOKING_REHEARSAL/phase12-uat-4f78bdfa-2bf6-4a69-b1eb-68793918afb4/data';
const web = 'http://127.0.0.1:5183';
const api = 'http://127.0.0.1:3300/api/v1';
const password = name => process.env['PHASE12_UAT_'+name.toUpperCase().replace('-','_')];
let stage = 'configuration';

try {
  if (process.argv.includes('--check-input')) {
    assert.ok(roles.every(name => password(name)==='offline-placeholder'));
    assert.equal(password('pg'),'offline-placeholder');
    console.log('PHASE12_INPUT_CONSUMER_PASS');
  } else {
    assert.ok(roles.every(name=>password(name)) && /^[a-f0-9]{64}$/u.test(password('pg')??''));
    stage = 'database-identity';
    const require = createRequire(new URL('../../backend/package.json',import.meta.url));
    const {Client} = require('pg');
    const db = new Client({host:'127.0.0.1',port:55433,database:'phase12_website_uat',user:'phase12_local',
      ssl:false,password:password('pg'),connectionTimeoutMillis:5000,statement_timeout:5000,query_timeout:7000});
    await db.connect();
    try {
      await db.query('BEGIN READ ONLY');
      try {
        const {rows:[row]}=await db.query("SELECT current_database() AS db,current_user AS actor,session_user AS login,host(inet_server_addr()) AS host,inet_server_port() AS port,current_setting('data_directory') AS dir,current_setting('server_version_num') AS version");
        assert.deepEqual([row.db,row.actor,row.login,row.host,row.port,row.version],['phase12_website_uat','phase12_local','phase12_local','127.0.0.1',55433,'170011']);
        assert.equal(row.dir.replaceAll('\\','/').toLowerCase(),root.toLowerCase());
      } finally { await db.query('ROLLBACK'); }
    } finally { await db.end(); }
    console.log('DATABASE_IDENTITY PASS; ROLLBACK PASS');
    stage = 'browser';
    const browser = await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',
      env:Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('PHASE12_UAT_')))});
    try {
      for (const name of roles) {
        stage=name;
        const role=name.split('-')[0];
        const context=await browser.newContext();
        const page=await context.newPage();
        await page.goto(web+'/'+role+'/login');
        await page.locator('form input[name=email]').fill('phase12-'+name+'@example.invalid');
        await page.locator('form input[name=password]').fill(password(name));
        const login=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.includes('/auth/'));
        await page.locator('form button[type=submit]').click();
        assert.equal((await login).status(),200);
        const session=await context.request.get(api+'/auth/session');
        assert.equal(session.status(),200);
        assert.deepEqual((await session.json()).data.user.capabilities,[role.toUpperCase()]);
        console.log(name+' AUTH PASS');
        if(role==='customer'){
          await page.goto(web+'/bookings');
          await page.locator('.bk-list-card,.bk-history-empty,.bk-history-error').first().waitFor();
          assert.equal(await page.locator('.bk-history-error').count(),0);
          const link=page.locator('.bk-list-card .bk-detail-action').first();
          if(await link.count()){
            const response=page.waitForResponse(r=>r.request().method()==='GET'&&/\/api\/v1\/bookings\/\d+$/.test(new URL(r.url()).pathname));
            await link.click();
            assert.equal((await response).status(),200);
            await page.locator('.bk-main h1').waitFor();
            console.log(name+' EXISTING_BOOKING_DETAIL PASS');
          } else console.log(name+' BOOKING_LIST_EMPTY PASS');
        }
        await context.close();
      }
    } finally { await browser.close(); }
  }
} catch {
  console.error('PHASE12_UAT_BLOCKED '+stage);
  process.exitCode=1;
}
