import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {simulatorRound} from '../server/automation.ts'

test('an owner can export or erase one lead, and STOP survives',async()=>{
 const {db,call,workspace:w}=await demoDatabase(),{owner,manager,agent}=people
 const find=(name:string)=>call<string>(owner,'(select id from leads where name=$1)',[name])
 const version=async(id:string)=>(await db.query<{version:number}>('select version from public.leads where id=$1',[id])).rows[0].version
 const add=(id:string,name:string,number:string|null)=>call(owner,'capture_lead($1,$2,$3,$4,null,null)',[w,id,name,number])
 const consent=(id:string)=>call<string>(owner,'lead_consent($1,$2)',[w,id])
 // Reads every table that belongs to a workspace, so data added by later migrations is checked too.
 const holding=async(text:string)=>{
   const {rows}=await db.query<{t:string}>("select format('%I.%I',n.nspname,c.relname) t from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname in ('public','crm_fake')")
   const found:string[]=[]
   for(const {t} of rows)if((await db.query<{n:number}>(`select count(*)::int n from ${t} x where to_jsonb(x)::text like '%'||$1||'%'`,[text])).rows[0].n)found.push(t)
   return found.sort()
 }
 try{
 const mira=await find('Mira Example'),number='+919811112222',thread=await call<string>(owner,"(select thread_id from demo_inbox($1) where lead_name='Mira Example')",[w])
 await db.query('update public.leads set phone=$2 where id=$1',[mira,number])
 await call(agent,'add_note($1,$2,$3,$4)',[w,mira,randomUUID(),'zebra-note'])
 await call(agent,'add_task($1,$2,$3,$4,$5)',[w,mira,randomUUID(),'zebra-task',new Date().toISOString()])
 await call(agent,'record_consent($1,$2,$3,true,$4)',[w,mira,randomUUID(),'zebra-proof'])
 await call(agent,'demo_reply($1,$2,$3,$4)',[w,thread,randomUUID(),'zebra-reply'])
 // The same person fills in an ad form and gives an answer about permission.
 const form=randomUUID();await call(owner,"save_ad_form($1,$2,'Form',null,true,null,null,$3)",[w,form,JSON.stringify({question:'Offers?',answers:['Yes']})])
 for(const [submission,said] of [['ad-1','Yes'],['ad-2','zebra-answer']])await db.query("select crm_fake.receive_ad_lead($1,$2,$3,'Mira Example',$4,clock_timestamp(),'{}',$5)",[w,form,submission,number,JSON.stringify({'Offers?':said})])
 assert.equal(await consent(mira),'withdrawn');const print=(await db.query<{v:string}>('select crm_fake.number_digest($1,$2)::text v',[w,number])).rows[0].v;assert.deepEqual(await holding(print),['crm_fake.ad_leads'])
 // A product they were sent, an order, and a cart from an outside shop.
 const kit=randomUUID();await call(owner,"save_product($1,$2,null,'zebra-kit',null,'',100,null,null,null,true,null,false)",[w,kit])
 await call(agent,'send_product($1,$2,$3,$4,$5)',[w,thread,randomUUID(),kit,'zebra-words']);const order=randomUUID()
 await call(agent,"save_order($1,$2,$3,null,$4,0,0,'zebra-road','zebra-wish',100)",[w,mira,order,JSON.stringify([{product:kit,quantity:1}])])
 const shop=(what:string,id:string)=>db.query(`select crm_fake.receive_${what}($1,$2,'Mira Example',$3,now()-interval '1 hour',$4) v`,[w,id,number,JSON.stringify([{name:'zebra-bag',quantity:1,price:100}])]).then(r=>(r.rows[0] as {v:string}).v)
 await shop('cart','c1');await shop('order','o1')
 for(const who of [manager,agent]){
   await assert.rejects(call(who,'export_lead($1,$2)',[w,mira]),{code:'42501'})
   await assert.rejects(call(who,'erase_lead($1,$2,$3)',[w,mira,await version(mira)]),{code:'42501'})
 }
 // Nothing is removed while a reply is waiting to go out, or when the lead has changed.
 await assert.rejects(call(owner,'erase_lead($1,$2,$3)',[w,mira,await version(mira)]),{code:'55006'})
 await simulatorRound(db)
 // The assistant's summary of this chat holds their name and words.
 const setup={person:null,cap:50,hours:'any',opens:9,closes:18,notice:null},summary=randomUUID();await call(owner,"save_assistant_settings($1,coalesce((assistant_page($1)->>'version')::integer,0),'suggest',$2,null)",[w,JSON.stringify(setup)])
 await call(agent,"ask_assistant($1,$2,$3,'summary',null,'en',null)",[w,thread,summary]);await simulatorRound(db);assert.ok((await holding('Mira Example')).includes('crm_fake.assistant_requests'))
 await assert.rejects(call(owner,'erase_lead($1,$2,$3)',[w,mira,99]),{code:'P0001'})
 const file=JSON.stringify(await call(owner,'export_lead($1,$2)',[w,mira]))
 for(const part of [number,'Mira Example','zebra-note','zebra-task','zebra-proof','zebra-answer','zebra-reply','zebra-road','zebra-wish','zebra-bag','BBA admissions'])assert.ok(file.includes(part),part)
 assert.ok(!file.includes('Arjun'))
 assert.ok((await holding('zebra-')).length>=4)
 const others=(await db.query<{n:number}>("select count(*)::int n from crm_fake.inbound where body<>'[erased]'")).rows[0].n
 const mine=(await db.query<{n:number}>('select count(*)::int n from crm_fake.messages where thread_id=$1',[thread])).rows[0].n
 await call(owner,'erase_lead($1,$2,$3)',[w,mira,await version(mira)])
 // The product itself is the shop's, not theirs.
 assert.deepEqual(await holding('zebra-kit'),['public.products']);await call(owner,'remove_product($1,$2,0)',[w,kit])
 for(const part of ['zebra-',number,order,'Mira Example',print])assert.deepEqual(await holding(part),[],part)
 // Only IDs remain: the tombstone and the owner's history.
 assert.deepEqual(await holding(mira),['crm_fake.erased_leads','public.access_history'])
 assert.equal((await db.query<{n:number}>("select count(*)::int n from crm_fake.inbound where body<>'[erased]'")).rows[0].n,others-mine)
 // The shop sends the same cart and order again: nobody comes back.
 assert.deepEqual([await shop('cart','c1'),await shop('order','o1')],['exists','exists']);assert.deepEqual(await holding(number),[])
 // Repeating is safe, and the same ID cannot come back.
 await call(owner,'erase_lead($1,$2,0)',[w,mira]);await assert.rejects(add(mira,'Mira Example',number),{code:'22023'})
 const again=randomUUID();await add(again,'New Mira',number);assert.equal(await consent(again),'unknown')
 // Kabir sent STOP. A new record with the same number is still stopped, in this workspace only.
 const kabir=await find('Kabir Example'),blocked='+919833334444'
 await db.query('update public.leads set phone=$2 where id=$1',[kabir,blocked]);assert.equal(await consent(kabir),'stopped')
 await call(owner,'erase_lead($1,$2,$3)',[w,kabir,await version(kabir)])
 const back=randomUUID();await add(back,'Kabir Again',blocked);assert.equal(await consent(back),'stopped')
 await assert.rejects(call(owner,'record_consent($1,$2,$3,true,$4)',[w,back,randomUUID(),'Signed form']),{code:'22023'})
 // Consent evidence for everyone else is still immutable.
 await call(owner,'record_consent($1,$2,$3,true,$4)',[w,again,randomUUID(),'Signed form'])
 await assert.rejects(db.query('delete from public.consent_events'),{code:'42501'})
 }finally{await db.close()}
})
