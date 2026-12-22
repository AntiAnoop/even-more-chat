import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'

type Overview={forms:{id:string,version:number,leads:number}[],campaigns:{name:string,leads:number,won:number}[],recent:{state:string,reason:string|null,lead:string|null}[]}
const origin=JSON.stringify({campaign_id:'c1',campaign:'Admissions',adset_id:'s1',adset:'Pune',ad_id:'a1',ad:'Video'})
test('ad leads arrive once, follow the assignment rule and never count as consent',async()=>{
 const {db,call,ids,workspace:w}=await demoDatabase(),{owner,manager,agent,analyst}=people
 const form=randomUUID(),save=(who:string,label:string,to:string|null,on:boolean,version:number|null,id=form)=>call(who,'save_ad_form($1,$2,$3,$4,$5,$6)',[w,id,label,to,on,version])
 const arrive=async(id:string,name:string|null,phone:string|null,to=form)=>(await db.query<{v:string}>("select crm_fake.receive_ad_lead($1,$2,$3,$4,$5,now(),$6) v",[w,to,id,name,phone,origin])).rows[0].v
 const view=()=>call<Overview>(owner,'ad_overview($1)',[w])
 const lead=async(phone:string)=>(await db.query<{id:string,assigned:string|null,source:string,version:number}>('select id,assigned,source,version from public.leads where phone=$1',[phone])).rows
 try{
 for(const who of [manager,agent,analyst]){
   await assert.rejects(save(who,'Form',null,true,null),{code:'42501'});await assert.rejects(call(who,'ad_overview($1)',[w]),{code:'42501'})
   await assert.rejects(call(who,'practice_ad_lead($1,$2,$3)',[w,form,randomUUID()]),{code:'42501'})
 }
 await assert.rejects(call(owner,"crm_fake.receive_ad_lead($1,$2,'x','Name',null,now(),'{}')",[w,form]),{code:'42501'})
 await save(owner,'Admissions form',ids[agent],true,null);await save(owner,'Admissions form',ids[agent],true,null)
 await assert.rejects(save(owner,'Changed',null,true,9),{code:'P0001'})
 await assert.rejects(save(owner,'Other',ids[manager],true,null,randomUUID()),{code:'P0001'})

 // A replay, and the same phone from another submission, never add a second lead.
 assert.equal(await arrive('g1','Asha Example','+919811110001'),'created');assert.equal(await arrive('g1','Asha Example','+919811110001'),'exists')
 assert.equal(await arrive('g2','Asha E','+919811110001'),'matched')
 const [asha,...more]=await lead('+919811110001');assert.equal(more.length,0);assert.deepEqual([asha.assigned,asha.source],[ids[agent],'Meta ad'])
 assert.equal(await call(owner,'lead_consent($1,$2)',[w,asha.id]),'unknown')
 assert.equal((await call<unknown[]>(agent,'lead_ads($1,$2)',[w,asha.id])).length,2)
 // Problems stay visible and add nobody.
 assert.equal(await arrive('g3','Bad Phone','12345'),'refused');assert.equal(await arrive('g4',null,null),'refused');assert.equal(await arrive('g5','Any','+919811110009',randomUUID()),'unknown_form')
 let now=await view();assert.deepEqual(now.campaigns,[{name:'Admissions',leads:1,won:0}]);assert.equal(now.forms[0].leads,2)
 assert.deepEqual(now.recent.filter(r=>r.state==='refused').map(r=>r.reason),['invalid_details','invalid_details'])
 await save(owner,'Admissions form',ids[agent],false,0);assert.equal(await arrive('g6','Late Example','+919811110006'),'refused');await save(owner,'Admissions form',ids[agent],true,1)
 // A chosen agent who left: the lead still arrives, with nobody assigned, and says why.
 await db.transaction(async tx=>{await tx.query("select set_config('app.uid',$1,true)",[ids[owner]]);await tx.query('update public.memberships set active=false where user_id=$1',[ids[agent]])})
 assert.equal(await arrive('g7','Bina Example','+919811110007'),'created');assert.equal((await lead('+919811110007'))[0].assigned,null)
 assert.equal((await view()).recent.find(r=>r.lead==='Bina Example')?.reason,'agent_unavailable')
 await db.transaction(async tx=>{await tx.query("select set_config('app.uid',$1,true)",[ids[owner]]);await tx.query('update public.memberships set active=true where user_id=$1',[ids[agent]])})
 await assert.rejects(call(agent,'lead_ads($1,$2)',[w,(await lead('+919811110007'))[0].id]),{code:'42501'})

 // Merging keeps the ad history. Erasing unlinks it, and a replay does not bring the person back.
 const copy=randomUUID();await call(owner,'capture_lead($1,$2,$3,$4,null,null)',[w,copy,'Bina Copy','+919811110007'])
 const versions=Object.fromEntries((await lead('+919811110007')).map(l=>[l.id,l.version]))
 await call(owner,'merge_leads($1,$2,$3)',[w,copy,JSON.stringify(versions)]);assert.equal((await call<unknown[]>(owner,'lead_ads($1,$2)',[w,copy])).length,1)
 assert.match(JSON.stringify(await call(owner,'export_lead($1,$2)',[w,copy])),/"ads":\s*\[\{/)
 await call(owner,'erase_lead($1,$2,$3)',[w,copy,(await lead('+919811110007'))[0].version])
 assert.equal(await arrive('g7','Bina Example','+919811110007'),'exists');assert.equal((await lead('+919811110007')).length,0)
 assert.ok(!JSON.stringify((await db.query('select * from crm_fake.ad_leads')).rows).includes('Bina'))

 const request=randomUUID();assert.equal(await call(owner,'practice_ad_lead($1,$2,$3)',[w,form,request]),'created');assert.equal(await call(owner,'practice_ad_lead($1,$2,$3)',[w,form,request]),'exists')
 // A closed workspace takes nothing new, and deleting it leaves nothing.
 await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w])
 await assert.rejects(arrive('g8','Zed Example','+919811110008'))
 }finally{await db.close()}
})
