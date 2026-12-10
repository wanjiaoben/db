import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {loadMemberBrief,renderMemberBrief,isMemberTestEmail} from '../src/member-brief.js';
import {buildDailyBossBrief,createReadOnlyD1,createReadOnlyKv,sendDailyBossBrief} from '../src/worker.js';
import {renderYesterdayBrief} from '../src/yesterday-brief.js';
const now=new Date('2026-12-10T02:00:00Z'), start=Date.parse('2026-12-09T00:00:00+09:00')/1000;
function binding(db) {return {prepare(sql){const s=db.prepare(sql);return {bind(...params){return {async all(){return {results:s.all(...params)}}}}}}};}
function fixture() {
 const insights=new DatabaseSync(':memory:'), identity=new DatabaseSync(':memory:');
 insights.exec('CREATE TABLE insight_usage(actor,day,module,seconds); CREATE TABLE insight_members(actor,country);');
 identity.exec('CREATE TABLE plus_email_accounts(actor,email); CREATE TABLE plus_subjects(actor,probe); CREATE TABLE plus_email_sessions(actor,created);');
 for(const [actor,email,probe] of [['slow','slow@example.com',0],['fast','fast@example.com',0],['probe','human@example.com',1],['test','cctest@nice.okinawa',0],['monitor','ops@monitor.invalid',0]]){
  identity.prepare('INSERT INTO plus_email_accounts VALUES(?,?)').run(actor,email);
  identity.prepare('INSERT INTO plus_subjects VALUES(?,?)').run(actor,probe);
  identity.prepare('INSERT INTO plus_email_sessions VALUES(?,?)').run(actor,start+9*3600);
  insights.prepare('INSERT INTO insight_members VALUES(?,?)').run(actor,'JP');
  insights.prepare('INSERT INTO insight_usage VALUES(?,?,?,?)').run(actor,'2026-12-09','study',actor==='fast'?120:30);
 }
 identity.exec("INSERT INTO plus_email_accounts VALUES('login-only','login@example.com'); INSERT INTO plus_subjects VALUES('login-only',0);");
 identity.prepare('INSERT INTO plus_email_sessions VALUES(?,?)').run('login-only',start+10*3600);
 insights.exec("INSERT INTO insight_members VALUES('login-only','GB');");
 insights.exec("INSERT INTO insight_usage VALUES('fast','2026-12-09','patto',180),('fast','2026-12-10','mogi',9999);");
 identity.prepare('INSERT INTO plus_email_sessions VALUES(?,?)').run('fast',start-1);
 const values={'member_state:basic@example.com':{daily:{stats:{'2026-12-09':{study:3,patto:8},'2026-12-10':{mogi:99}}}},'member_state:cctest@nice.okinawa':{daily:{stats:{'2026-12-09':{study:999}}}}};
 const kv={async list({cursor}){return cursor?{keys:[{name:'member_state:cctest@nice.okinawa'}],list_complete:true}:{keys:[{name:'member_state:basic@example.com'}],list_complete:false,cursor:'next'};},async get(key){return values[key];}};
 return {insights,identity,env:{insights:createReadOnlyD1(binding(insights)),identity:createReadOnlyD1(binding(identity)),bjt:createReadOnlyKv(kv)}};
}
test('JST day, probe exclusions, module ranking and paginated Basic counts in SQLite',async()=>{
 const f=fixture();try{
  const report=await loadMemberBrief(f.env,now);
  assert.equal(report.date,'2026-12-09');assert.equal(report.plus.length,3);
  assert.equal(report.plus[2].country,'GB');assert.equal(report.plus[2].totalSeconds,0);
  assert.equal(report.plus[0].email,'fast@example.com');assert.equal(report.plus[0].totalSeconds,300);
  assert.equal(report.plus[0].modules[0].module,'patto');assert.equal(report.plus[0].firstLogin,start+9*3600);
  assert.deepEqual(report.basic,[{email:'basic@example.com',modules:[{module:'study',count:3},{module:'patto',count:8}]}]);
  const body=renderMemberBrief(report);assert.match(body.text,/首次登录 09:00/);assert.match(body.text,/共 5.0 分钟/);assert.match(body.text,/最久：PATTO 3.0 分钟/);
  assert.match(body.text,/首次登录不等于首次活动/);assert.doesNotMatch(body.text,/monitor.invalid|cctest|human@example/);
  assert.throws(()=>f.env.identity.prepare('DELETE FROM plus_email_accounts'),/forbidden/);assert.throws(()=>f.env.bjt.put('x','y'),/forbidden/);
 }finally{f.insights.close();f.identity.close();}
});
test('unavailable source fails instead of falsely reporting nobody; empty and HTML escaping',async()=>{
 await assert.rejects(loadMemberBrief({},now),/missing_readonly_binding/);
 assert.match(renderMemberBrief({date:'2026-12-09',plus:[],basic:[]}).text,/昨天没有会员登录/);
 const body=renderMemberBrief({date:'2026-12-09',plus:[],basic:[{email:'<img src=x>@example.com',modules:[]}]});
 assert.doesNotMatch(body.html,/<img/);assert.match(body.html,/&lt;img/);
 for(const email of ['cctest@nice.okinawa','probe+1@nice.okinawa','x@monitor.invalid','x@example.test'])assert.equal(isMemberTestEmail(email),true);
 assert.equal(isMemberTestEmail('probert@example.com'),false);
});
test('default brief never touches member bindings; explicit sample sends section without DB writes',async()=>{
 let memberReads=0;const base={prepare(){return {bind(){return {async all(){return {results:[]}}}}}}};
 const trap={prepare(){memberReads++;throw Error('must not read')}};
 const report=await buildDailyBossBrief({DB:base,PLUS_INSIGHTS_DB:trap,PLUS_IDENTITY_DB:trap},now);
 assert.equal(memberReads,0);assert.equal(report.members,undefined);
 const f=fixture();const original=globalThis.fetch;
 try{
  const sample=await buildDailyBossBrief({DB:base,PLUS_INSIGHTS_DB:binding(f.insights),PLUS_IDENTITY_DB:binding(f.identity),BJT_KV:f.env.bjt},now,{memberSample:true});
  const sent=[];globalThis.fetch=async(_url,init)=>{sent.push(JSON.parse(init.body));return Response.json({id:'sample-fixture'});};
  await sendDailyBossBrief({DB:base,RESEND_API_KEY:'fixture',ALERT_FROM_EMAIL:'Nice Okinawa <noreply@nice.okinawa>'},now,{report:sample,sample:true});
  assert.equal(sent.length,1);assert.match(sent[0].subject,/样信/);assert.match(sent[0].text,/fast@example.com/);
  assert.deepEqual(sent[0].to,['aboutokinawa@gmail.com']);
  assert.equal(sent[0].text.split('\n\n昨天的会员')[0],renderYesterdayBrief(report).text);
 }finally{globalThis.fetch=original;f.insights.close();f.identity.close();}
});
