import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID as id} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations,simulatorRound} from '../server/automation.ts'
import {dispatchCampaigns} from '../server/campaigns.ts'
import {recipes,type Graph} from '../shared/automation.ts'
import {remove} from '../shared/canvas.ts'
import {dueIn,phone,validPhone} from '../shared/crm.ts'
import {parseCsv,toCsv} from '../shared/csv.ts'

// Every logic fault the data audit of 23 December 2026 found stays fixed.
type Config={version:number,stages:{id:string,name:string}[],fields:{id:string,label:string,kind:string,options:string[]}[]}
async function open(){
 const d=await demoDatabase(),{db,call,workspace:w}=d,{owner}=people
 const all=async<T extends object>(sql:string,args:unknown[]=[])=>(await db.query<T>(sql,args)).rows
 const one=async<T extends object>(sql:string,args:unknown[]=[])=>(await all<T>(sql,args))[0]
 const line=(await one<{phone:string}>('select phone from crm_fake.numbers where tenant_id=$1',[w])).phone
 const lead=async(name:string,number:string|null=null,agent:string|null=null)=>await call(owner,'capture_lead($1,$2,$3,$4,null,$5)',[w,id(),name,number,agent]) as string
 const says=async(contact:string,body:string)=>{await db.query("select crm_fake.ingest($1,$2,$3,'text',$4,now())",[line,id(),contact,body])}
 const flow=async(name:string,graph:object)=>{const f=id();await call(owner,'save_workflow($1,$2,null,$3,$4)',[w,f,name,JSON.stringify(graph)]);await call(owner,'publish_workflow($1,$2,0)',[w,f]);return f}
 const out=async(contact:string)=>(await all<{body:string}>('select o.body from crm_fake.outbound_intents o join crm_fake.threads h on h.id=o.thread_id where h.contact=$1 order by o.created_at',[contact])).map(r=>r.body)
 const config=async()=>await call(owner,'crm_config($1)',[w]) as Config
 return {db,call,w,ids:d.ids,owner,all,one,lead,says,flow,out,config}
}
const message=(n:string,text:string)=>({id:n,type:'message',text}),inbound=(keyword='')=>({type:'inbound',keyword})
const ask=(n:string)=>({id:n,type:'ask',text:'Need?',options:[{label:'Fees',go:'next'},{label:'Visit',go:'end'}]})
test('two quick messages do not make the bot skip its welcome or miscount an answer',async()=>{
 const {db,says,flow,out,all}=await open(),c=id()
 await flow('W',{trigger:inbound(),steps:[message('s1','WELCOME'),ask('s2')]})
 await says(c,'Hello');await says(c,'I want to know about MBA');await simulatorRound(db);await simulatorRound(db)
 const sent=await out(c);assert.equal(sent.length,2);assert.equal(sent[0],'WELCOME');assert.match(sent[1],/^Need\?/)
 assert.equal((await all("select from crm_fake.run_log where detail like 'Answer%'")).length,0);await db.close()
})
test('somebody inside an automation that was turned off gets the current one',async()=>{
 const {db,call,w,owner,says,flow,out,one}=await open(),c=id()
 const old=await flow('Old',{trigger:inbound(),steps:[ask('s1')]});await says(c,'Hello');await simulatorRound(db)
 const {version}=await one<{version:number}>('select version from workflows where id=$1',[old]);await call(owner,'switch_workflow($1,$2,$3,false)',[w,old,version])
 await flow('New',{trigger:inbound('price'),steps:[message('s1','PRICE BOT')]});await says(c,'price please');await simulatorRound(db)
 assert.equal((await out(c)).at(-1),'PRICE BOT');assert.equal((await one<{reason:string}>('select reason from crm_fake.runs where workflow_id=$1',[old])).reason,'turned_off');await db.close()
})
test('quick stage moves each start their own automation once',async()=>{
 const {db,call,w,owner,lead,flow,config,all,one}=await open(),stages=(await config()).stages.slice(1,3)
 for(const s of stages)await flow(s.name,{trigger:{type:'stage',stage:s.id},steps:[{id:'s1',type:'task',title:'Task '+s.name,days:0}]})
 const l=await lead('A Example');await runAutomations(db)
 for(const s of stages)await call(owner,'move_lead($1,$2,$3,$4)',[w,l,(await one<{version:number}>('select version from leads where id=$1',[l])).version,s.name])
 await runAutomations(db);await runAutomations(db)
 assert.deepEqual((await all<{title:string}>('select title from tasks where lead_id=$1',[l])).map(t=>t.title).sort(),stages.map(s=>'Task '+s.name).sort());await db.close()
})
test('a lead keeps a choice that the owner renamed, and choices keep their order',async()=>{
 const {db,call,w,owner,lead,config,one}=await open()
 const save=async(fields:object[])=>{await call(owner,'save_fields($1,$2,$3)',[w,(await config()).version,JSON.stringify(fields)]);return (await config()).fields}
 const [f]=await save([{label:'Interest',kind:'select',options:['Hot','Warm','Cold']}]);assert.deepEqual(f.options,['Hot','Warm','Cold'])
 const l=await lead('A Example','+919811111111')
 const put=async(number:string,value:string)=>call(owner,"update_lead($1,$2,$3,'A Example',$4,null,'{}',$5)",[w,l,(await one<{version:number}>('select version from leads where id=$1',[l])).version,number,JSON.stringify({[f.id]:value})])
 await put('+919811111111','Hot');await save([{...f,options:['Very hot','Warm','Cold']}]);await put('+919811111112','Hot');await put('+919811111112','Warm')
 await assert.rejects(put('+919811111112','Hot'),{code:'22023'});await db.close()
})
test('merging keeps the only agent and the tags of the lead that stays',async()=>{
 const {db,call,w,ids,owner,lead,one}=await open(),n='+919811111113',a=await lead('Kept',n),b=await lead('Double',n,ids[people.agent])
 const tags=(p:string)=>Array.from({length:15},(_,i)=>p+i)
 await db.query('update leads set tags=$2 where id=$1',[a,tags('a')]);await db.query('update leads set tags=$2 where id=$1',[b,tags('b')])
 const v=async(l:string)=>(await one<{version:number}>('select version from leads where id=$1',[l])).version
 await call(owner,'merge_leads($1,$2,$3)',[w,a,JSON.stringify({[a]:await v(a),[b]:await v(b)})])
 const kept=await one<{assigned:string,tags:string[]}>('select assigned,tags from leads where id=$1',[a])
 assert.equal(kept.assigned,ids[people.agent]);assert.equal(kept.tags.length,20);assert.ok(tags('a').every(t=>kept.tags.includes(t)))
 assert.match((await one<{body:string}>("select body from lead_activity where lead_id=$1 and body like 'Merged%'",[a])).body,/Tags: b/);await db.close()
})
test('a refused row does not block a later good row',async()=>{
 const {db,call,w,owner}=await open()
 const result=await call(owner,'import_leads($1,$2,$3,null,false)',[w,id(),JSON.stringify([{name:'',phone:'+919811111114'},{name:'Good',phone:'+919811111114'},{name:'Again',phone:'+919811111114'}])]) as {rows:string[]}
 assert.deepEqual(result.rows,['bad_name','ready','repeated']);await db.close()
})
test('erasing somebody settles a campaign message that was never confirmed',async()=>{
 const {db,call,w,owner,lead,one}=await open(),l=await lead('A Example','+919822229999'),t=id(),c=id()
 await call(owner,'record_consent($1,$2,$3,true,$4)',[w,l,id(),'signed form'])
 await call(owner,"save_template($1,$2,null,'offer','en','marketing','Hello offer','{}')",[w,t]);await call(owner,'submit_template($1,$2,0)',[w,t]);await db.query('select crm_fake.review_templates()')
 await call(owner,"save_campaign($1,$2,null,'C',$3,null,null,'{}')",[w,c,t]);const {digest,version}=await call(owner,'preview_campaign($1,$2)',[w,c]) as {digest:string,version:number}
 await call(owner,'confirm_campaign($1,$2,$3,$4,null)',[w,c,version,digest]);await dispatchCampaigns(db)
 const state=async()=>(await one<{state:string}>("select r.state from crm_fake.reservations r where r.resource='outbound'")).state
 assert.equal(await state(),'unknown')
 await call(owner,'erase_lead($1,$2,$3)',[w,l,(await one<{version:number}>('select version from leads where id=$1',[l])).version]);assert.equal(await state(),'settled')
 assert.deepEqual(await one('select reserved,committed from crm_fake.quota_windows where resource=$1 and tenant_id=$2',['outbound',w]),{reserved:0,committed:1});await db.close()
})
test('removing a step in the middle leaves the other branches alone',()=>{
 const graph=recipes['Welcome menu'].graph as Graph,next=remove(graph,'s3'),fees=next.steps.find(s=>s.id==='s2')
 assert.equal(next.steps.length,graph.steps.length-1);assert.ok(fees&&'go' in fees&&fees.go==='s6')
})
test('Indian numbers, spreadsheets and late evenings are read correctly',()=>{
 for(const v of ['+91 09876543210','+91 (0) 98765 43210','98765 43210','09876543210'])assert.equal(phone(v),'+919876543210')
 for(const v of ['+91987654321','+9198765432101'])assert.equal(validPhone(v),false)
 for(const v of ['+919876543210','+14155550123',''])assert.equal(validPhone(v),true)
 const rows=[['Name','Note'],['@riya.insta','=5 lakh'],['-Dash',"it's"]];assert.deepEqual(parseCsv(toCsv(rows)),rows)
 assert.deepEqual(parseCsv('Name,City\nMira, "Pune, MH"'),[['Name','City'],['Mira','Pune, MH']])
 const night=new Date(2026,11,23,23,20);assert.ok(dueIn(0,night)>night);assert.equal(dueIn(0,night).getDate(),23)
})
