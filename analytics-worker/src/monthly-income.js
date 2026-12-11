import {loadIncomeOrders,summarizeIncome} from './income-brief.js';
import {monthlyXlsx} from './monthly-xlsx.js';

// Wan approved the delivered November test attachment in chat on 2026-12-11 (HB-779).
export const MONTHLY_INCOME_ENABLED = true;
export const ACCOUNTANT_RECIPIENT = 'kreuzweiaya@gmail.com';
export const MONTHLY_BODY = '附件是上月各付款渠道的收入明细，请查收。';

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
      return {paid_at:r.paid_at,product:String(d.product||'未记录'),amount:r.amount,channel:r.channel,site:r.site,email:String(d.email||'未记录'),location:String(d.location||'未记录'),note:missing.join('；')};
    });
  return {range,summary,rows};
}

export async function loadMonthlyIncome(deps, now=new Date()) {
  return monthlyIncomeReport(await loadIncomeOrders(deps,{includeDetails:true}),previousIncomeMonth(now));
}

export function monthlyIncomeMessage(report,owner,{sample=false}={}) {
  const [year,month]=report.range.month.split('-');
  const bytes=monthlyXlsx(report);
  let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);
  return {
    to:sample?[owner]:[ACCOUNTANT_RECIPIENT],
    ...(sample?{}:{cc:[owner]}),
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
