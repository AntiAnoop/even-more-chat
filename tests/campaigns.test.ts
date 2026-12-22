import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {dispatchCampaigns} from '../server/campaigns.ts'
import {simulatorRound} from '../server/automation.ts'

type Preview={version:number,ready:number,units:number,excluded:Record<string,number>,examples:{name:string,body:string}[],digest:string}
type Listed={id:string,state:string,version:number,counts:Record<string,number>,skipped:Record<string,number>}
test('campaigns reach only consenting leads, once, and stop when told to',async()=>{
 const {db,ids,call,as,workspace:w}=await demoDatabase()
 const {owner,manager,agent,analyst}=people,denied={code:'42501'},invalid={code:'22023'},stale={code:'P0001'}
 const add=async(name:string,phone:string|null,given=true)=>{
   const id=randomUUID();await call(owner,'capture_lead($1,$2,$3,$4,null,$5)',[w,id,name,phone,ids[agent]])
   if(given)await call(agent,"record_consent($1,$2,$3,true,'Signed form')",[w,id,randomUUID()])
   return id
 }
 const stop=(lead:string)=>call(agent,"record_consent($1,$2,$3,false,'Asked by phone')",[w,lead,randomUUID()])
 const template=async(who:string,body:string,samples={},id=randomUUID())=>{
   await call(who,'save_template($1,$2,null,$3,$4,$5,$6,$7)',[w,id,'fee_offer','en','marketing',body,JSON.stringify(samples)])
   await call(who,'submit_template($1,$2,0)',[w,id]);return id
 }
 const campaign=async(who:string,tpl:string,mapping:object,tag:string|null=null,id=randomUUID())=>{
   await call(who,'save_campaign($1,$2,null,$3,$4,null,$5,$6)',[w,id,'New term',tpl,tag,JSON.stringify(mapping)]);return id
 }
 const preview=(who:string,id:string)=>call<Preview>(who,'preview_campaign($1,$2)',[w,id])
 const confirm=(who:string,id:string,p:Preview,at:Date|null=null)=>call(who,'confirm_campaign($1,$2,$3,$4,$5)',[w,id,p.version,p.digest,at])
 const get=async(id:string,who=owner)=>(await call<Listed[]>(who,'list_campaigns($1)',[w])).find(c=>c.id===id)!
 const control=async(id:string,command:string,who=owner)=>call(who,'control_campaign($1,$2,$3,$4)',[w,id,(await get(id)).version,command])
 try{
 const a=await add('Asha {{course}}','+919811111111'),b=await add('Bala','+919811111112'),c=await add('Chitra','+919811111113')
 await add('Bala again','+919811111112',false);await add('No consent','+919811111114',false);await add('No phone',null,false)

 // Only owners and managers. Unknown placeholders and missing samples are refused.
 for(const who of [agent,analyst]){await assert.rejects(template(who,'Hi'),denied);await assert.rejects(call(who,'list_campaigns($1)',[w]),denied)}
 await assert.rejects(template(owner,'Hi {{Name}}'),invalid);await assert.rejects(template(owner,'Hi {{name}}'),invalid)
 const tpl=await template(owner,'Hi {{name}}, {{course}} seats are open.',{name:'Mira',course:'BBA'})
 await assert.rejects(campaign(owner,tpl,{}),invalid)
 const bad=await template(owner,'Offer /reject')
 await dispatchCampaigns(db)
 const states=Object.fromEntries((await call<{id:string,state:string}[]>(owner,'list_templates($1)',[w])).map(t=>[t.id,t.state]))
 assert.equal(states[tpl],'approved');assert.equal(states[bad],'rejected')
 await assert.rejects(call(owner,'save_template($1,$2,2,$3,$4,$5,$6,$7)',[w,tpl,'fee_offer','en','marketing','Changed','{}']),stale)

 // The preview explains exclusions, and lead data is never treated as a placeholder.
 const mapping={name:{from:'name'},course:{from:'text',text:'MBA'}}
 const first=await campaign(owner,tpl,mapping)
 let p=await preview(owner,first)
 assert.equal(p.ready,3)
 assert.deepEqual(p.excluded,{opted_out:1,no_phone:5,no_consent:1,same_phone:1})
 assert.equal(p.examples[0].body,'Hi Asha {{course}}, MBA seats are open.')
 const missing=await campaign(owner,tpl,{name:{from:'name'}})
 assert.equal((await preview(owner,missing)).ready,0)
 await assert.rejects(confirm(owner,missing,await preview(owner,missing)),invalid)
 await assert.rejects(preview(manager,first),denied)

 // An audience that changed after the preview must be previewed again.
 await stop(c)
 await assert.rejects(confirm(owner,first,p),stale)
 assert.equal((await get(first)).state,'draft')
 p=await preview(owner,first);assert.equal(p.ready,2)
 await confirm(owner,first,p);await confirm(owner,first,p)

 // Consent is checked again just before each send.
 await stop(b)
 assert.deepEqual(await dispatchCampaigns(db),{sent:1,skipped:1});assert.deepEqual(await dispatchCampaigns(db),{})
 let done=await get(first)
 assert.equal(done.state,'completed');assert.deepEqual(done.counts,{sent:1,skipped:1});assert.deepEqual(done.skipped,{no_consent:1})
 await assert.rejects(control(first,'cancel'),stale)

 // Pause and cancel stop unsent messages. A schedule is respected.
 for(let i=0;i<5;i++){
   const id=await add('Bulk '+i,'+91982222222'+i);await call(agent,`update_lead($1,$2,0,$3,$4,null,'{bulk}','{}')`,[w,id,'Bulk '+i,'+91982222222'+i])
 }
 const start=async(tag:string,who=owner,at:Date|null=null)=>{const id=await campaign(who,tpl,mapping,tag);await confirm(who,id,await preview(who,id),at);return id}
 const second=await start('bulk')
 assert.deepEqual(await dispatchCampaigns(db,2),{sent:2})
 await control(second,'pause');assert.deepEqual(await dispatchCampaigns(db),{})
 await control(second,'resume');assert.deepEqual(await dispatchCampaigns(db,1),{sent:1})
 await control(second,'cancel');assert.deepEqual(await dispatchCampaigns(db),{})
 assert.deepEqual((await get(second)).counts,{sent:3,cancelled:2})
 const later=await start('bulk',owner,new Date(Date.now()+3600000))
 assert.deepEqual(await dispatchCampaigns(db),{});await control(later,'cancel')

 // Rejected sends release the limit. Uncertain ones hold it and are not repeated.
 for(const phone of ['+919833330000','+919833339999']){const id=await add('Odd '+phone,phone);await call(agent,`update_lead($1,$2,0,$3,$4,null,'{odd}','{}')`,[w,id,'Odd',phone])}
 const odd=await start('odd',manager)
 assert.deepEqual(await dispatchCampaigns(db),{rejected:1,unknown:1});assert.deepEqual(await dispatchCampaigns(db),{})
 assert.deepEqual((await get(odd)).counts,{rejected:1,unknown:1})
 assert.equal((await get(first,manager)),undefined)
 const usage=await as(ids[owner],async tx=>(await tx.query<{committed:number,held:number}>('select committed::int,held::int from demo_usage($1)',[w])).rows[0])
 assert.deepEqual(usage,{committed:4,held:1})

 // Campaigns leave a fifth of the limit for replies, and replies still go out.
 await db.exec("insert into crm_fake.capacity_policy values('outbound',clock_timestamp(),100,10)")
 const full=await start('bulk')
 assert.deepEqual(await dispatchCampaigns(db),{sent:3,limit:2})
 const thread=await call(owner,`(select thread_id from demo_inbox($1) where lead_name='Mira Example')`,[w])
 await call(agent,'demo_reply($1,$2,$3,$4)',[w,thread,randomUUID(),'Hello'])
 assert.deepEqual(await simulatorRound(db),{reconciled:0,outcomes:{sent:1},automations:{events:{},advanced:0},campaigns:{limit:2},webhooks:{delivered:0,failed:0}})
 assert.equal((await get(full)).state,'running')
 // An interrupted send becomes unknown, never a second attempt.
 await db.exec("insert into crm_fake.capacity_policy values('outbound',clock_timestamp(),100,50)")
 const next=(await db.query<{id:string}>("select id from crm_fake.recipients where state='pending' limit 1")).rows[0].id
 await db.query('select * from crm_fake.begin_recipient($1,$2)',[w,next])
 await db.exec("update crm_fake.recipients set started_at=now()-interval '6 minutes' where state='sending'")
 assert.deepEqual(await dispatchCampaigns(db),{sent:1})
 assert.equal((await db.query<{state:string}>('select state from crm_fake.recipients where id=$1',[next])).rows[0].state,'unknown')
 // STOP received in chat blocks the lead even with recorded consent.
 const mira=await call(owner,"(select id from leads where name='Mira Example')")
 await call(agent,`update_lead($1,$2,0,'Mira Example','+919844444444',null,'{mira}','{}')`,[w,mira])
 await call(agent,"record_consent($1,$2,$3,true,'Signed form')",[w,mira,randomUUID()])
 const last=await start('mira')
 await db.query("select crm_fake.ingest(n.phone,$2,h.contact,'opt_out','STOP',now()) from crm_fake.numbers n join crm_fake.threads h using(tenant_id,phone) where h.id=$1",[thread,randomUUID()])
 assert.deepEqual(await dispatchCampaigns(db),{skipped:1});assert.deepEqual((await get(last)).skipped,{opted_out:1})
 for(const table of ['public.campaigns','public.templates','crm_fake.recipients'])await assert.rejects(as(ids[owner],tx=>tx.query('select * from '+table)),denied)
 assert.ok(a)
 }finally{await db.close()}
})
