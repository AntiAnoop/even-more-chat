import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'

type Report={added:number,won:number,total:number,daily:{day:string,n:number}[],stages:{name:string,n:number}[],sources:{name:string,n:number,won:number}[],replies:number,median_minutes:number|null,unanswered:number,overdue:number,members:{name:string,leads:number,replies:number}[]|null,campaigns:object|null}
test('reports count only what the member can see',async()=>{
 const {db,ids,call,workspace:w}=await demoDatabase(),{owner,manager,agent,analyst}=people
 const report=(who:string,days=30)=>call<Report>(who,'workspace_report($1,$2)',[w,days])
 try{
 await call(owner,'capture_lead($1,$2,$3,null,$4,null)',[w,randomUUID(),'Unassigned','Website'])
 const old=randomUUID();await call(agent,'capture_lead($1,$2,$3,null,$4,null)',[w,old,'Old','Fair'])
 await db.query("update public.leads set created_at=now()-interval '40 days' where id=$1",[old])
 const mira=await call(owner,"(select id from leads where name='Mira Example')")
 await call(agent,'move_lead($1,$2,0,$3)',[w,mira,'Closed'])
 // Mira's message arrived four minutes before the first reply. A second reply without a new question is not counted again.
 const thread=await call(owner,"(select thread_id from demo_inbox($1) where lead_name='Mira Example')",[w])
 for(let i=0;i<2;i++)await call(agent,'demo_reply($1,$2,$3,$4)',[w,thread,randomUUID(),'Hello'])
 const all=await report(owner),own=await report(agent)
 assert.deepEqual([all.total,all.added,all.won,all.replies,all.overdue],[7,6,1,2,0]);assert.deepEqual([own.total,own.added],[6,5])
 assert.ok(all.median_minutes!>=3.9&&all.median_minutes!<5);assert.equal(all.unanswered,3)
 assert.equal(all.daily.length,30);assert.equal(all.daily.reduce((n,d)=>n+d.n,0),6)
 assert.equal(all.stages.find(s=>s.name==='Closed')!.n,1);assert.deepEqual(all.sources.map(s=>s.name),['Not set','Website'])
 assert.equal((await report(owner,90)).added,7)
 assert.equal(own.members,null);assert.equal((await report(analyst)).campaigns,null)
 assert.deepEqual((await report(manager)).members!.map(m=>[m.name,m.leads,m.replies]),[[agent,6,2]])
 await assert.rejects(report(owner,5),{code:'22023'})
 ids['x@demo.test']=randomUUID();await db.query("insert into auth.users values($1,'x@demo.test',now())",[ids['x@demo.test']])
 await assert.rejects(report('x@demo.test'),{code:'42501'})
 }finally{await db.close()}
})
test('API keys are scoped, limited, revocable and never stored in readable form',async()=>{
 const {db,call,workspace:w}=await demoDatabase(),{owner,manager,agent}=people
 type Reply={error?:string,status?:string,id?:string,leads?:{name:string,consent:string}[]}
 const anon=<T=Reply>(sql:string,args:unknown[])=>db.transaction(async tx=>{await tx.exec('set local role anon');return (await tx.query<{v:T}>('select '+sql+' v',args)).rows[0].v})
 const add=(key:string,ref:string,name='Web Lead',phone:string|null='+919877777777')=>anon('api_add_lead($1,$2,$3,$4,null)',[key,ref,name,phone])
 const make=(scopes:string[],who=owner)=>call(who,'create_api_key($1,$2,$3,30)',[w,'Website',scopes])
 try{
 for(const who of [manager,agent])await assert.rejects(make(['leads:write'],who),{code:'42501'})
 await assert.rejects(make(['admin']),{code:'23514'});await assert.rejects(make([]),{code:'23514'})
 const write=await make(['leads:write']),read=await make(['leads:read'])
 assert.match(write,/^crm_[0-9a-f]{64}$/)
 assert.equal((await db.query("select * from public.api_keys k where k::text like '%'||$1||'%'",[write])).rows.length,0)
 const first=await add(write,'form-1');assert.equal(first.status,'created')
 assert.match(first.id!,/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-/)
 assert.deepEqual(await add(write,'form-1'),{status:'exists',id:first.id});assert.deepEqual(await add(write,'form-2'),{status:'duplicate_phone'})
 assert.deepEqual(await add(write,'form-3','Bad','123'),{error:'invalid_input'})
 assert.deepEqual(await add(read,'form-4'),{error:'not_allowed'});assert.deepEqual(await add('crm_guess','x'),{error:'invalid_key'})
 assert.deepEqual(await anon('api_list_leads($1,null)',[write]),{error:'not_allowed'})
 const list=(await anon('api_list_leads($1,null)',[read])).leads!
 assert.equal(list.length,6);assert.equal(list.find(l=>l.name==='Web Lead')!.consent,'unknown')
 let limited:Reply={}
 // Retried because the clock may move to a new minute between these two calls.
 for(let i=0;i<3&&limited.error!=='rate_limited';i++){
   await db.query("update public.api_keys set minute=date_trunc('minute',clock_timestamp()),calls=60 where hint=$1",[read.slice(-4)])
   limited=await anon('api_list_leads($1,null)',[read])
 }
 assert.equal(limited.error,'rate_limited')
 const id=await call(owner,"(select id from list_api_keys($1) where scopes='{leads:write}')",[w])
 await call(owner,'revoke_api_key($1,$2)',[w,id]);assert.deepEqual(await add(write,'form-9'),{error:'invalid_key'})
 await db.exec("update public.api_keys set expires_at=now()-interval '1 second'");assert.deepEqual(await anon('api_list_leads($1,null)',[read]),{error:'invalid_key'})
 await assert.rejects(anon('check_api_key($1,$2)',[read,'leads:read']),{code:'42501'});await assert.rejects(anon('(select count(*) from public.leads)',[]),{code:'42501'})
 }finally{await db.close()}
})
