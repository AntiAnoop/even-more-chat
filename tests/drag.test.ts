import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'

const setup=async()=>{const d=await demoDatabase();return {...d,w:d.workspace,...people}}
test('the server checks drawn lines and places, and follows them for real',async()=>{
 const {db,call,w,owner}=await setup(),invalid={code:'22023'}
 try{
 const m=(id:string,more:object={})=>({id,type:'message',text:id,...more}),flow=(...steps:object[])=>({trigger:{type:'inbound',keyword:'route'},steps})
 const save=async(graph:object)=>{const id=randomUUID();await call(owner,'save_workflow($1,$2,null,$3,$4)',[w,id,'Drawn',JSON.stringify(graph)]);return id}
 for(const bad of [flow(m('a',{go:'a'})),flow(m('a'),m('b',{go:'a'})),flow(m('a',{go:'zz'})),flow(m('a',{go:5})),flow(m('a',{go:null})),flow(m('a',{x:1})),flow(m('a',{x:'1',y:2})),flow(m('a',{x:-1,y:2})),flow(m('a',{x:1,y:20001}))])
   await assert.rejects(save(bad),invalid,JSON.stringify(bad))
 const graph=flow(m('a',{go:'c',x:300,y:40}),m('b'),{id:'c',type:'tag',tag:'drawn',go:'end'},m('d'))
 const tried=await call<{end:string,trace:{step:number}[]}>(owner,'simulate_workflow($1,$2,null,$3,11,$4)',[w,JSON.stringify(graph),[],[]])
 assert.deepEqual([tried.end,tried.trace.map(t=>t.step)],['done',[1,3]])
 // A real run takes the same path as the test.
 const id=await save(graph);await call(owner,'publish_workflow($1,$2,0)',[w,id])
 await db.query("select crm_fake.ingest(h.phone,gen_random_uuid(),h.contact,'text','my route',now()) from crm_fake.threads h join leads l on l.tenant_id=h.tenant_id and l.id=h.lead_id where l.name='Mira Example'")
 for(;;){const {rows}=await db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()');if(!rows.length)break}
 await runAutomations(db)
 const {rows}=await db.query<{step:number}>('select g.step from crm_fake.run_log g join crm_fake.runs r on r.tenant_id=g.tenant_id and r.id=g.run_id where r.workflow_id=$1 order by g.step',[id])
 assert.deepEqual(rows.map(r=>r.step),[1,3])
 }finally{await db.close()}
})
test('the lead board counts and shows only what the person may see',async()=>{
 const {db,call,w,owner,agent,analyst}=await setup()
 try{
 type Column={stage:string,total:number,leads:{name:string}[]}
 const board=(who:string,search='')=>call<Column[]>(who,'lead_board($1,$2)',[w,search]),total=(b:Column[])=>b.reduce((n,c)=>n+c.total,0)
 for(let i=0;i<23;i++)await call(owner,'capture_lead($1,$2,$3,null,null,null)',[w,randomUUID(),'Nobody '+i])
 const all=await board(owner);assert.deepEqual(all.map(c=>c.stage),['New','Contacted','Qualified','Closed'])
 assert.equal(total(all),await call(owner,'(select count(*)::integer from leads)'));assert.equal(all[0].leads.length,20);assert.ok(all[0].total>20)
 // Leads nobody has stay hidden from an agent, in the totals too.
 const mine=await board(agent);assert.equal(total(mine),await call(agent,'(select count(*)::integer from leads)'));assert.ok(!mine.some(c=>c.leads.some(l=>l.name.startsWith('Nobody'))))
 assert.equal(total(await board(analyst)),await call(analyst,'(select count(*)::integer from leads)'))
 assert.equal(total(await board(owner,'mira')),1);assert.equal(total(await board(owner,'%')),0)
 assert.deepEqual(await call(owner,'lead_board($1,null)',[randomUUID()]),[])
 }finally{await db.close()}
})
