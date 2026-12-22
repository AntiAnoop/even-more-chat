import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'

type Group={phone:string,leads:{id:string,version:number}[]}
test('merging duplicates keeps everything, only for owners and only for one phone number',async()=>{
 const {db,call,workspace:w}=await demoDatabase(),{owner,manager,agent}=people
 const find=(name:string)=>call<string>(owner,'(select id from leads where name=$1)',[name]),number='+919811112222'
 const list=()=>call<Group[]>(owner,'list_duplicates($1)',[w])
 const versions=(g:Group)=>JSON.stringify(Object.fromEntries(g.leads.map(l=>[l.id,l.version])))
 const merge=(who:string,keep:string,v:string)=>call(who,'merge_leads($1,$2,$3)',[w,keep,v])
 const consent=(id:string)=>call<string>(owner,'lead_consent($1,$2)',[w,id])
 try{
 assert.deepEqual(await list(),[])
 const mira=await find('Mira Example'),kabir=await find('Kabir Example'),copy=randomUUID()
 await call(owner,'capture_lead($1,$2,$3,$4,$5,null)',[w,copy,'Mira Copy',number,'Website'])
 await db.query('update public.leads set phone=$2 where id=$1',[mira,number])
 await db.query("update public.leads set tags='{hot}' where id=$1",[copy]);await db.query("update public.leads set tags='{bba,hot}' where id=$1",[mira])
 // One field differs, one is empty on the kept lead, and one is only on the kept lead.
 const [course,city,hostel]=[randomUUID(),randomUUID(),randomUUID()]
 for(const [n,[id,label,kind]] of [[course,'Course','text'],[city,'City','text'],[hostel,'Hostel','checkbox']].entries())
   await db.query('insert into public.lead_fields(tenant_id,id,label,kind,position) values($1,$2,$3,$4,$5)',[w,id,label,kind,100+n])
 await db.query('update public.leads set details=$2 where id=$1',[copy,JSON.stringify({[course]:'MBA',[city]:'Pune'})])
 await db.query('update public.leads set details=$2 where id=$1',[mira,JSON.stringify({[course]:'BBA',[city]:'',[hostel]:true})])
 await call(owner,'add_note($1,$2,$3,$4)',[w,copy,randomUUID(),'Copy note'])
 await call(owner,'add_task($1,$2,$3,$4,$5)',[w,copy,randomUUID(),'Copy task',new Date().toISOString()])
 await call(owner,'record_consent($1,$2,$3,true,$4)',[w,copy,randomUUID(),'Signed form'])
 const [group]=await list();assert.equal(group.leads.length,2)
 for(const who of [manager,agent]){
   await assert.rejects(call(who,'list_duplicates($1)',[w]),{code:'42501'});await assert.rejects(merge(who,mira,versions(group)),{code:'42501'})
 }
 // Different numbers, a stale version, or a lead outside the workspace change nothing.
 const stop=(await db.query<{version:number}>('select version from public.leads where id=$1',[kabir])).rows[0].version
 await assert.rejects(merge(owner,mira,JSON.stringify({...JSON.parse(versions(group)),[kabir]:stop})),{code:'22023'})
 await assert.rejects(merge(owner,mira,JSON.stringify({...JSON.parse(versions(group)),[copy]:99})),{code:'P0001'})
 await assert.rejects(merge(owner,mira,JSON.stringify({...JSON.parse(versions(group)),[randomUUID()]:0})),{code:'P0001'})
 await assert.rejects(merge(owner,kabir,versions(group)),{code:'22023'})
 assert.equal((await list()).length,1)
 await merge(owner,mira,versions(group));assert.deepEqual(await list(),[])
 const lead=(await db.query<{name:string,source:string,tags:string[]}>('select name,source,tags from public.leads where id=$1',[mira])).rows[0]
 assert.deepEqual([lead.name,lead.source,lead.tags],['Mira Example','Website',['bba','hot']])
 assert.deepEqual((await db.query<{details:object}>('select details from public.leads where id=$1',[mira])).rows[0].details,{[course]:'BBA',[city]:'Pune',[hostel]:true})
 assert.equal((await db.query<{body:string}>("select body from public.lead_activity where lead_id=$1 and body like 'Merged%'",[mira])).rows[0].body,'Merged with duplicate: Mira Copy\nIt also had: Course: MBA')
 const file=JSON.stringify(await call(owner,'export_lead($1,$2)',[w,mira]))
 for(const part of ['Copy note','Copy task','Signed form','Merged with duplicate: Mira Copy','BBA admissions'])assert.ok(file.includes(part),part)
 assert.equal(await consent(mira),'granted')
 // No row anywhere still points at the merged lead, apart from the tombstone.
 const {rows}=await db.query<{t:string}>("select format('%I.%I',n.nspname,c.relname) t from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid and a.attname='lead_id' where c.relkind='r' and n.nspname in ('public','crm_fake')")
 assert.ok(rows.length>=7)
 for(const {t} of rows)assert.equal((await db.query(`select 1 from ${t} where lead_id=$1`,[copy])).rows.length,t==='crm_fake.erased_leads'?1:0,t)
 await assert.rejects(call(owner,'capture_lead($1,$2,$3,$4,null,null)',[w,copy,'Mira Copy',number]),{code:'22023'})
 // A STOP on either record stays after merging.
 await db.query('update public.leads set phone=$2 where id=$1',[kabir,'+919833334444'])
 const again=randomUUID();await call(owner,'capture_lead($1,$2,$3,$4,null,null)',[w,again,'Kabir New','+919833334444'])
 await merge(owner,again,versions((await list())[0]));assert.equal(await consent(again),'stopped')
 // Evidence is still immutable outside a merge.
 await assert.rejects(db.query("update public.consent_events set evidence='changed'"),{code:'42501'})
 }finally{await db.close()}
})
