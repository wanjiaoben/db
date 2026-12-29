import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { renderYesterdayBrief } from '../src/yesterday-brief.js';
import { loadIncomeBrief, incomeDayRange, loadIncomeOrders, summarizeIncome, renderIncomeBrief, prependIncomeBrief } from '../src/income-brief.js';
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
  assert.match(rendered.text,/Plus 读取失败/);
  assert.match(rendered.text,/已接入来源合计/);
});

test('source failures never masquerade as zero income or leak raw errors', async () => {
  const sources=await loadIncomeOrders({readBjtOrders:async()=>{throw Error('secret@example.com 1.2.3.4');},progress:null});
  const report=summarizeIncome(sources,incomeDayRange(now));
  assert.equal(report.sites.filter(s=>s.ok).length,0);
  const {text}=renderIncomeBrief(report);
  assert.match(text,/bjt（含 KISO） 读取失败/);
  assert.doesNotMatch(text,/昨天没有新收入|secret@example|1\.2\.3\.4/);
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
  assert.match(added.text,/昨天没有新收入（仅已接入且读取成功的来源）/);
  assert.deepEqual(prependIncomeBrief(old,null),old);
});

test('late payments, previous-day orders and Progress share one income total in both formats', async () => {
  const at = (id, stamp, extra) => order(id, { captured_at: stamp + '+09:00', ...extra });
  let reads = 0;
  const income = await loadIncomeBrief({
    readBjtOrders: async () => {
      reads++;
      return [
        at('before','2026-12-31T23:59:59'), at('first','2027-01-01T00:00:00'),
        at('late','2027-01-01T23:59:59',{created_at:'2026-12-30T00:00:00Z'}),
        at('refund','2027-01-01T21:00:00',{status:'refunded',refunded_at:'2027-01-01T21:30:00+09:00'}),
        at('cctest-late','2027-01-01T22:01:00'), at('next','2027-01-02T00:00:00'),
        at('before-cut','2027-01-02T18:59:59'), at('cut','2027-01-02T19:00:00')
      ];
    },
    progress: progressDb([{paid_at:'2027-01-01T19:34:00+09:00'}]),
    plus: {prepare:()=>({all:async()=>({results:[]})})}, identity:{}
  }, new Date('2027-01-02T21:00:00+09:00'));
  assert.equal(reads,1);
  assert.deepEqual(income.total,{count:3,amount:21100});
  assert.deepEqual(income.today.total,{count:2,amount:17200});
  assert.equal(income.refunds,1);
  const body = prependIncomeBrief(renderYesterdayBrief({
    date:'2027-01-01',sites:[],fresh:[],weekSites:[],income,
    learningCounts:{bjt:{ok:true,created:1},plus:{ok:true,created:0}}
  }),income);
  for(const part of [body.text,body.html]){
    assert.match(part,/昨天的收入/);
    assert.match(part,/2027-01-01（日本时间，00:00 至 24:00）/);
    assert.match(part,/合计：3 笔，21,100 日元/);
    assert.match(part,/下单 1 张，付成 3 张/);
    assert.match(part,/今天到 19 点：2 笔，17,200 日元/);
  }
});

test('unavailable income never reports a paid count or a false zero, even with orders',async()=>{
  const income=await loadIncomeBrief({},now);
  const body=prependIncomeBrief(renderYesterdayBrief({
    date:'2026-12-10',sites:[],fresh:[],weekSites:[],income,
    learningCounts:{bjt:{ok:true,created:2},plus:{ok:true,created:1}}
  }),income);
  assert.match(body.text,/下单 3 张，付成没读到/);
  assert.match(body.text,/今天到 19 点：没读到/);
  assert.doesNotMatch(body.text,/合计：0 笔|付成 0 张/);
});
