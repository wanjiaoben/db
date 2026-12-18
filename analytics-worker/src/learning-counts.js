// HB-920: aggregate-only yesterday counts through the existing read-only bindings.
import { growthWindows } from './growth-brief.js';
import { testOrder, dedupeBjt } from './income-brief.js';

export const PLUS_ORDER_COUNTS_SQL = `SELECT o.id AS order_id,o.actor,o.command_key,o.created_at,
  json_extract(o.snapshot,'$.product_id') AS product_type,c.at AS paid_seconds,
  CASE WHEN o.command_key LIKE 'stripe:%' AND s.order_id IS NOT NULL THEN 'Stripe'
    WHEN q.order_id IS NOT NULL THEN 'Square' WHEN p.order_id IS NOT NULL THEN 'PayPal' END AS channel,
  s.environment AS stripe_environment,q.environment AS square_environment,
  CASE WHEN o.command_key LIKE 'stripe:%' THEN s.buyer_email ELSE q.buyer_email END AS email
  FROM pay_orders o LEFT JOIN pay_captures c ON c.order_id=o.id
  LEFT JOIN pay_stripe_orders s ON s.order_id=o.id
  LEFT JOIN pay_square_orders q ON q.order_id=o.id
  LEFT JOIN pay_paypal_orders p ON p.order_id=o.id
  WHERE (o.created_at >= ? AND o.created_at < ?) OR (c.at >= ? AND c.at < ?)`;
export const EXAMS_FIRST_TOUCH_SQL = `SELECT
  COALESCE(SUM(CASE WHEN landing IN ('/bjt/trial','/bjt/trial/','/bjt/trial/index.html') THEN 1 ELSE 0 END),0) AS trial,
  COALESCE(SUM(CASE WHEN landing IN ('/bjt/purchase','/bjt/purchase/','/bjt/purchase/index.html') THEN 1 ELSE 0 END),0) AS shop,
  COALESCE(SUM(CASE WHEN landing IN ('/login','/login/','/login/index.html') THEN 1 ELSE 0 END),0) AS login
  FROM insight_visits WHERE first_at >= ? AND first_at < ?`;
const unavailable = () => ({ ok:false,created:null,paid:null });
async function select(db,sql,params) {
  if (!db) throw Error('source_missing');
  const result=await db.prepare(sql).bind(...params).all();
  if(result.success===false || !Array.isArray(result.results)) throw Error('source_unavailable');
  return result.results;
}
export async function loadLearningCounts({readBjtOrders,plus,identity,insights},now=new Date()) {
  const range=growthWindows(now).day,start=Date.parse(range.start)/1000,end=Date.parse(range.end)/1000;
  const within=t=>t>=start&&t<end;
  const bjt=async()=>{
    try {
      const rows=dedupeBjt(await readBjtOrders());let created=0,paid=0;
      for(const row of rows) {
        const at=Date.parse(row.created_at)/1000;
        if(!Number.isFinite(at))throw Error('order_date_missing');
        if(within(at))created++;
        // Capture is a completed payment event even if it was later refunded.
        if(['paid','captured','completed','refunded','partially_refunded','partially-refunded'].includes(String(row.status).toLowerCase())) {
          const captured=Date.parse(row.captured_at || row.paid_at)/1000;
          if(!Number.isFinite(captured))throw Error('capture_date_missing');
          if(within(captured))paid++;
        }
      }
      return {ok:true,created,paid};
    }catch{return unavailable();}
  };
  const plusOrders=async()=>{
    try {
      if(!identity)throw Error('identity_missing');
      const rows=await select(plus,PLUS_ORDER_COUNTS_SQL,[start,end,start,end]),actors=[...new Set(rows.map(r=>r.actor))],accounts=new Map();
      for(let i=0;i<actors.length;i+=80) {
        const group=actors.slice(i,i+80);
        for(const a of await select(identity,`SELECT p.actor,p.probe,a.email FROM plus_subjects p LEFT JOIN plus_email_accounts a ON a.actor=p.actor WHERE p.actor IN (${group.map(()=>'?').join(',')})`,group)) accounts.set(a.actor,a);
      }
      let created=0,paid=0;const seen=new Set();
      for(const row of rows) {
        const a=accounts.get(row.actor);
        if(Number(a?.probe)===1 || testOrder(row,row.command_key) || testOrder({email:a?.email},row.actor))continue;
        if((row.channel==='Stripe'&&row.stripe_environment!=='live')||(row.channel==='Square'&&row.square_environment!=='live'))continue;
        if(!row.order_id||!Number.isSafeInteger(row.created_at)||row.created_at<=0)throw Error('order_date_missing');
        if(seen.has(row.order_id))continue;seen.add(row.order_id);
        if(within(row.created_at))created++;
        if(row.paid_seconds!=null) {
          if(!Number.isSafeInteger(row.paid_seconds)||row.paid_seconds<=0)throw Error('capture_date_missing');
          if(within(row.paid_seconds))paid++;
        }
      }
      return {ok:true,created,paid};
    }catch{return unavailable();}
  };
  const exams=async()=>{
    try {
      const [row]=await select(insights,EXAMS_FIRST_TOUCH_SQL,[start,end]);
      if(!row||!['trial','shop','login'].every(k=>Number.isSafeInteger(row[k])&&row[k]>=0))throw Error('first_touch_missing');
      return {ok:true,trial:row.trial,shop:row.shop,login:row.login};
    }catch{return {ok:false,trial:null,shop:null,login:null};}
  };
  const [old,paid,visits]=await Promise.all([bjt(),plusOrders(),exams()]);
  return {range,bjt:old,plus:paid,exams:visits};
}
export function learningOrderLine(counts) {
  const bjt=counts?.bjt,plus=counts?.plus;
  const good=[bjt,plus].filter(x=>x?.ok);
  if(!good.length)return '下单没读到，付成没读到（旧站没读到；Plus 没读到）';
  const numbers=`下单 ${good.reduce((n,x)=>n+x.created,0)} 张，付成 ${good.reduce((n,x)=>n+x.paid,0)} 张`;
  return numbers+(good.length===2?'':bjt?.ok?'（仅旧站；Plus 没读到）':'（仅 Plus；旧站没读到）');
}
export function examsFirstTouchLine(counts) {
  const visits=counts?.exams;
  const value=k=>visits?.ok?visits[k]+' 人':'没读到';
  return `exams 首触：免费试做 ${value('trial')}，小卖部 ${value('shop')}，登录页 ${value('login')}（和 bjt 有重复）`;
}
