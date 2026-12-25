import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'

const {owner,manager,agent,analyst}=people
type Row={id:string,title:string,step:string|null,details:Record<string,unknown>,lead:string|null,lead_name:string|null,version:number}
type List={total:number,steps:Record<string,number>,records:Row[]}
const cost={id:randomUUID(),label:'Cost',kind:'money',options:[]},made={id:randomUUID(),label:'Bought on',kind:'date',options:[]},part={id:randomUUID(),label:'Part',kind:'select',options:['Motor','Battery']}
const steps=['New','Checking','Closed'].map((name,i)=>({id:randomUUID(),name,done:i===2}))
async function setup(hidden=false){
 const d=await demoDatabase(),{call,workspace:w,db}=d,section=randomUUID()
 const save=(expected:number|null,fields:unknown[]=[cost,made,part],flow:unknown[]=steps,name='Warranty claims',secret=hidden,id=section,who=owner)=>call(who,"save_own_section($1,$2,$3,$4,'tag',$5,$6,$7)",[w,id,expected,name,JSON.stringify(fields),JSON.stringify(flow),secret])
 const put=(who:string,record:string,expected:number|null,lead:string|null,title='Mixer claim',details:object={},step:string|null=null)=>call(who,'save_record($1,$2,$3,$4,$5,$6,$7,$8)',[w,section,record,expected,lead,title,step,JSON.stringify(details)])
 const list=(who:string,step:string|null=null,search='')=>call<List>(who,'own_records($1,$2,$3,$4,0)',[w,section,step,search])
 const lead=async(name:string)=>(await db.query<{id:string}>('select id from public.leads where tenant_id=$1 and name=$2',[w,name])).rows[0].id
 await save(null);return {...d,w,section,save,put,list,lead}
}
test('an owner builds a section, and entries keep to its fields and steps',async()=>{
 const {db,call,w,section,save,put,list,lead}=await setup()
 try{
  await save(null)
  const mira=await lead('Mira Example'),one=randomUUID()
  await put(agent,one,null,null,'Mixer claim',{[cost.id]:1499.5,[made.id]:'2026-11-02',[part.id]:'Motor'});await put(agent,one,null,null,'Mixer claim',{[cost.id]:1499.5,[made.id]:'2026-11-02',[part.id]:'Motor'})
  let r=await list(agent);assert.equal(r.total,1);assert.equal(r.records[0].step,steps[0].id)
  for(const bad of [{[cost.id]:-1},{[cost.id]:1.234},{[cost.id]:'1'},{[made.id]:'2026-02-30'},{[part.id]:'Wheel'},{[randomUUID()]:'x'}])await assert.rejects(put(agent,randomUUID(),null,null,'x',bad),{code:'22023'})
  await assert.rejects(put(agent,randomUUID(),null,null,' '),{code:'22023'});await assert.rejects(put(agent,one,5,null),/refresh_required/);await assert.rejects(put(agent,one,0,null,'x',{},randomUUID()),/refresh_required/)
  await put(owner,one,0,mira,'Mixer claim',{[cost.id]:1499.5,[part.id]:'Motor'},steps[1].id)
  assert.equal((await db.query("select 1 from public.lead_activity where lead_id=$1 and body='Warranty claims: Mixer claim → Checking'",[mira])).rows.length,1)
  assert.equal((await list(owner,steps[1].id)).records[0].lead_name,'Mira Example');assert.equal((await list(owner,steps[0].id)).records.length,0);assert.equal((await list(owner,null,'motor')).total,1);assert.equal((await list(owner,null,'nothing')).total,0)
  // Removing the money field keeps what was typed. A step that is gone sends its entries to the first one.
  await save(0,[part],[steps[0],steps[2]]);r=await list(owner);assert.equal(r.records[0].step,steps[0].id);assert.equal(r.records[0].details[cost.id],1499.5)
  await put(owner,one,r.records[0].version,mira,'Mixer claim',{[part.id]:'Battery'});assert.equal((await list(owner)).records[0].details[cost.id],1499.5)
  await assert.rejects(save(1,[{...part,kind:'text',options:[]}]),{code:'22023'});await assert.rejects(save(0),/refresh_required/)
  await save(1,[part],[]);assert.equal((await list(owner)).records[0].step,null)
  for(const bad of [[{...part,options:[]}],[cost,cost],[{...cost,label:' '}],[{...cost,kind:'code'}],Array.from({length:21},(_,i)=>({...cost,id:randomUUID(),label:'F'+i}))])await assert.rejects(save(2,bad),{code:'22023'})
  await assert.rejects(save(null,[],[],'warranty CLAIMS',false,randomUUID()),{code:'CS001'})
  // It cannot be deleted while something is in it.
  await assert.rejects(call(owner,'delete_own_section($1,$2,2)',[w,section]),{code:'CS002'});await call(owner,'show_own_section($1,$2,2,false)',[w,section]);await assert.rejects(put(agent,randomUUID(),null,null),{code:'SC001'})
  assert.deepEqual(await call(agent,'own_sections($1)',[w]),[]);assert.equal((await call<unknown[]>(owner,'own_sections($1)',[w])).length,1);assert.deepEqual(await call(owner,'lead_records($1,$2)',[w,mira]),[])
  const v=(await list(owner)).records[0].version;await assert.rejects(call(agent,'delete_record($1,$2,$3)',[w,one,v]),{code:'42501'});await call(owner,'delete_record($1,$2,$3)',[w,one,v]);await call(owner,'delete_own_section($1,$2,3)',[w,section])
  for(let i=0;i<10;i++)await save(null,[],[],'Own '+i,false,randomUUID());await assert.rejects(save(null,[],[],'Own 10',false,randomUUID()),{code:'54000'})
 }finally{await db.close()}
})
test('entries follow who may see the lead, and a private section is for owners and managers',async()=>{
 const {db,call,w,section,save,put,list,ids}=await setup()
 try{
  const rows=(await db.query<{id:string,assigned:string|null}>('select id,assigned from public.leads where tenant_id=$1',[w])).rows,theirs=rows.find(l=>l.assigned===ids[agent])!.id
  await db.query("select set_config('crm.automation_owner',$1,false)",[ids[owner]]);await db.query('update public.leads set assigned=$1 where id=$2',[ids[owner],rows.find(l=>l.id!==theirs)!.id]);const other=rows.find(l=>l.id!==theirs)!.id
  const a=randomUUID(),b=randomUUID();await put(owner,a,null,theirs,'Seen');await put(owner,b,null,other,'Not seen');await put(owner,randomUUID(),null,null,'For all')
  assert.deepEqual((await list(agent)).records.map(r=>r.title).sort(),['For all','Seen']);assert.equal((await list(agent)).total,2);assert.equal((await list(owner)).total,3)
  await assert.rejects(put(agent,b,0,other),{code:'42501'});await assert.rejects(put(agent,b,0,theirs),{code:'42501'});await assert.rejects(put(agent,b,0,null),{code:'42501'});await assert.rejects(call(agent,'lead_records($1,$2)',[w,other]),{code:'42501'})
  await assert.rejects(list(analyst),{code:'42501'});assert.deepEqual(await call(analyst,'own_sections($1)',[w]),[]);await assert.rejects(call(applicants.sunrise,'own_sections($1)',[w]),{code:'42501'})
  await assert.rejects(save(0,[],[],'Mine',false,section,manager),{code:'42501'})
  await save(0,[cost],steps,'Warranty claims',true)
  await assert.rejects(list(agent),{code:'42501'});await assert.rejects(put(agent,a,0,theirs),{code:'42501'});assert.deepEqual(await call(agent,'own_sections($1)',[w]),[]);assert.deepEqual(await call(agent,'lead_records($1,$2)',[w,theirs]),[]);assert.ok((await list(manager)).total>=1)
  const before=(await db.query('select 1 from public.lead_activity where lead_id=$1',[theirs])).rows.length;await put(owner,a,0,theirs,'Seen',{},steps[1].id);assert.equal((await db.query('select 1 from public.lead_activity where lead_id=$1',[theirs])).rows.length,before)
 }finally{await db.close()}
})
test('erasing a lead takes its entries, joining passes them on, and the export names them',async()=>{
 const {db,call,w,put,list,lead}=await setup()
 try{
  const mira=await lead('Mira Example'),arjun=await lead('Arjun Example'),version=async(id:string)=>(await db.query<{version:number}>('select version from public.leads where id=$1',[id])).rows[0].version
  await put(owner,randomUUID(),null,mira,'Mixer claim',{[cost.id]:100});await put(owner,randomUUID(),null,arjun,'Fan claim')
  const file=(await call<{lead:{id:string},own_sections:{section:string,title:string,step:string,details:object}[]}[]>(owner,'export_workspace($1,null)',[w])).find(f=>f.lead.id===mira)!.own_sections[0]
  assert.deepEqual([file.section,file.title,file.step,file.details],['Warranty claims','Mixer claim','New',{Cost:100}])
  const [keep,copy]=[randomUUID(),randomUUID()];for(const [id,name] of [[keep,'Tara Example'],[copy,'Tara Copy']])await call(owner,'capture_lead($1,$2,$3,$4,null,null)',[w,id,name,'+919811110099'])
  await put(owner,randomUUID(),null,copy,'Iron claim');await call(owner,'merge_leads($1,$2,$3)',[w,keep,JSON.stringify({[keep]:await version(keep),[copy]:await version(copy)})])
  assert.deepEqual((await call<Row[]>(owner,'lead_records($1,$2)',[w,keep])).map(r=>r.title),['Iron claim']);await call(owner,'erase_lead($1,$2,$3)',[w,keep,await version(keep)])
  await call(owner,'erase_lead($1,$2,$3)',[w,mira,await version(mira)]);assert.deepEqual((await list(owner)).records.map(r=>r.title),['Fan claim'])
 }finally{await db.close()}
})
