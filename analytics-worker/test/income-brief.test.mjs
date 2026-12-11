import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { incomeDayRange, loadIncomeOrders, summarizeIncome, renderIncomeBrief, prependIncomeBrief } from '../src/income-brief.js';
import { loadDailyIncome, createReadOnlyD1 } from '../src/worker.js';

const now = new Date('2026-12-11T10:00:00Z');
const order = (id, extra = {}) => ({key: `paypal_order_meta:${id}`, value: {order_id: id, status: 'captured', amount: 8600, currency: 'JPY', captured_at: '2026-12-10T15:00:00Z', ...extra}});
function progressDb(rows = []) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE orders(order_id TEXT,email TEXT,plan TEXT,amount INTEGER,currency TEXT,status TEXT,paypal_env TEXT,payment_provider TEXT,paid_at TEXT,updated_at TEXT)');
  for (const row of rows) db.prepare('INSERT INTO orders VALUES(?,?,?,?,?,?,?,?,?,?)').run(row.order_id || 'p1', row.email || 'buyer@example.com', 'plan', row.amount ?? 3900, 'JPY', row.status || 'paid', row.paypal_env || 'stripe-live', row.payment_provider || 'stripe', row.paid_at || '2026-12-11T01:00:00Z', row.updated_at || '2026-12-11T02:00:00Z');
  return createReadOnlyD1({prepare(sql) {return {async all() {return {success: true, results: db.prepare(sql).all()};}};}});
}

test('JST boundary, payment date, refund precedence, currencies, and channel/site totals', async () => {
  assert.deepEqual(incomeDayRange(now), {date: '2026-12-11',start: '2026-12-10T15:00:00.000Z',end:'2026-12-11T10:00:00.000Z'});
  const bjt = [
    order('keep'), order('keep'),
    order('yesterday', {captured_at: '2026-12-10T14:59:59Z'}),
    order('future', {captured_at: now.toISOString()}),
    order('created-today', {created_at: '2026-12-11T01:00:00Z',captured_at:'2026-12-09T01:00:00Z'}),
    order('refund'), order('refund', {status:'refunded',updated_at:'2026-12-11T02:00:00Z'}),
    order('cctest-1'), order('test-email', {email:'person@example.invalid'}),
    order('dollars',{amount:10.99,currency:'USD'})
  ];
  const sources = await loadIncomeOrders({readBjtOrders: async () => bjt,progress:progressDb([
    {}, {order_id:'p2',payment_provider:'paypal',paypal_env:'live',amount:1000},
    {order_id:'p3',paypal_env:'sandbox'}, {order_id:'p4',email:'cctest@nice.okinawa'},
    {order_id:'p5',status:'pending'}, {order_id:'p6',status:'refunded'}
  ])});
  const report = summarizeIncome(sources,incomeDayRange(now));
  assert.deepEqual(report.total,{count:3,amount:13500});
  assert.deepEqual(report.channels.PayPal,{count:2,amount:9600});
  assert.deepEqual(report.channels.Stripe,{count:1,amount:3900});
  assert.deepEqual(report.channels.Square,{count:0,amount:0});
  assert.equal(report.refunds,2);
  assert.equal(report.excludedCurrency,1);
  assert.equal(report.partial,true);
  assert.doesNotMatch(JSON.stringify(sources)+JSON.stringify(report), /buyer@example|cctest@|paypal_order_meta/);
  const rendered=renderIncomeBrief(report);
  assert.match(rendered.text,/13,500 日元/);
  assert.match(rendered.text,/Plus 暂未接入/);
  assert.match(rendered.text,/已接入来源合计/);
});

test('source failures never masquerade as zero income or leak raw errors', async () => {
  const sources=await loadIncomeOrders({readBjtOrders:async()=>{throw Error('secret@example.com 1.2.3.4');},progress:null});
  const report=summarizeIncome(sources,incomeDayRange(now));
  assert.equal(report.sites.filter(s=>s.ok).length,0);
  const {text}=renderIncomeBrief(report);
  assert.match(text,/bjt（含 KISO） 读取失败/);
  assert.doesNotMatch(text,/今天没有新收入|secret@example|1\.2\.3\.4/);
});

test('ordinary buyer emails containing probe/demo/internal are not test orders', async () => {
  const emails=['probert@example.com','democracy@example.com','internal-sales@example.com'];
  const report=summarizeIncome(await loadIncomeOrders({
    readBjtOrders:async()=>emails.map((email,i)=>order('real-'+i,{email})),
    progress:progressDb(emails.map((email,i)=>({order_id:'p'+i,email})))
  }),incomeDayRange(now));
  assert.equal(report.sites[0].count,3);assert.equal(report.sites[1].count,3);
});

test('malformed JPY in one source cannot stop the other source or the existing mail',async()=>{
  const report=summarizeIncome(await loadIncomeOrders({
    readBjtOrders:async()=>[order('fraction',{amount:1.5})],progress:progressDb([{}])
  }),incomeDayRange(now));
  assert.equal(report.sites[0].ok,false);assert.equal(report.sites[1].ok,true);
  assert.deepEqual(report.total,{count:1,amount:3900});
  const old={text:'original visitor/member report',html:'<main>original visitor/member report</main>'};
  assert.ok(prependIncomeBrief(old,report).text.endsWith(old.text));
});

test('failed KV record or incomplete pagination makes the entire BJT source unavailable',async()=>{
  for(const kv of [
    {list:async()=>({keys:[{name:'paypal_order_meta:x'}],list_complete:true}),get:async()=>null},
    {list:async()=>({keys:[],list_complete:false}),get:async()=>null}
  ]) {
    const report=await loadDailyIncome({BJT_KV:kv,PROGRESS_D1:progressDb()},now);
    assert.equal(report.sites[0].ok,false);
  }
});

test('refund before paid duplicate wins; no creation-date fallback for missing payment time',async()=>{
  const deps={readBjtOrders:async()=>[order('x',{status:'refunded',updated_at:'2026-12-11T02:00:00Z'}),order('x')],progress:progressDb()};
  let report=summarizeIncome(await loadIncomeOrders(deps),incomeDayRange(now));
  assert.equal(report.total.count,0);assert.equal(report.refunds,1);
  deps.readBjtOrders=async()=>[order('x',{refunded_amount:100,updated_at:'2026-12-11T01:00:00Z'}),order('x',{updated_at:'2026-12-11T02:00:00Z'})];
  report=summarizeIncome(await loadIncomeOrders(deps),incomeDayRange(now));
  assert.equal(report.total.count,0);assert.equal(report.refunds,1);
  deps.readBjtOrders=async()=>[order('x',{captured_at:null,created_at:'2026-12-11T02:00:00Z'})];
  report=summarizeIncome(await loadIncomeOrders(deps),incomeDayRange(now));
  assert.equal(report.sites[0].ok,false);
});

test('income prepends both formats and preserves every previous mail section byte for byte',async()=>{
  const report=summarizeIncome(await loadIncomeOrders({readBjtOrders:async()=>[],progress:progressDb()}),incomeDayRange(now));
  const old={text:'existing visitor and member sections',html:'<html lang="zh-Hans"><body><main style="max-width:600px"><h1>Existing</h1></main></body></html>'};
  const added=prependIncomeBrief(old,report),section=renderIncomeBrief(report);
  assert.equal(added.text,section.text+'\n\n'+old.text);
  assert.equal(added.html.replace(section.html,''),old.html);
  assert.match(added.text,/今天没有新收入（仅已接入且读取成功的来源）/);
  assert.deepEqual(prependIncomeBrief(old,null),old);
});
