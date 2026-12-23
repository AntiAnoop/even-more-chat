import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'

const {owner}=people
test('the starts for forms, carts and orders are checked, narrowed and counted once',async()=>{
 const {db,call,workspace:w}=await demoDatabase()
 try{
 const lead=(await db.query<{id:string}>("select id from public.leads where name='Mira Example'")).rows[0].id,form=randomUUID()
 await call(owner,"save_ad_form($1,$2,'Form',null,true,null)",[w,form])
 const make=async(trigger:object)=>{const id=randomUUID();await call(owner,"save_workflow($1,$2,null,'Flow',$3)",[w,id,JSON.stringify({trigger,steps:[{id:'a',type:'tag',tag:'seen'}]})]);await call(owner,'publish_workflow($1,$2,0)',[w,id]);return id}
 for(const bad of [{type:'form',form:randomUUID()},{type:'order',status:'lost'},{type:'gift'}])await assert.rejects(make(bad),{code:'22023'})
 const flows=[await make({type:'form',form}),await make({type:'order',status:'shipped'}),await make({type:'cart'})]
 const raise=(kind:string,detail:string|null,id=randomUUID())=>db.query('select crm_fake.raise_event($1,$2,$3,$4,$5)',[w,id,kind,lead,detail])
 const ran=async()=>{await runAutomations(db as never);return (await db.query<{n:number}>('select count(r.id)::int n from unnest($1::uuid[]) with ordinality x(id,o) left join crm_fake.runs r on r.workflow_id=x.id group by x.id,x.o order by x.o',[flows])).rows.map(r=>r.n)}
 await raise('form',randomUUID());await raise('order','packed');assert.deepEqual(await ran(),[0,0,0])
 const once=randomUUID();await raise('form',form,once);await raise('form',form,once);await raise('order','shipped');await raise('cart',null);assert.deepEqual(await ran(),[1,1,1])
 }finally{await db.close()}
})
