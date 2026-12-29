import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createReadOnlyD1} from '../src/worker.js';
import {loadLearningCounts,learningOrderLine,examsFirstTouchLine,PLUS_ORDER_COUNTS_SQL} from '../src/learning-counts.js';
import {renderYesterdayBrief} from '../src/yesterday-brief.js';
const now=new Date('2026-12-18T10:00:00Z'),start=Date.parse('2026-12-16T15:00:00Z')/1000,end=start+86400;
const income=count=>({sites:[{ok:true}],total:{count}});
const iso=t=>new Date(t*1000).toISOString();
function fixture() {
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE pay_orders(id TEXT PRIMARY KEY,actor TEXT,command_key TEXT,created_at INTEGER,snapshot TEXT);
 CREATE TABLE pay_captures(order_id TEXT PRIMARY KEY,at INTEGER);
 CREATE TABLE pay_stripe_orders(order_id TEXT PRIMARY KEY,environment TEXT,buyer_email TEXT);
 CREATE TABLE pay_square_orders(order_id TEXT PRIMARY KEY,environment TEXT,buyer_email TEXT);
 CREATE TABLE pay_paypal_orders(order_id TEXT PRIMARY KEY);
 CREATE TABLE plus_subjects(actor TEXT PRIMARY KEY,probe INTEGER);
 CREATE TABLE plus_email_accounts(actor TEXT PRIMARY KEY,email TEXT);
 CREATE TABLE insight_visits(visitor TEXT PRIMARY KEY,first_at INTEGER,landing TEXT);`);
 const raw={prepare(sql){const q=db.prepare(sql);let args=[];const s={bind(...p){args=p;return s;},async all(){return {results:q.all(...args)}}};return s;}};
 const old=[];
 const add=(id,{channel='PayPal',created=start,paid=null,probe=0,email='buyer@example.com',env='live',product='plus_1m'}={})=>{
  db.prepare('INSERT INTO pay_orders VALUES(?,?,?,?,?)').run(id,'actor-'+id,channel==='Stripe'?'stripe:live:'+id:'live:'+id,created,JSON.stringify({product_id:product}));
  db.prepare('INSERT INTO plus_subjects VALUES(?,?)').run('actor-'+id,probe);db.prepare('INSERT INTO plus_email_accounts VALUES(?,?)').run('actor-'+id,email);
  if(channel==='PayPal')db.prepare('INSERT INTO pay_paypal_orders VALUES(?)').run(id);
  else db.prepare(`INSERT INTO pay_${channel.toLowerCase()}_orders VALUES(?,?,?)`).run(id,env,email);
  if(paid!==null)db.prepare('INSERT INTO pay_captures VALUES(?,?)').run(id,paid);
 };
 const bjt=(id,{created=start,paid=null,email='buyer@example.com',status=paid?'captured':'pending',plan='3d'}={})=>old.push({key:'paypal_order_meta:'+id,value:{order_id:id,created_at:iso(created),captured_at:paid&&iso(paid),email,status,plan,amount:1900,currency:'JPY'}});
 return {db,raw,add,bjt,old,deps:{readBjtOrders:async()=>old,plus:createReadOnlyD1(raw,'PLUS_LIVE_PAYMENT_DB',[PLUS_ORDER_COUNTS_SQL]),identity:createReadOnlyD1(raw,'identity'),insights:createReadOnlyD1(raw,'insights')}};
}
test('yesterday JST: separate creation/capture dates, dedupe, pending, test/probe/nonlive exclusion',async()=>{
 const f=fixture();
 f.add('created',{paid:end});f.add('old-paid',{created:start-1,paid:start});f.add('end',{created:end,paid:end});f.add('pending',{channel:'Stripe'});
 f.add('sandbox',{channel:'Square',env:'sandbox',paid:start});f.add('probe',{probe:1,paid:start});f.add('test',{email:'cctest@nice.okinawa',paid:start});
 f.bjt('pending');f.bjt('old-paid',{created:start-1,paid:start});f.bjt('refunded',{paid:start,status:'refunded'});f.bjt('end',{created:end,paid:end});
 f.bjt('exam-product',{plan:'test_10d',paid:start});f.bjt('test',{email:'probe@test.invalid',paid:start});f.old.push(f.old[0]);
 const r=await loadLearningCounts(f.deps,now);
 assert.deepEqual(r.bjt,{ok:true,created:3});assert.deepEqual(r.plus,{ok:true,created:2});
 assert.equal(learningOrderLine(r,income(2)),'下单 5 张，付成 2 张');assert.deepEqual(r.range,{start:iso(start),end:iso(end)});
 assert.doesNotMatch(JSON.stringify(r),/buyer@|actor-|order_id|email|cctest|ip/);
});
test('first touches only, all three routes and boundaries; no addition to visitor total',async()=>{
 const f=fixture();for(const [id,t,p]of[['a',start,'/bjt/trial/'],['b',end-1,'/bjt/purchase/'],['c',start,'/login'],['d',end,'/login'],['e',start-1,'/login'],['f',start,'/']])f.db.prepare('INSERT INTO insight_visits VALUES(?,?,?)').run(id,t,p);
 const r=await loadLearningCounts(f.deps,now);assert.deepEqual(r.exams,{ok:true,trial:1,shop:1,login:1});
 assert.equal(examsFirstTouchLine(r),'exams 首触：免费试做 1 人，小卖部 1 人，登录页 1 人（和 bjt 有重复）');
 const text=renderYesterdayBrief({date:'2026-12-17',sites:[],fresh:[],weekSites:[],learningCounts:r,income:income(0)}).text;assert.match(text,/0 人来访/);assert.match(text,/下单 0 张，付成 0 张/);
});
test('source failures stay explicit and independent, never false zeros or exception identities',async()=>{
 const f=fixture();f.bjt('one',{paid:start});
 for(const fail of [{plus:null},{identity:null},{plus:{prepare(){throw Error('buyer@example.com')}}}]) {
  const r=await loadLearningCounts({...f.deps,...fail},now);assert.equal(learningOrderLine(r,income(1)),'下单 1 张（仅旧站；Plus 没读到），付成 1 张');assert.equal(r.exams.ok,true);assert.doesNotMatch(JSON.stringify(r),/buyer@/);
 }
 const old=await loadLearningCounts({...f.deps,readBjtOrders:async()=>{throw Error('failure')}},now);assert.equal(learningOrderLine(old,income(0)),'下单 0 张（仅 Plus；旧站没读到），付成 0 张');
 const visits=await loadLearningCounts({...f.deps,insights:null},now);assert.equal(visits.bjt.ok,true);assert.match(examsFirstTouchLine(visits),/免费试做 没读到，小卖部 没读到，登录页 没读到/);
 assert.match(learningOrderLine(),/下单没读到.*，付成没读到/);
});
test('legitimate no orders is zero; malformed source results are unavailable',async()=>{
 const f=fixture();const r=await loadLearningCounts(f.deps,now);assert.equal(learningOrderLine(r,income(0)),'下单 0 张，付成 0 张');
 const bad={prepare:()=>({bind:()=>({all:async()=>({success:false,results:[]})})})};
 const fail=await loadLearningCounts({...f.deps,plus:bad,insights:bad},now);assert.equal(fail.plus.ok,false);assert.equal(fail.exams.ok,false);
});
test('fixed payment SQL and read-only wrappers refuse arbitrary queries and every write capability',()=>{
 let calls=0;const raw={prepare(){calls++;return {bind(){return this;},all(){return {results:[]}}}}};const ro=createReadOnlyD1(raw,'payment',[PLUS_ORDER_COUNTS_SQL]);
 for(const sql of ['SELECT * FROM pay_orders','UPDATE pay_orders SET id=1',PLUS_ORDER_COUNTS_SQL+'; DELETE FROM pay_orders'])assert.throws(()=>ro.prepare(sql),/forbidden/);
 assert.equal(calls,0);assert.throws(()=>ro.exec('DELETE FROM pay_orders'),/forbidden/);assert.throws(()=>ro.batch([]),/forbidden/);assert.throws(()=>ro.prepare(PLUS_ORDER_COUNTS_SQL).run(),/forbidden/);assert.throws(()=>ro.prepare(PLUS_ORDER_COUNTS_SQL).bind(1,2,1,2).run(),/forbidden/);
 const source=fs.readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');assert.match(source,/createReadOnlyD1\(env.PLUS_LIVE_PAYMENT_DB, 'PLUS_LIVE_PAYMENT_DB', \[PLUS_ORDER_COUNTS_SQL\]\)/);
});
