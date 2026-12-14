import {loadIncomeOrders,summarizeIncome} from './income-brief.js';
import {monthlyXlsx} from './monthly-xlsx.js';

// Wan approved the delivered November test attachment in chat on 2026-12-11 (HB-779).
export const MONTHLY_INCOME_ENABLED = true;
// Muse-1213-42: Wan stopped accountant delivery on 2026-12-13.
export const MONTHLY_MISSING_SOURCES = '没查成（不代表零收入）：Amazon KDP、知识星球、银行转账/微信支付宝线下无明细接入；Stripe连接器未连接（站内Stripe订单已含在系统月报口径内）。';
export const MONTHLY_BODY = '附件是上月已接入各平台、各产品收入及所在地依据明细，仅发给你本人。\n\n'+MONTHLY_MISSING_SOURCES;
export const monthlyIncomeDelivery = owner => ({to:[owner]});

export function incomeBusiness(site) {
  const key=String(site||'').trim().toLowerCase();
  const groups={
    '学习':['bjt','bjt 旧站','bjt（含 kiso）','kiso','progress','plus','exams plus','exams','training'],
    '旅游':['fishing','activity','rental','snorkel','golf','nice.okinawa'],
    '二手车':['japanusedcars']
  };
  for(const [name,sites] of Object.entries(groups))if(sites.includes(key))return name;
  return '未分类';
}

// Display aliases only, verified against the existing BJT product catalogue.
// Unknown codes and existing human-readable snapshot titles remain unchanged.
const bjtProductNames={
  '24h':'BJT Pro 24小时','1w':'BJT Pro 7天','3d':'BJT Pro 3天','10d':'BJT Pro 10天',
  '1m':'BJT Pro 1个月','3m':'BJT Pro 3个月',
  test_10d:'刷题 10天（Study + MOGI）',test_30d:'刷题 30天（Study + MOGI）',
  kiso_30d:'KISO Basic 30天',score_check_80:'BJT 测分 80题',video_course:'BJT 提分班视频课（25讲）'
};
export function incomeProductName(product,site) {
  const original=String(product||'未记录');
  if(!['bjt','bjt 旧站','bjt（含 kiso）','kiso'].includes(String(site).toLowerCase()))return original;
  const code=original.replace(/^(套餐|服务|单品)：/,'').replace(/^.*（(24h|1w|3d|10d|1m|3m)）$/,'$1');
  return bjtProductNames[code]||original;
}
export function incomePaymentPlatform(channel,method) {
  if(channel!=='Stripe')return channel;
  const name={alipay:'支付宝',wechat_pay:'微信'}[String(method||'').toLowerCase()];
  return name?`Stripe（${name}）`:'Stripe';
}
export function monthlyIncomeGroups(rows) {
  const group=key=>{
    const totals=new Map();
    for(const row of rows){const name=row[key];const t=totals.get(name)||{name,count:0,amount:0};t.count++;t.amount+=row.amount;totals.set(name,t);}
    return [...totals.values()];
  };
  return {businesses:group('business'),platforms:group('platform')};
}

export function previousIncomeMonth(now = new Date()) {
  const jst = new Date(now.getTime()+9*3600000);
  const end = Date.UTC(jst.getUTCFullYear(),jst.getUTCMonth(),1)-9*3600000;
  const start = Date.UTC(jst.getUTCFullYear(),jst.getUTCMonth()-1,1)-9*3600000;
  const month = new Date(start+9*3600000).toISOString().slice(0,7);
  return {month,start:new Date(start).toISOString(),end:new Date(end).toISOString()};
}

export function monthlyIncomeReport(sources, range) {
  // Never send a seemingly complete financial export when a connected source failed.
  if (sources.some(s=>!s.ok && s.reason!=='暂未接入')) throw Error('monthly_income_source_unavailable');
  const summary = summarizeIncome(sources,range);
  const rows = sources.flatMap(s=>s.ok?s.orders:[]).filter(r=>!r.refunded && r.currency==='JPY' && Date.parse(r.paid_at)>=Date.parse(range.start) && Date.parse(r.paid_at)<Date.parse(range.end))
    .sort((a,b)=>Date.parse(a.paid_at)-Date.parse(b.paid_at)).map(r=>{
      const d=r.details||{},missing=[];
      if(!d.product)missing.push('购买内容未记录');
      if(!d.email)missing.push('登录邮箱未记录');
      if(!d.location)missing.push('IP或国家未记录');
      return {paid_at:r.paid_at,product:incomeProductName(d.product,r.site),amount:r.amount,currency:r.currency,channel:r.channel,platform:incomePaymentPlatform(r.channel,d.paymentMethod),business:incomeBusiness(r.site),site:r.site,email:String(d.email||'未记录'),location:String(d.location||'未记录'),note:missing.join('；'),
        orderId:String(d.orderId||'未记录'),locationBasis:String(d.locationBasis||'未记录'),ipCountry:String(d.ipCountry||'未记录'),buyerLocation:String(d.buyerLocation||'未记录'),overseasRegion:String(d.overseasRegion||'未记录')};
    });
  return {range,summary,rows,groups:monthlyIncomeGroups(rows)};
}

export async function loadMonthlyIncome(deps, now=new Date()) {
  return monthlyIncomeReport(await loadIncomeOrders(deps,{includeDetails:true}),previousIncomeMonth(now));
}

export function monthlyIncomeMessage(report,owner,{sample=false}={}) {
  const [year,month]=report.range.month.split('-');
  const bytes=monthlyXlsx(report);
  let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);
  return {
    ...monthlyIncomeDelivery(owner),
    subject:`${sample?'[TEST] ':''}CATALINA JAPAN 收入明细 ${year}年${Number(month)}月`,
    text:MONTHLY_BODY,
    attachments:[{filename:`CATALINA-JAPAN-income-${report.range.month}.xlsx`,content:btoa(binary)}]
  };
}

export async function runMonthlyIncome({enabled=MONTHLY_INCOME_ENABLED,now=new Date(),owner,load,claim,send,markSent}) {
  if(!enabled)return {sent:false,reason:'awaiting_owner_review'};
  if(new Date(now.getTime()+9*3600000).getUTCDate()!==1)return {sent:false,reason:'not_first_jst_day'};
  const range=previousIncomeMonth(now),key=`monthly-income:${range.month}`;
  const report=await load();
  const message=monthlyIncomeMessage(report,owner);
  if(!await claim(key))return {sent:false,reason:'already_claimed',key};
  // Once claimed, uncertain delivery stays blocked. Do not automatically resend after 24h.
  const receipt=await send(message,key);
  await markSent(key,message.subject);
  return {sent:true,key,id:receipt.id,count:report.summary.total.count,amount:report.summary.total.amount};
}
