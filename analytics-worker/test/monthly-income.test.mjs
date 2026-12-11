import test from 'node:test';
import assert from 'node:assert/strict';
import {previousIncomeMonth,monthlyIncomeReport,monthlyIncomeMessage,runMonthlyIncome,MONTHLY_INCOME_ENABLED,loadMonthlyIncome} from '../src/monthly-income.js';
import {loadIncomeOrders} from '../src/income-brief.js';
import {sendMonthlyIncomeFailureAlert} from '../src/worker.js';
const range=previousIncomeMonth(new Date('2026-12-01T10:00:00Z'));
const order=(extra={})=>({site:'bjt（含 KISO）',channel:'PayPal',amount:1900,currency:'JPY',paid_at:'2026-11-05T12:00:00Z',refunded:false,details:{product:'课程',email:'buyer@example.test',location:'JP'},...extra});
const sources=(orders=[order()])=>[{site:'bjt（含 KISO）',ok:true,orders},{site:'Progress',ok:true,orders:[]},{site:'Plus',ok:false,reason:'暂未接入',orders:[]}];
const fixture=()=>monthlyIncomeReport(sources(),range);
function unzipStored(base64){
 const bytes=Buffer.from(base64,'base64'),out={};let p=0;
 while(bytes.readUInt32LE(p)===0x04034b50){const size=bytes.readUInt32LE(p+18),n=bytes.readUInt16LE(p+26),e=bytes.readUInt16LE(p+28);assert.equal(bytes.readUInt16LE(p+8),0);out[bytes.subarray(p+30,p+30+n).toString()]=bytes.subarray(p+30+n+e,p+30+n+e+size).toString();p+=30+n+e+size;}
 return out;
}
test('previous calendar month uses JST, January rollover and leap February',()=>{
 assert.deepEqual(range,{month:'2026-11',start:'2026-10-31T15:00:00.000Z',end:'2026-11-30T15:00:00.000Z'});
 assert.equal(previousIncomeMonth(new Date('2026-12-31T15:00:00Z')).month,'2026-12');
 assert.equal(previousIncomeMonth(new Date('2028-03-01T00:00:00Z')).start,'2028-01-31T15:00:00.000Z');
});
test('exact boundaries, refund/nonJPY exclusion, totals and missing fields',()=>{
 const r=monthlyIncomeReport(sources([order({paid_at:range.start}),order({paid_at:range.end}),order({refunded:true,refunded_at:range.start}),order({currency:'USD'}),order({details:{},amount:550,channel:'Stripe'})]),range);
 assert.equal(r.rows.length,2);assert.equal(r.summary.total.amount,2450);assert.equal(r.summary.refunds,1);assert.equal(r.summary.excludedCurrency,1);
 assert.equal(r.rows[1].email,'未记录');assert.match(r.rows[1].note,/IP或国家未记录/);
 assert.equal(r.summary.partial,true);
});
test('connected-source failure blocks export rather than silently omitting income',()=>{
 assert.throws(()=>monthlyIncomeReport([{site:'Progress',ok:false,reason:'读取失败',orders:[]}],range),/source_unavailable/);
});
test('details are opt-in; ordinary daily data cannot leak email/IP',async()=>{
 const deps={readBjtOrders:async()=>[{key:'paypal_order_meta:1',value:{order_id:'1',email:'ordinary@example.com',ip:'192.0.2.1',plan:'course',status:'captured',amount:100,currency:'JPY',captured_at:range.start}}],progress:{prepare:()=>({all:async()=>({results:[]})})}};
 const daily=JSON.stringify(await loadIncomeOrders(deps));assert.ok(!daily.includes('ordinary@example.com'));assert.ok(!daily.includes('192.0.2.1'));
 deps.plus={prepare:()=>({all:async()=>({results:[]})})};deps.identity={};
 const monthly=await loadMonthlyIncome(deps,new Date('2026-12-01T10:00:00Z'));assert.equal(monthly.rows[0].email,'ordinary@example.com');assert.equal(monthly.rows[0].location,'192.0.2.1');
});
test('xlsx is typed, formulas limited to total; hostile source text stays literal',()=>{
 const r=monthlyIncomeReport(sources([order({details:{product:'=HYPERLINK("https://evil.test")',email:'a&b@example.test',location:'<JP>'}})]),range);
 const m=monthlyIncomeMessage(r,'owner@example.test',{sample:true}),z=unzipStored(m.attachments[0].content),sheet=z['xl/worksheets/sheet1.xml'];
 assert.match(sheet,/<x:f>SUM\(C11:C11\)<\/x:f><x:v>1900/);assert.equal((sheet.match(/<x:f>/g)||[]).length,1);
 assert.match(sheet,/t="inlineStr"[\s\S]*=HYPERLINK/);assert.match(sheet,/a&amp;b@example.test/);assert.match(sheet,/&lt;JP&gt;/);
 assert.match(sheet,/<x:autoFilter ref="A10:H11"/);assert.match(sheet,/<x:pane ySplit="10"/);
 assert.equal(Object.keys(z).length,8);
});
test('empty month remains valid zero, not a circular total',()=>{
 const z=unzipStored(monthlyIncomeMessage(monthlyIncomeReport(sources([]),range),'owner@example.test',{sample:true}).attachments[0].content);
 assert.match(z['xl/worksheets/sheet1.xml'],/<x:f>0<\/x:f><x:v>0/);
});
test('test sends only owner; approved message uses accountant and owner cc',()=>{
 const sample=monthlyIncomeMessage(fixture(),'owner@example.test',{sample:true});assert.deepEqual(sample.to,['owner@example.test']);assert.equal(sample.cc,undefined);assert.match(sample.subject,/^\[TEST\] CATALINA JAPAN 收入明细 2026年11月$/);
 const live=monthlyIncomeMessage(fixture(),'owner@example.test');assert.deepEqual(live.to,['kreuzweiaya@gmail.com']);assert.deepEqual(live.cc,['owner@example.test']);
});
test('approved release is enabled; explicitly disabled gate performs no reads, writes or sends',async()=>{
 assert.equal(MONTHLY_INCOME_ENABLED,true);
 const r=await runMonthlyIncome({enabled:false,now:new Date('2026-12-01T10:00:00Z'),load:()=>assert.fail('read'),claim:()=>assert.fail('write'),send:()=>assert.fail('send')});assert.equal(r.reason,'awaiting_owner_review');
});
test('approved schedule checks first day in JST and preserves at-most-once claim',async()=>{
 let claims=new Set(),sent=0,marked=0;
 const deps={enabled:true,now:new Date('2026-11-30T15:00:00Z'),owner:'owner@example.test',load:async()=>fixture(),claim:async key=>{if(claims.has(key))return false;claims.add(key);return true;},send:async(m,key)=>{sent++;assert.equal(key,'monthly-income:2026-11');return {id:'test-id'};},markSent:async()=>{marked++;}};
 assert.equal((await runMonthlyIncome(deps)).sent,true);assert.equal((await runMonthlyIncome(deps)).reason,'already_claimed');assert.equal(sent,1);assert.equal(marked,1);
 assert.equal((await runMonthlyIncome({...deps,now:new Date('2026-12-01T15:00:00Z'),load:()=>assert.fail('nonfirst load')})).reason,'not_first_jst_day');
});
test('uncertain delivery is not automatically retried after claim',async()=>{
 let claimed=false,sends=0;
 const deps={enabled:true,now:new Date('2026-12-01T10:00:00Z'),owner:'owner@example.test',load:async()=>fixture(),claim:async()=>{if(claimed)return false;claimed=true;return true;},send:async()=>{sends++;throw Error('timeout');},markSent:()=>assert.fail('mark')};
 await assert.rejects(runMonthlyIncome(deps),/timeout/);assert.equal((await runMonthlyIncome(deps)).reason,'already_claimed');assert.equal(sends,1);
});

test('monthly failure notification goes only to owner, has JST month and no customer data',async()=>{
 const original=globalThis.fetch;let body,headers;
 globalThis.fetch=async(url,opts)=>{assert.equal(url,'https://api.resend.com/emails');body=JSON.parse(opts.body);headers=opts.headers;return Response.json({id:'alert-test'});};
 try{
  await sendMonthlyIncomeFailureAlert({RESEND_API_KEY:'test-key',ALERT_FROM_EMAIL:'test@example.test',ALERT_RECIPIENTS:'someone@example.test'},new Date('2026-11-30T15:00:00Z'));
  assert.deepEqual(body.to,['aboutokinawa@gmail.com']);assert.equal(body.cc,undefined);assert.equal(body.attachments,undefined);
  assert.match(body.subject,/2026-11$/);assert.equal(headers['Idempotency-Key'],'monthly-income-failure:2026-11');assert.match(body.text,/不要直接重发/);
 }finally{globalThis.fetch=original;}
});
