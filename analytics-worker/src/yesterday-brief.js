// HB-503: sample-only composer. The existing scheduled sender remains unchanged.
import { acquisitionChannel, growthWindows } from './growth-brief.js';
const DAY = 86400000;
const clean = v => String(v ?? '').replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '***').replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '***').replace(/[\x00-\x1f]/g, ' ').slice(0, 180);
const esc = v => clean(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const site = v => String(v || '').replace(/^https?:\/\//,'').replace(/\/$/,'').replace(/\.nice\.okinawa$/,'');
const path = v => {try {return new URL(v || '/', 'https://invalid.local').pathname;} catch {return '/';}};
const key = (s,p) => site(s)+'|'+path(p);
const shift = (d,n) => new Date(Date.parse(d+'T00:00:00Z')+n*DAY).toISOString().slice(0,10);
const names = {'what-is-bjt':'BJT介绍页','free-practice':'免费练习页','how-to-prepare':'备考方法页','bjt-vs-jlpt':'BJT与JLPT比较页','fishing-seasons':'钓鱼季节页','okinawa-fishing-packages':'钓鱼套餐页','night-fishing':'夜钓页','hokkaido':'北海道滑雪页','shops':'球具商店页','short-course':'短洞球场页','pricing':'费用说明页','trial':'免费体验页','contact':'联系页','ireland':'爱尔兰进口页','faq':'常见问题页','auction-sheet':'拍卖单说明页','when-to-book':'预约时间说明页'};
export function chinesePageName(value) {
  const parts=path(value).split('/').filter(Boolean), locales={en:'英文',ja:'日文','zh-tw':'繁体','zh-hant':'繁体','zh-hans':'简体',zh:'中文',ko:'韩文',th:'泰文'};
  const exact={'/patto/bjt/pro/':'PATTO学习页','/guide/bjt-score-eye-exam/':'BJT测分说明页','/pro':'学习中心','/pro/':'学习中心','/pro/buy/':'学习套餐购买页','/zh/first-week/':'中文第一周学习指南','/health-check/zh/':'中文健康确认页','/hong-kong/':'香港进口说明页'};
  if(exact[path(value)])return exact[path(value)];
  const locale=locales[(parts[0]||'').toLowerCase()]||'';
  if(locale)parts.shift();
  const leaf=(parts.at(-1)||'').replace(/\.html$/,'');
  return locale+(!leaf||leaf==='index'?'首页':names[leaf]||(parts.includes('trip-reports')?'出海记录页':parts.includes('news')?'新闻页':'内容页'));
}
function source(e) {
  const ref=String(e.referrer_host||'').trim().toLowerCase();
  if(/^(?:https?:\/\/)?(?:[a-z0-9-]+\.)*nice\.okinawa(?:[/:]|$)/.test(ref))return null;
  return acquisitionChannel(ref,e.utm_source)||(!ref||['direct','none','unknown'].includes(ref)?'直接打开':null);
}
function terms(rows,start,end) {
  const map=new Map(), seen=new Map();
  // Search Console parent-domain and subdomain properties can contain the same observation.
  for(const r of rows) {if(r.date<start||r.date>end)continue;const id=[site(r.site),path(r.path),r.query,r.date,r.country||'',r.device||''].join('|');const old=seen.get(id);if(!old||Number(r.impressions)>Number(old.impressions))seen.set(id,r);}
  for(const r of seen.values()) {const id=key(r.site,r.path)+'|'+r.query;if(!map.has(id))map.set(id,{site:site(r.site),path:path(r.path),query:clean(r.query),clicks:0,impressions:0,weight:0});const q=map.get(id);q.clicks+=Number(r.clicks)||0;q.impressions+=Number(r.impressions)||0;q.weight+=(Number(r.position)||0)*(Number(r.impressions)||0);}
  return [...map.values()].map(q=>({...q,position:q.impressions?q.weight/q.impressions:0})).sort((a,b)=>b.clicks-a.clicks||b.impressions-a.impressions||a.query.localeCompare(b.query));
}
function visitors(events,window,options) {
  const cities=new Set((options.botCities||[]).map(s=>s.toLowerCase()));
  const rows=events.filter(e=>e.created_at>=window.start&&e.created_at<window.end&&!cities.has(String(e.city||'').trim().toLowerCase())&&!e.is_bot&&!/bot|crawler|spider|headless/i.test(String(e.device_type||'')+' '+String(e.user_agent||''))).sort((a,b)=>a.created_at.localeCompare(b.created_at)||Number(a.id)-Number(b.id));
  const arrivals=new Map();
  for(const e of rows) {const channel=source(e),id=e.visitor_key??e.visitor_id;if(e.event_type!=='pageview'||!channel||id==null||id==='')continue;const k=site(e.site_id)+'|'+id;if(!arrivals.has(k))arrivals.set(k,{site:site(e.site_id),path:path(e.landing_path),source:channel,at:e.created_at,session:e.session_key??e.session_id,actions:new Set()});}
  for(const e of rows) {const a=arrivals.get(site(e.site_id)+'|'+(e.visitor_key??e.visitor_id));if(!a||e.created_at<a.at||e.event_type!=='contact_click')continue;if(a.session!=null&&(e.session_key??e.session_id)!==a.session)continue;if(e.contact_channel==='whatsapp')a.actions.add('点了 WhatsApp');else if(e.contact_channel==='email')a.actions.add('点了邮箱');else if(e.contact_channel)a.actions.add('点了联系入口');}
  return [...arrivals.values()];
}
export function composeYesterdayBrief(input,now=new Date(),options={}) {
  if(input.eventsAvailable===false)throw new Error('Visitor data unavailable; do not send a false zero-visitor report');
  const windows=growthWindows(now),gsc=input.gscAvailable===false?[]:(input.gsc||[]),end=gsc.map(r=>r.date).sort().at(-1)||'',start=end?shift(end,-6):'';
  const ranked=terms(gsc,start,end),daily=visitors(input.events||[],windows.day,options),groups=new Map();
  for(const a of daily) {if(!groups.has(a.site))groups.set(a.site,{site:a.site,count:0,rows:new Map(),gscConnected:input.domainCoverage===true||(input.connectedSites||[]).includes(a.site)});const group=groups.get(a.site);group.count++;const k=a.source+'|'+a.path;if(!group.rows.has(k))group.rows.set(k,{source:a.source,path:a.path,count:0,actions:new Map()});const row=group.rows.get(k);row.count++;for(const action of a.actions)row.actions.set(action,(row.actions.get(action)||0)+1);}
  const sites=[...groups.values()].sort((a,b)=>b.count-a.count||a.site.localeCompare(b.site)).map(group=>({...group,rows:[...group.rows.values()].map(row=>({...row,page:chinesePageName(row.path),actions:Object.fromEntries(row.actions),query:row.source==='Google'?ranked.find(q=>q.site===group.site&&q.path===row.path&&q.clicks>0)?.query||'':''}))}));
  const previousQueries=new Set(gsc.filter(r=>r.date>=shift(end||'1970-01-01',-28)&&r.date<end).map(r=>site(r.site)+'|'+r.query));
  const fresh=terms(gsc,end,end).filter(q=>!previousQueries.has(q.site+'|'+q.query)).filter((q,i,a)=>a.findIndex(v=>v.site===q.site&&v.query===q.query)===i).slice(0,5);
  // Unknown recommendation history is not treated as an empty history.
  const excluded=new Set((input.priorAdvice||[]).map(a=>key(a.site,a.path)));
  const advice=input.priorAdviceKnown===true?ranked.filter(q=>q.impressions>=20&&q.clicks===0&&q.position>=4&&q.position<=20&&!excluded.has(key(q.site,q.path))).sort((a,b)=>b.impressions-a.impressions)[0]:null;
  const monday=new Date(now.getTime()+9*3600000).getUTCDay()===1;
  const weekly=monday?visitors(input.events||[],windows.week,options):[];
  const weekSites=[...new Set(weekly.map(v=>v.site))].map(s=>{const v=weekly.filter(v=>v.site===s),counts=new Map();for(const a of v)counts.set(a.source,(counts.get(a.source)||0)+1);return {site:s,count:v.length,source:[...counts].sort((a,b)=>b[1]-a[1])[0]?.[0],query:ranked.find(q=>q.site===s)?.query||'',contacts:v.filter(a=>a.actions.size).length};});
  return {generated_at:now.toISOString(),date:new Date(Date.parse(windows.day.start)+9*3600000).toISOString().slice(0,10),sites,fresh,advice,weekSites,gscThrough:end,limitations:['搜索词是同站同页的汇总，不能对应某一位客人。','联系只表示点击，无法确认发信、注册或下单；无后续记录也不等于确定离站。','已排除站内跳转、已知机房城市及已有爬虫标记；来源隐藏的来访归为直接打开。']};
}
export function renderYesterdayBrief(report) {
  const title=report.date.slice(5)+' · 昨天谁找到我们',blocks=[];
  if(!report.sites.length)blocks.push({lines:['昨天没有站外客人找到我们。']});
  else {
    for(const s of report.sites)blocks.push({title:`${s.site}（${s.count} 人）${s.gscConnected?'':'（还没接 Google 搜索数据）'}`,lines:s.rows.map(r=>{const from=r.source==='Google'?(r.query?`Google 来的（这一页常被搜到的词「${r.query}」）`:'Google 来的（词还没出来）'):`${r.source}（没有搜索词）`;const result=Object.entries(r.actions).map(([a,n])=>`${n} 人${a}`).join('、')||'未记录联系或下单';return `${from}，${r.count} 人 → ${r.page} → ${result}`;})});
    if(report.fresh.length)blocks.push({title:'昨天第一次出现的词',lines:[`搜索数据最新一天为 ${report.gscThrough}；下列词此前 28 天未出现。`,...report.fresh.map(q=>`${q.site}：「${q.query}」${q.clicks?'（有人点进来）':'（有人搜到，还没人点）'}`)]});
    if(report.advice){const q=report.advice;blocks.push({title:'今天可以做的一件事',lines:[`${q.site} ${chinesePageName(q.path)}：核对标题是否清楚回答「${q.query}」；这个词让页面出现 ${q.impressions} 次，还没人点，我们排第 ${Math.round(q.position)}。`]});}
    if(report.weekSites.length)blocks.push({title:'这 7 天小结',lines:report.weekSites.map(s=>`${s.site}：${s.count} 人；最多来自 ${s.source}；${s.query?'最多的搜索词「'+s.query+'」':'没有可用搜索词'}；${s.contacts} 人点了联系入口。`)});
    blocks.push({lines:report.limitations});
  }
  const text=[title,...blocks.flatMap(b=>[...(b.title?['',b.title]:[]),...b.lines.map(l=>clean(l))])].join('\n');
  const html=`<!doctype html><html lang="zh-Hans" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title></head><body style="margin:0;background:#f5f6f4;color:#18372e;font:16px/1.65 Arial,sans-serif"><main style="max-width:600px;margin:auto;padding:24px;overflow-wrap:anywhere"><h1 style="font-size:23px">${esc(title)}</h1>${blocks.map(b=>`<section style="margin:20px 0">${b.title?`<h2 style="font-size:19px">${esc(b.title)}</h2>`:''}${b.lines.map(l=>`<p style="margin:7px 0">${esc(l)}</p>`).join('')}</section>`).join('')}</main></body></html>`;
  return {text,html};
}
