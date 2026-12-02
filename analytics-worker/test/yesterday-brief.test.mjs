import test from 'node:test';
import assert from 'node:assert/strict';
import {composeYesterdayBrief,renderYesterdayBrief} from '../src/yesterday-brief.js';
const now=new Date('2026-12-02T10:00:00Z');
const event=(id,extra={})=>({id,visitor_key:id,session_key:id,site_id:'fishing',event_type:'pageview',landing_path:'/',referrer_host:'google.com',created_at:'2026-12-01T02:00:00Z',...extra});
const query={site:'fishing',path:'/',query:'okinawa fishing',date:'2026-11-29',country:'jpn',device:'MOBILE',clicks:1,impressions:25,position:9};
test('JST yesterday, deduplication, bot/internal exclusion and contact session attribution',()=>{
 const input={domainCoverage:true,events:[event(1),event(2,{visitor_key:1}),event(3,{visitor_key:1,session_key:1,event_type:'contact_click',contact_channel:'whatsapp',created_at:'2026-12-01T03:00:00Z'}),event(4,{referrer_host:'bjt.nice.okinawa'}),event(5,{city:'Ashburn'}),event(6,{created_at:'2026-12-01T15:00:00Z'}),event(7,{referrer_host:''}),event(8,{visitor_key:1,session_key:8,event_type:'contact_click',contact_channel:'email'})],gsc:[query,{...query}]};
 const r=composeYesterdayBrief(input,now,{botCities:['ashburn']});
 assert.equal(r.sites[0].count,2);assert.equal(r.sites[0].rows[0].actions['点了 WhatsApp'],1);assert.equal(r.sites[0].rows[0].actions['点了邮箱'],undefined);
 assert.equal(r.sites[0].rows[0].query,'okinawa fishing');assert.equal(r.fresh[0].impressions,25);
 const text=renderYesterdayBrief(r).text;assert.match(text,/不能对应某一位/);assert.doesNotMatch(text,/已发邮件|注册成功|CTR|\/次|visitor_key/);
});
test('fresh terms compare 28 prior days; recommendation respects known seven-day history',()=>{
 const q={...query,clicks:0};const input={events:[event(1)],gsc:[q,{...q,date:'2026-11-10'}],domainCoverage:true,priorAdviceKnown:true,priorAdvice:[{site:'fishing',path:'/'}]};
 const r=composeYesterdayBrief(input,now);assert.equal(r.fresh.length,0);assert.equal(r.advice,undefined);assert.equal(r.sites[0].rows[0].query,'');
 input.priorAdvice=[];assert.equal(composeYesterdayBrief(input,now).advice.query,q.query);
 input.priorAdviceKnown=false;assert.equal(composeYesterdayBrief(input,now).advice,null);
});
test('weekly block only Monday; missing keyword data preserves visitor source',()=>{
 const i={events:[event(1)],gsc:[],gscAvailable:false};
 assert.equal(composeYesterdayBrief(i,now).weekSites.length,0);
 assert.equal(composeYesterdayBrief(i,new Date('2026-12-07T10:00:00Z')).weekSites[0].count,1);
 const r=composeYesterdayBrief(i,now);assert.match(renderYesterdayBrief(r).text,/Google 来的（词还没出来）/);assert.equal(r.fresh.length,0);
});
test('zero visitors stays one sentence; unavailable data never becomes zero',()=>{
 const r=composeYesterdayBrief({events:[],gsc:[query],priorAdviceKnown:true},now);
 assert.equal(renderYesterdayBrief(r).text,'12-01 · 昨天谁找到我们\n昨天没有站外客人找到我们。');
 assert.throws(()=>composeYesterdayBrief({eventsAvailable:false},now),/unavailable/);
});
test('HTML escapes untrusted query text and excludes personal fields',()=>{
 const r=composeYesterdayBrief({events:[event(1)],gsc:[{...query,query:'<script>x</script> person@example.com'}]},now);
 const out=renderYesterdayBrief(r);assert.doesNotMatch(out.html,/<script>/);assert.match(out.html,/&lt;script&gt;/);assert.doesNotMatch(out.text,/person@example.com/);
});
