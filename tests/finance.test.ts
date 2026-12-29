import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {addDays,dayIn} from '../shared/visit.ts'

const {owner,agent,analyst}=people,stale={code:'P0001'},denied={code:'42501'},bad={code:'22023'},today=dayIn('Asia/Kolkata')
type Filing={version:number,papers:{name:string,got:boolean}[],tries:{company:string,state:string,reference:string|null,day:string}[],state:string}
async function setup(){
 const x=await demoDatabase(),{db,call,workspace:w}=x;await db.query("update public.tenants set category='finance' where id=$1",[w])
 const show=async(shown:boolean)=>call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify(['filings','memberships'].map(key=>({key,shown})))]);await show(true)
 const {id:thread,lead_id:lead}=(await db.query<{id:string,lead_id:string}>("select h.id,h.lead_id from crm_fake.threads h join public.leads l on l.id=h.lead_id where h.tenant_id=$1 and l.name='Mira Example'",[w])).rows[0]
 const save=async(needs:unknown=['Salary slips','Bank statement'],id:string=randomUUID(),expected:number|null=null,by=owner,purpose='Home loan')=>{await call(by,'save_filing($1,$2,$3,$4,$5,250000000,$6,$7)',[w,id,expected,lead,purpose,JSON.stringify(needs),'']);return id}
 const get=async(id:string)=>(await call<(Filing&{id:string})[]>(owner,'lead_filings($1,$2)',[w,lead])).find(f=>f.id===id)!
 const attempt=(id:string,expected:number,one:string,state:string,company='Example Bank',by=owner,ref:string|null=null)=>call(by,'save_try($1,$2,$3,$4,$5,null,$6,$7)',[w,id,expected,one,company,state,ref])
 const plan=async(name:string,company:string|null,papers:string[]=[],id:string=randomUUID(),expected:number|null=null)=>{await call(owner,'save_plan($1,$2,$3,$4,1200000,12,$5,$6)',[w,id,expected,name,'',JSON.stringify({company,papers})]);return id}
 return {...x,w,lead,thread,show,save,get,attempt,plan}
}
const using=async(work:(x:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const x=await setup();try{await work(x)}finally{await x.db.close()}}
test('one application goes to several companies, each with its own state',()=>using(async({save,get,attempt,call,w,thread,db})=>{
 const id=await save(),a=randomUUID(),b=randomUUID();await save(undefined,id);await call(owner,"tick_filing($1,$2,0,'Salary slips',true)",[w,id]);await assert.rejects(call(owner,"tick_filing($1,$2,1,'Passport',true)",[w,id]),stale)
 await attempt(id,1,a,'sent','Example Bank',owner,'LN-77');await attempt(id,2,b,'ready','Sample Finance');await assert.rejects(call(owner,"move_filing($1,$2,3,'done')",[w,id]),bad);await attempt(id,3,a,'approved','Example Bank',owner,'LN-77');await attempt(id,4,b,'refused','Sample Finance')
 let f=await get(id);assert.deepEqual(f.tries.map(t=>[t.company,t.state,t.reference,t.day]),[['Example Bank','approved','LN-77',today],['Sample Finance','refused',null,today]])
 // A paper that stays keeps its tick.
 await save(['PAN copy seen','salary slips'],id,5);f=await get(id);assert.deepEqual(f.papers,[{name:'PAN copy seen',got:false},{name:'salary slips',got:true}])
 const body=async(about:boolean)=>{const r=randomUUID(),send=()=>call(owner,'send_filing($1,$2,$3,$4,6,$5)',[w,thread,r,id,about]);assert.equal(await send(),'queued');assert.equal(await send(),'queued');return (await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[r])).rows[0].body}
 assert.match(await body(true),/^Papers for application #1: Home loan\nWe still need:\n• PAN copy seen\nPlease/);assert.match(await body(false),/• Example Bank: approved\n• Sample Finance: not approved\n/)
 const r=await call<{waiting:number,companies:object[]}>(owner,'filing_report($1,30)',[w]);assert.equal(r.waiting,1);assert.deepEqual(r.companies,[{name:'Example Bank',sent:1,approved:1,refused:0},{name:'Sample Finance',sent:1,approved:0,refused:1}])
 await call(owner,"move_filing($1,$2,6,'done')",[w,id]);await assert.rejects(attempt(id,7,a,'sent'),stale);await call(owner,"move_filing($1,$2,7,'open')",[w,id]);await attempt(id,8,b,'remove');assert.equal((await get(id)).tries.length,1)
}))
test('odd applications are refused, and other companies see nothing',()=>using(async({save,attempt,call,w,show})=>{
 for(const needs of [null,'x',['a','A'],[''],[1],Array.from({length:21},(_,i)=>'P'+i)])await assert.rejects(save(needs),bad,JSON.stringify(needs));for(const by of [analyst,applicants.sunrise])await assert.rejects(save([],randomUUID(),null,by),denied)
 const id=await save(),t=randomUUID();for(const [state,company] of [['odd','X'],['remove','X'],['sent','']] as const)await assert.rejects(attempt(id,0,t,state,company),bad);await assert.rejects(attempt(id,1,t,'sent'),stale);await assert.rejects(attempt(id,0,t,'sent','X',applicants.sunrise),denied);await assert.rejects(call(owner,"list_filings($1,'x','',0)",[w]),bad)
 await call(agent,"list_filings($1,'papers','home',0)",[w]);await show(false);await assert.rejects(save(),{code:'SC001'});await assert.rejects(attempt(id,0,t,'sent'),stale)
}))
test('a policy keeps its company, number and own price, and older apps lose nothing',()=>using(async({plan,call,w,lead,db})=>{
 const p=await plan('Health cover','Example Insurance',['Age proof']);await plan('Health cover','Example Insurance',['Age proof'],p);await plan('Health cover','Sample Life');await assert.rejects(plan('health cover','example insurance'),{code:'23505'})
 await call(owner,"save_plan($1,$2,0,'Health cover',1300000,12,'')",[w,p]);const saved=(await call<{id:string,company:string,papers:string[]}[]>(owner,'list_plans($1)',[w])).find(x=>x.id===p)!;assert.deepEqual([saved.company,saved.papers],['Example Insurance',['Age proof']])
 const id=randomUUID();await call(agent,'start_pass($1,$2,$3,$4,null,$5,$6,$7)',[w,id,lead,p,today,1525000,'POL/123']);const row=(await call<{id:string,company:string,number:string,price:number}[]>(owner,'lead_passes($1,$2)',[w,lead])).find(x=>x.id===id)!;assert.deepEqual([row.company,row.number,row.price],['Example Insurance','POL/123',1525000])
 const ahead=await call<{months:{n:number,worth:number}[],companies:{name:string,worth:number}[]}>(owner,'renewals_ahead($1)',[w]);assert.equal(ahead.companies.find(c=>c.name==='Example Insurance')?.worth,1525000);await assert.rejects(call(applicants.sunrise,'renewals_ahead($1)',[w]),denied)
 assert.ok((await db.query("select 1 from public.lead_activity where lead_id=$1 and body='Policy started: Health cover'",[lead])).rows.length)
}))
test('renewal reminders come 30, 15 and 7 days before, on the last day and after it, each once',()=>using(async({plan,call,w,lead,db})=>{
 const p=await plan('Car cover','Example Insurance'),id=randomUUID(),t=randomUUID(),f=randomUUID();await call(owner,"save_template($1,$2,null,'renew_it','en','utility','Your {{plan}} from {{company}} ends.',$3)",[w,t,JSON.stringify({plan:'Car',company:'X'})]);await call(owner,'submit_template($1,$2,0)',[w,t]);await db.query('select crm_fake.review_templates()')
 await call(owner,"save_workflow($1,$2,null,'R',$3)",[w,f,JSON.stringify({trigger:{type:'membership',status:'month'},steps:[{id:'a',type:'template',template:t,mapping:{plan:{from:'order',part:'plan'},company:{from:'order',part:'company'}}}]})]);await call(owner,'publish_workflow($1,$2,0)',[w,f])
 await call(owner,'start_pass($1,$2,$3,$4,null,$5)',[w,id,lead,p,today]);const end=addDays(today,40);await db.query('update crm_fake.passes set ends_on=$2 where id=$1',[id,end])
 const told:string[]=[];for(let n=0;n<=42;n++){const day=addDays(today,n);if((await db.query<{n:number}>('select crm_fake.pass_reminders($1) n',[day+'T12:00:00+05:30'])).rows[0].n)told.push(String(40-n))}
 assert.deepEqual(told,['30','15','7','0','-1']);assert.deepEqual((await db.query<{kind:string}>('select kind from crm_fake.pass_events where pass_id=$1 order by at',[id])).rows.map(r=>r.kind),['started','month','half','soon','last','ended'])
}))
