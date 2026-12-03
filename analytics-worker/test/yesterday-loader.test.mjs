import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {loadYesterdayBrief,dailyBriefReason} from '../src/yesterday-brief.js';
const now=new Date('2026-12-03T10:00:00Z');
function fixture() {
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE visitor_events (id INTEGER PRIMARY KEY,site_id,visitor_id,session_id,event_type,landing_path,referrer_host,utm_source,city,contact_channel,device_type,created_at);
 CREATE TABLE search_terms (id INTEGER PRIMARY KEY,source,site,path,query,date,country,device,clicks,impressions,position);
 CREATE TABLE daily_brief_sent (jst_date,status,reason);`);
 const statements=[];
 const env={GSC_SITE_URLS:'sc-domain:nice.okinawa',DB:{prepare(sql){assert.match(sql,/^SELECT/);statements.push(sql);return{bind(...params){return{async all(){return{results:db.prepare(sql).all(...params)}}}}}}}};
 return {db,env,statements};
}
test('production loader paginates both sources, retains latest delayed date and accepts production bot-city Set',async()=>{
 const {db,env,statements}=fixture();
 try {
 const put=db.prepare('INSERT INTO visitor_events VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
 for(let i=0;i<1005;i++)put.run(i,'bjt','v'+i,'s'+i,'pageview','/','google.com','','','','desktop','2026-12-02T01:00:00.000Z');
 put.run(1005,'bjt','bot','s','pageview','/','','','Ashburn','','desktop','2026-12-02T01:00:00.000Z');
 const q=db.prepare('INSERT INTO search_terms VALUES (?,?,?,?,?,?,?,?,?,?,?)');
 for(let i=0;i<1005;i++)q.run(i,'google','bjt','/','query'+i,'2026-11-30','jpn','MOBILE',1,25,9);
 const r=await loadYesterdayBrief(env,now,{botCities:new Set(['Ashburn'])});
 assert.equal(r.date,'2026-12-02');assert.equal(r.gscThrough,'2026-11-30');assert.equal(r.sites[0].count,1005);assert.equal(r.sites[0].gscConnected,true);assert.equal(r.sites[0].rows[0].query,'query0');assert.equal(r.fresh.length,5);
 assert.equal(statements.filter(s=>s.includes('ORDER BY created_at,id')).length,2);
 assert.equal(statements.filter(s=>s.includes('ORDER BY id')).length,2);
 }finally{db.close();}
});
test('sent advice expires after seven days; audited legacy pages excluded; unknown history suppresses advice',async()=>{
 const {db,env}=fixture();
 try {
 db.exec("INSERT INTO search_terms VALUES (1,'google','bjt','/','root','2026-11-30','jpn','MOBILE',0,100,9),(2,'google','bjt','/en/what-is-bjt/','info','2026-11-30','jpn','MOBILE',0,40,9)");
 const put=db.prepare('INSERT INTO daily_brief_sent VALUES (?,?,?)');
 put.run('2026-12-02','sent','cron');
 let r=await loadYesterdayBrief(env,now);assert.equal(r.advice.path,'/en/what-is-bjt/');
 put.run('2026-12-01','sent',dailyBriefReason('cron',r));
 r=await loadYesterdayBrief(env,now);assert.equal(r.advice,undefined);
 db.exec("DELETE FROM daily_brief_sent WHERE jst_date='2026-12-01'");
 put.run('2026-11-25','sent',dailyBriefReason('cron',{advice:{site:'bjt',path:'/en/what-is-bjt/'}}));
 r=await loadYesterdayBrief(env,now);assert.equal(r.advice.path,'/en/what-is-bjt/');
 put.run('2026-12-03','sent','unknown older sender');
 r=await loadYesterdayBrief(env,new Date('2026-12-04T10:00:00Z'));assert.equal(r.advice,null);
 db.exec('DROP TABLE daily_brief_sent');
 r=await loadYesterdayBrief(env,now);assert.equal(r.advice,null);
 }finally{db.close();}
});
test('keyword outage retains visitors; visitor outage fails closed',async()=>{
 const {db,env}=fixture();
 try {
 db.exec("INSERT INTO visitor_events VALUES (1,'fishing','v','s','pageview','/','google.com','','','','desktop','2026-12-02T01:00:00.000Z'); DROP TABLE search_terms");
 const r=await loadYesterdayBrief(env,now);assert.equal(r.sites[0].count,1);assert.equal(r.sites[0].rows[0].query,'');assert.equal(r.advice,undefined);
 db.exec('DROP TABLE visitor_events');await assert.rejects(loadYesterdayBrief(env,now),/Visitor data unavailable/);
 }finally{db.close();}
});
