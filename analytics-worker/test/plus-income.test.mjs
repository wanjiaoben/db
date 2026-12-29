import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {PLUS_INCOME_SQL,loadIncomeOrders,summarizeIncome} from '../src/income-brief.js';
import {createReadOnlyD1,loadDailyIncome} from '../src/worker.js';
import {monthlyIncomeReport} from '../src/monthly-income.js';

const start=Date.parse('2026-11-01T00:00:00+09:00')/1000;
const range={month:'2026-11',start:new Date(start*1000).toISOString(),end:'2026-11-30T15:00:00.000Z'};
function fixture() {
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE pay_orders(id TEXT PRIMARY KEY,actor TEXT,command_key TEXT,snapshot TEXT);
    CREATE TABLE pay_captures(order_id TEXT PRIMARY KEY,at INTEGER);
    CREATE TABLE pay_refunds(order_id TEXT PRIMARY KEY,occurred_at INTEGER);
    CREATE TABLE pay_order_location(order_id TEXT PRIMARY KEY,ip_country TEXT,buyer_location TEXT,basis TEXT,overseas_region TEXT);
    CREATE TABLE pay_stripe_orders(order_id TEXT PRIMARY KEY,buyer_email TEXT,environment TEXT,payment_method TEXT);
    CREATE TABLE pay_square_orders(order_id TEXT PRIMARY KEY,buyer_email TEXT,environment TEXT);
    CREATE TABLE pay_paypal_orders(order_id TEXT PRIMARY KEY);
    CREATE TABLE plus_subjects(actor TEXT PRIMARY KEY,probe INTEGER);
    CREATE TABLE plus_email_accounts(actor TEXT PRIMARY KEY,email TEXT);`);
  const raw={prepare(sql){let args=[];const s={bind(...p){args=p;return s;},async all(){return {results:db.prepare(sql).all(...args)};}};return s;}};
  function add(id,channel,extra={}) {
    const actor='actor-'+id,email=extra.email??'buyer@example.com';
    db.prepare('INSERT INTO pay_orders VALUES(?,?,?,?)').run(id,actor,extra.key??(channel==='Stripe'?'stripe:live:'+id:'live:'+id),JSON.stringify({product_id:'plus_1m',product_title:'Plus 1个月',price:{amount:extra.amount??1000,currency:extra.currency??'JPY'}}));
    if(!extra.pending)db.prepare('INSERT INTO pay_captures VALUES(?,?)').run(id,extra.at??start);
    if(extra.refund!=null)db.prepare('INSERT INTO pay_refunds VALUES(?,?)').run(id,extra.refund);
    if(channel==='PayPal')db.prepare('INSERT INTO pay_paypal_orders VALUES(?)').run(id);
    else if(channel==='Stripe')db.prepare('INSERT INTO pay_stripe_orders VALUES(?,?,?,?)').run(id,email,extra.env??'live',extra.method??null);
    else db.prepare(`INSERT INTO pay_${channel.toLowerCase()}_orders VALUES(?,?,?)`).run(id,email,extra.env??'live');
    if(!extra.missingIdentity){db.prepare('INSERT INTO plus_subjects VALUES(?,?)').run(actor,extra.probe??0);db.prepare('INSERT INTO plus_email_accounts VALUES(?,?)').run(actor,email);}
    if(!extra.missingCountry)db.prepare('INSERT INTO pay_order_location VALUES(?,?,?,?,?)').run(id,extra.ipCountry??'JP',extra.buyerLocation??'japan',extra.basis??'ip',extra.overseasRegion??null);
  }
  return {db,raw,add,deps:{readBjtOrders:async()=>[],progress:{prepare:()=>({all:async()=>({results:[]})})},plus:createReadOnlyD1(raw,'PLUS_LIVE_PAYMENT_DB',[PLUS_INCOME_SQL]),identity:createReadOnlyD1(raw,'PLUS_IDENTITY_DB')}};
}

test('real SQL counts captures only, all channels, seconds/JST boundaries, refunds, probes and sandbox',async()=>{
  const f=fixture();
  f.add('paypal','PayPal');f.add('square','Square',{amount:2000});f.add('stripe','Stripe',{amount:3000});
  f.add('pending','PayPal',{pending:true});f.add('before','PayPal',{at:start-1});
  f.add('end','PayPal',{at:Date.parse(range.end)/1000});f.add('refund','PayPal',{refund:start+100});
  f.add('probe','PayPal',{probe:1});f.add('sandbox','Square',{env:'sandbox'});
  f.add('test-address','PayPal',{email:'cctest@nice.okinawa'});f.add('test-key','PayPal',{key:'internal:check'});
  const sources=await loadIncomeOrders(f.deps),report=summarizeIncome(sources,range);
  assert.deepEqual(report.total,{count:3,amount:6000});assert.equal(report.refunds,1);assert.equal(report.partial,false);
  assert.deepEqual(report.channels,{PayPal:{count:1,amount:1000},Square:{count:1,amount:2000},Stripe:{count:1,amount:3000}});
  assert.doesNotMatch(JSON.stringify(sources),/buyer@|actor-|order_id|ip_country|details/);
});

test('monthly details use provider email, local PayPal login email, and explicit missing fields',async()=>{
  const f=fixture();f.add('paypal','PayPal');f.add('square','Square');f.add('stripe','Stripe',{method:'alipay'});
  f.add('legacy','PayPal',{missingIdentity:true,missingCountry:true});
  const report=monthlyIncomeReport(await loadIncomeOrders(f.deps,{includeDetails:true}),range);
  assert.equal(report.rows.length,4);assert.equal(report.rows[0].email,'buyer@example.com');
  assert.equal(report.rows[0].product,'Plus 1个月');assert.equal(report.rows[0].location,'日本（JP）');
  assert.equal(report.rows[2].platform,'Stripe（支付宝）');
  assert.equal(report.rows[3].email,'未记录');assert.equal(report.rows[3].location,'未记录');
  assert.match(report.rows[3].note,/登录邮箱未记录/);
});

test('payment capability rejects INSERT, PRAGMA, unapproved SELECT, exec, batch and run before DB access',async()=>{
  let calls=0;
  const ro=createReadOnlyD1({prepare(){calls++;return {bind(){return {run(){assert.fail('write')}};}};}},'PLUS_LIVE_PAYMENT_DB',[PLUS_INCOME_SQL]);
  for(const sql of ['INSERT INTO pay_orders VALUES(1)','PRAGMA user_version=1','SELECT * FROM pay_orders',PLUS_INCOME_SQL+'; DELETE FROM pay_orders'])assert.throws(()=>ro.prepare(sql),/forbidden/);
  assert.equal(calls,0);assert.throws(()=>ro.exec('DELETE FROM pay_orders'),/forbidden/);assert.throws(()=>ro.batch([]),/forbidden/);
  assert.throws(()=>ro.prepare(PLUS_INCOME_SQL).run(),/forbidden/);
  assert.throws(()=>ro.prepare(PLUS_INCOME_SQL).bind().run(),/forbidden/);
});

test('source/identity failure is visible in daily report and blocks monthly export',async()=>{
  const f=fixture();f.add('paypal','PayPal');
  for(const replacement of [{plus:null},{identity:null},{identity:{prepare(){throw Error('private@example.com')}}}]) {
    const sources=await loadIncomeOrders({...f.deps,...replacement});
    assert.equal(sources[2].ok,false);assert.equal(sources[2].reason,'读取失败');
    assert.doesNotMatch(JSON.stringify(sources),/private@/);assert.throws(()=>monthlyIncomeReport(sources,range),/source_unavailable/);
  }
});

test('daily production wiring uses the scoped binding and keeps normalized identity private',async()=>{
  const f=fixture();f.add('paypal','PayPal');
  const report=await loadDailyIncome({BJT_KV:{list:async()=>({keys:[],list_complete:true})},PROGRESS_D1:f.deps.progress,PLUS_LIVE_PAYMENT_DB:f.raw,PLUS_IDENTITY_DB:f.raw},new Date(start*1000+86400000+3600000));
  assert.equal(report.sites[2].count,1);assert.equal(report.partial,false);assert.doesNotMatch(JSON.stringify(report),/buyer@/);
  const code=fs.readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
  assert.equal((code.match(/createReadOnlyD1\(env.PLUS_LIVE_PAYMENT_DB, 'PLUS_LIVE_PAYMENT_DB', \[PLUS_INCOME_SQL\]\)/g)||[]).length,2);
  const config=fs.readFileSync(new URL('../wrangler.toml',import.meta.url),'utf8');
  assert.equal((config.match(/binding = "PLUS_LIVE_PAYMENT_DB"/g)||[]).length,1);
  assert.match(config,/database_name = "plus-payment-live-v1"\ndatabase_id = "a1a946f2-32b2-45e8-9685-2d8ca2dfd40d"/);
});

test('monthly location evidence preserves disagreement and order identity; daily stays private',async()=>{
 const f=fixture();f.add('disagreement','PayPal',{ipCountry:'JP',buyerLocation:'overseas',basis:'ip',overseasRegion:'TW'});
 const r=monthlyIncomeReport(await loadIncomeOrders(f.deps,{includeDetails:true}),range).rows[0];
 assert.equal(r.orderId,'disagreement');assert.equal(r.currency,'JPY');assert.equal(r.location,'日本（JP）');assert.equal(r.ipCountry,'JP');assert.equal(r.buyerLocation,'overseas');assert.equal(r.overseasRegion,'TW');assert.equal(r.locationBasis,'ip');
 assert.doesNotMatch(JSON.stringify(await loadIncomeOrders(f.deps)),/disagreement|TW|overseas|details/);
});
