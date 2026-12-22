import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'

const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const pdf=Buffer.from('%PDF-1.4\nexample').toString('base64')
type Item={id:string,body:string,state:string|null,file:{type:string,name:string,size:number}|null}
async function setup(){
 const d=await demoDatabase(),{call,workspace:w,db}=d,{owner}=people
 const chat=(name:string)=>call(owner,'(select thread_id from demo_inbox($1) where lead_name=$2)',[w,name])
 const send=(who:string,thread:string,data=png,title='photo.png',caption:string|null=null,id=randomUUID())=>call(who,'send_file($1,$2,$3,$4,$5,$6)',[w,thread,id,data,title,caption])
 const items=async(thread:string)=>(await call<{items:Item[]}>(owner,'demo_thread($1,$2)',[w,thread])).items
 const read=(who:string,thread:string,id:string)=>call<{type:string,data:string}|null>(who,'read_file($1,$2,$3)',[w,thread,id])
 const count=async()=>(await db.query<{n:number}>('select count(*)::integer n from crm_fake.chat_files')).rows[0].n
 return {...d,...people,w,chat,send,items,read,count}
}
test('files go with a message, once, and only for people of that chat',async()=>{
 const {db,call,w,chat,send,items,read,count,owner,agent,manager,analyst}=await setup(),invalid={code:'22023'},denied={code:'42501'}
 try{
 const mira=await chat('Mira Example'),arjun=await chat('Arjun Example'),id=randomUUID()
 assert.equal(await send(agent,mira,png,'a/b\\photo.png',null,id),'queued')
 assert.equal(await send(agent,mira,png,'a/b\\photo.png',null,id),'queued');assert.equal(await count(),1)
 const shown=(await items(mira)).find(i=>i.id===id)!;assert.deepEqual([shown.body,shown.file!.type,shown.file!.name],['📷 Photo','image/png','abphoto.png'])
 assert.equal((await read(manager,mira,id))!.data,png)
 // The same request with something else, or an ID already used by a text, is refused.
 assert.equal(await send(agent,mira,pdf,'x.pdf',null,id),'conflict')
 const text=randomUUID();await call(owner,'demo_reply($1,$2,$3,$4)',[w,mira,text,'📷 Photo']);assert.equal(await send(owner,mira,png,'p.png',null,text),'conflict');assert.equal(await count(),1)
 const doc=randomUUID();assert.equal(await send(owner,arjun,pdf,'Fees.pdf','Our fees',doc),'queued');assert.equal((await items(arjun)).find(i=>i.id===doc)!.body,'Our fees')
 // A file is only reachable through its own chat.
 assert.equal(await read(owner,mira,doc),null)
 for(const bad of [Buffer.from('<svg/>').toString('base64'),'%%%%',png.slice(1),Buffer.concat([Buffer.from('%PDF-'),Buffer.alloc(1048572)]).toString('base64')])await assert.rejects(send(owner,mira,bad),invalid)
 await assert.rejects(send(analyst,mira),denied);await assert.rejects(read(analyst,mira,id),denied)
 await call(owner,'assign_lead($1,$2,$3,null)',[w,await call(owner,"(select id from leads where name='Mira Example')"),await call(owner,"(select version from leads where name='Mira Example')")])
 await assert.rejects(read(agent,mira,id),denied);await assert.rejects(send(agent,mira),denied)
 // STOP blocks files like any message, and nothing is stored.
 const n=await count();assert.equal(await send(owner,await chat('Kabir Example')),'blocked');assert.equal(await count(),n)
 }finally{await db.close()}
})
test('files follow erasing, clean-up, and the space limit',async()=>{
 const {db,call,w,chat,send,items,read,count,owner}=await setup()
 try{
 const mira=await chat('Mira Example'),arjun=await chat('Arjun Example')
 const got=(await db.query<{id:string}>('select crm_fake.practice_file($1,$2,$3,$4,null) id',[w,mira,pdf,'marks.pdf'])).rows[0].id
 for(;;){const {rows}=await db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()');if(!rows.length)break}
 assert.equal((await items(mira)).find(i=>i.id===got)!.body,'📄 marks.pdf');assert.equal((await read(owner,mira,got))!.type,'application/pdf')
 const own=randomUUID();await send(owner,arjun,png,'p.png',null,own)
 const lead=async(name:string)=>(await db.query<{id:string,version:number}>('select id,version from public.leads where name=$1',[name])).rows[0]
 const m=await lead('Mira Example');assert.deepEqual((await call<{files:{name:string}[]}>(owner,'export_lead($1,$2)',[w,m.id])).files.map(f=>f.name),['marks.pdf'])
 await call(owner,'erase_lead($1,$2,$3)',[w,m.id,m.version]);assert.equal(await count(),1)
 // Waiting messages keep their file; after that it goes with the text.
 await db.query("update crm_fake.chat_files set created_at=now()-interval '91 days'");await db.query('select crm_fake.clean_up(100)');assert.equal(await count(),1)
 await db.query("update crm_fake.outbound_intents set state='cancelled' where id=$1",[own]);await db.query('select crm_fake.clean_up(100)');assert.equal(await count(),0);assert.equal(await read(owner,arjun,own),null)
 // 40 MB for a workspace.
 await db.query("insert into crm_fake.chat_files(tenant_id,id,thread_id,type,name,bytes) select $1,gen_random_uuid(),$2,'image/png','x',decode(repeat('00',1048576),'hex') from generate_series(1,40)",[w,arjun])
 const before=(await db.query<{n:number}>("select count(*)::integer n from crm_fake.outbound_intents")).rows[0].n
 await assert.rejects(send(owner,arjun),{code:'54000'});assert.equal((await db.query<{n:number}>("select count(*)::integer n from crm_fake.outbound_intents")).rows[0].n,before)
 }finally{await db.close()}
})
test('the demo data for trying every page loads',async()=>{
 const d=await setup();const {showcase}=await import('../server/demo.ts')
 try{
 await showcase(d);assert.equal(await d.count(),1)
 assert.equal((await d.call<unknown[]>(d.owner,'list_saved_replies($1)',[d.w])).length,2)
 assert.equal((await d.call<{state:string}[]>(d.owner,'list_templates($1)',[d.w]))[0].state,'approved')
 }finally{await d.db.close()}
})
