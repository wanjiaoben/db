// HB-727/HB-742: read-only member section; mask every email in mail output.
const MODULES = {study:'Study',mogi:'模拟考',patto:'PATTO',keigo:'敬语',video:'视频',library:'图书室',score_check:'测分',home:'首页',class:'小班课'};
const clean = value => String(value ?? '').replace(/[\x00-\x1f\x7f]/g,' ').trim();
const escape = value => clean(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function maskMemberEmail(value) {
  const parts=clean(value).split('@');
  if(parts.length!==2 || !parts[0] || !parts[1])return '***';
  const local=Array.from(parts[0]),domain=Array.from(parts[1]);
  return local[0]+'*'.repeat(local.length-1)+'@'+'*'.repeat(domain.length);
}
export function isMemberTestEmail(value) {
  const email=clean(value).toLowerCase();
  return !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || /\.(invalid|test)$/.test(email) ||
    /^(cctest|cc-test|regtest|probe|synthetic)([+._-]|@)/.test(email) ||
    email==='cctest@nice.okinawa';
}
async function select(db,sql,params=[]) {
  const result=await db.prepare(sql).bind(...params).all();
  if(result.success===false || !Array.isArray(result.results))throw new Error('member_brief_query_failed');
  return result.results;
}
export async function loadMemberBrief({insights,identity,bjt},now=new Date()) {
  if(!insights || !identity || !bjt)throw new Error('member_brief_missing_readonly_binding');
  const today=new Date(now.getTime()+9*3600000).toISOString().slice(0,10);
  const end=Date.parse(today+'T00:00:00+09:00')/1000,start=end-86400;
  const date=new Date(start*1000+9*3600000).toISOString().slice(0,10);
  const usage=await select(insights,`SELECT u.actor,u.module,u.seconds,m.country
    FROM insight_usage u LEFT JOIN insight_members m ON m.actor=u.actor
    WHERE u.day=? AND u.seconds>0`,[date]);
  const logins=await select(identity,`SELECT s.actor,MIN(s.created) AS first_login
    FROM plus_email_sessions s JOIN plus_subjects p ON p.actor=s.actor
    WHERE s.created>=? AND s.created<? AND COALESCE(p.probe,0)=0 GROUP BY s.actor`,[start,end]);
  const actors=[...new Set([...usage,...logins].map(r=>r.actor))],people=new Map();
  for(let i=0;i<actors.length;i+=80) {
    const group=actors.slice(i,i+80);
    const rows=await select(identity,`SELECT a.actor,a.email FROM plus_email_accounts a
      JOIN plus_subjects p ON p.actor=a.actor WHERE COALESCE(p.probe,0)=0
      AND a.actor IN (${group.map(()=>'?').join(',')})`,group);
    for(const row of rows)if(!isMemberTestEmail(row.email))people.set(row.actor,{email:clean(row.email).toLowerCase(),totalSeconds:0,modules:[],country:'',firstLogin:null});
  }
  for(const row of usage) {
    const person=people.get(row.actor);if(!person)continue;
    const seconds=Number(row.seconds);if(!Number.isFinite(seconds)||seconds<=0)continue;
    person.totalSeconds+=seconds;person.modules.push({module:row.module,seconds});person.country=clean(row.country);
  }
  for(const row of logins)if(people.has(row.actor))people.get(row.actor).firstLogin=Number(row.first_login);
  const missingCountries=[...people].filter(([,person])=>!person.country).map(([actor])=>actor);
  for(let i=0;i<missingCountries.length;i+=80) {
    const group=missingCountries.slice(i,i+80);
    const rows=await select(insights,`SELECT actor,country FROM insight_members WHERE actor IN (${group.map(()=>'?').join(',')})`,group);
    for(const row of rows)people.get(row.actor).country=clean(row.country);
  }
  const plus=[...people.values()].sort((a,b)=>b.totalSeconds-a.totalSeconds||a.email.localeCompare(b.email));
  for(const person of plus)person.modules.sort((a,b)=>b.seconds-a.seconds||a.module.localeCompare(b.module));
  const basic=[];let cursor;
  do {
    const page=await bjt.list({prefix:'member_state:',limit:1000,...(cursor?{cursor}:{})});
    if(!Array.isArray(page.keys))throw new Error('member_brief_basic_list_failed');
    for(const {name} of page.keys) {
      const email=name.slice('member_state:'.length).toLowerCase();if(isMemberTestEmail(email))continue;
      const state=await bjt.get(name,'json');
      if(!state)throw new Error('member_brief_basic_record_unavailable');
      const stats=state.daily?.stats?.[date];if(!stats)continue;
      const modules=['study','patto','keigo','mogi'].map(module=>({module,count:Number(stats[module]||0)})).filter(r=>Number.isFinite(r.count)&&r.count>0);
      if(modules.length)basic.push({email,modules});
    }
    if(page.list_complete)break;
    if(!page.cursor || page.cursor===cursor)throw new Error('member_brief_basic_cursor_stalled');
    cursor=page.cursor;
  } while(true);
  basic.sort((a,b)=>a.email.localeCompare(b.email));
  return {date,plus,basic};
}
const minutes=seconds=>`${(seconds/60).toFixed(1)} 分钟`;
function countryName(code) {
  if(!/^[A-Z]{2}$/.test(code))return '暂无';
  try{return new Intl.DisplayNames(['zh-Hans'],{type:'region'}).of(code)||code;}catch{return code;}
}
export function renderMemberBrief(report) {
  const lines=[];
  for(const person of report.plus) {
    const time=person.firstLogin?new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Tokyo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(person.firstLogin*1000)):'暂无';
    const top=person.modules[0];
    lines.push(`Plus｜${maskMemberEmail(person.email)}｜首次登录 ${time}｜首次登记国家 ${countryName(person.country)}｜共 ${minutes(person.totalSeconds)}｜最久：${top?`${MODULES[top.module]||clean(top.module)} ${minutes(top.seconds)}`:'暂无'}`);
  }
  for(const person of report.basic)lines.push(`Basic｜${maskMemberEmail(person.email)}｜${person.modules.map(r=>`${MODULES[r.module]} ${r.count} ${r.module==='mogi'?'次':'题'}`).join('、')}｜时长、城市暂无`);
  if(!lines.length)lines.push('昨天没有会员登录');
  const notes='时间均为日本时间；Plus 为有效使用时长，首次登录不等于首次活动，国家来自首次登记；Basic 使用现有每日计数，模拟考为提交次数。';
  const text=['昨天的会员',`日期：${report.date}`, ...lines,notes].join('\n');
  const html=`<section><h2 style="font-size:18px;margin:20px 0 8px">昨天的会员</h2><p>日期：${escape(report.date)}</p>${lines.map(line=>`<p style="margin:8px 0;overflow-wrap:anywhere">${escape(line)}</p>`).join('')}<p style="font-size:13px;color:#52665d">${escape(notes)}</p></section>`;
  return {text,html};
}
export function appendMemberBrief(body,members) {
  if(!members)return body;
  const section=renderMemberBrief(members);
  return {...body,text:body.text+'\n\n'+section.text,html:body.html.replace('</main>',section.html+'</main>')};
}
