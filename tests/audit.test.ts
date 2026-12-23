import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID as id} from 'node:crypto'
import {demoDatabase,showcase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'
import {dispatchCampaigns} from '../server/campaigns.ts'
import {dispatchReplies} from '../server/fake-provider.ts'
import {toCsv} from '../shared/csv.ts'

// Every hole the security audit of 23 December 2026 found stays closed.
const {owner,manager,agent}=people,X='+919800000004',filled=JSON.stringify({name:{from:'name'},course:{from:'text',text:'MBA'}})
async function open(){
 const d=await demoDatabase();await showcase(d)
 const one=async<T extends object>(sql:string,args:unknown[]=[])=>(await d.db.query<T>(sql,args)).rows[0]
 const receive=async()=>{for(;;){const {rows}=await d.db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()');if(!rows.length)return}}
 const renumber=async(who:string,lead:string,phone:string)=>d.call(who,"update_lead($1,$2,(select version from leads where id=$2),'Kabir Example',$3,null,'{}','{}')",[d.workspace,lead,phone])
 const kabir=(await one<{id:string}>("select id from leads where name='Kabir Example'")).id;await renumber(owner,kabir,X)
 return {...d,w:d.workspace,one,receive,renumber,kabir}
}
const denied={code:'42501'}
test('a STOP survives a change of number, and covers every chat of the person',async()=>{
 const {db,call,w,one,receive,renumber,kabir}=await open(),line=(await one<{phone:string}>('select phone from crm_fake.numbers')).phone
 const adChat=async()=>{await db.query("select crm_fake.receive_ad_chat($1,$2,$3,'Kabir',$4,'Hello',clock_timestamp(),'{}')",[w,line,id(),X]);await receive()}
 // A second chat of the same person.
 const first=(await one<{id:string}>('select id from crm_fake.threads where lead_id=$1',[kabir])).id;await adChat()
 const second=(await one<{id:string}>('select id from crm_fake.threads where lead_id=$1 and id<>$2',[kabir,first])).id
 assert.equal((await call(agent,'demo_thread($1,$2)',[w,second]) as {reply:string}).reply,'opted_out');assert.equal(await call(agent,'demo_reply($1,$2,$3,$4)',[w,second,id(),'Hi']),'blocked')
 // The number moves to a new lead.
 await renumber(agent,kabir,'+919800009994');const fresh=id();await call(agent,"capture_lead($1,$2,'Kabir New',$3,null,null)",[w,fresh,X])
 assert.equal(await call(agent,'lead_consent($1,$2)',[w,fresh]),'stopped');await assert.rejects(call(agent,'record_consent($1,$2,$3,true,$4)',[w,fresh,id(),'form']),/customer_opted_out/)
 const c=id();await call(owner,'save_campaign($1,$2,null,$3,$4,null,null,$5)',[w,c,'Offer',(await one<{id:string}>('select id from templates')).id,filled])
 const {digest}=await call(owner,'preview_campaign($1,$2)',[w,c]) as {digest:string};await call(owner,'confirm_campaign($1,$2,0,$3,null)',[w,c,digest]);await dispatchCampaigns(db,50)
 assert.equal((await one<{n:number}>("select count(*)::int n from crm_fake.recipients where phone=$1 and state='sent'",[X])).n,0)
 await db.close()
})
test('closing and reopening keeps the rights the owner set, and a paused person can be removed',async()=>{
 const {db,call,w,ids}=await open()
 await call(owner,"set_right($1,$2,'export',false)",[w,ids[agent]]);await call(owner,"set_right($1,$2,'campaigns',false)",[w,ids[manager]])
 await call(owner,"close_workspace($1,'Demo Academy')",[w]);await call(owner,'remove_agent($1,$2,false)',[w,ids[people.analyst]]);await call(owner,'reopen_workspace($1)',[w])
 await assert.rejects(call(agent,'export_leads($1,null)',[w]),denied);await assert.rejects(call(manager,'list_campaigns($1)',[w]),denied);await assert.rejects(call(people.analyst,'my_notices($1)',[w]),denied)
 // Leaving and coming back still starts from the normal rights.
 await call(owner,'remove_agent($1,$2,false)',[w,ids[agent]]);assert.ok((await db.query<{v:boolean}>('select may_export v from memberships where user_id=$1',[ids[agent]])).rows[0].v)
 await db.close()
})
test('a file is always named after its real kind',async()=>{
 const {db,w,one,receive}=await open(),chat=(await one<{id:string}>("select t.id from crm_fake.threads t join leads l on l.id=t.lead_id where l.name='Mira Example'")).id
 for(const [name,start,kept] of [['invoice.html','%PDF-1','invoice.html.pdf'],['Fees\u202efdp.exe','%PDF-1','Feesfdp.exe.pdf'],['Fees 2027.PDF','%PDF-1','Fees 2027.PDF'],['photo.hta','\xff\xd8\xff','photo.hta.jpg'],['फ़ीस.pdf','%PDF-1','फ़ीस.pdf'],['x'.repeat(120)+'.pdf','%PDF-1','x'.repeat(96)+'.pdf']]){
   const {v}=await one<{v:string}>('select crm_fake.practice_file($1,$2,$3,$4,null) v',[w,chat,Buffer.from(start,'latin1').toString('base64'),name])
   assert.equal((await one<{name:string}>('select name from crm_fake.chat_files where id=$1',[v])).name,kept);await receive()
 }
 await db.close()
})
test('every export is recorded, also one that starts in the middle',async()=>{
 const {db,call,w,one}=await open(),n=async()=>(await one<{n:number}>("select count(*)::int n from access_history where event='leads exported'")).n
 await call(agent,"export_leads($1,'00000000-0000-0000-0000-000000000000')",[w]);assert.equal(await n(),1)
 await call(agent,"export_leads($1,'00000000-0000-0000-0000-000000000000')",[w]);assert.equal(await n(),1);await call(agent,'export_leads($1,null)',[w]);assert.equal(await n(),2)
 await db.close()
})
test('without the campaign right, notices and reports say nothing about campaigns',async()=>{
 const {db,call,w,ids,one}=await open(),c=id()
 await call(manager,'save_campaign($1,$2,null,$3,$4,null,null,$5)',[w,c,'Secret offer',(await one<{id:string}>('select id from templates')).id,filled])
 const {digest}=await call(manager,'preview_campaign($1,$2)',[w,c]) as {digest:string};await call(manager,'confirm_campaign($1,$2,0,$3,null)',[w,c,digest]);await dispatchCampaigns(db,50)
 assert.match(JSON.stringify(await call(manager,'my_notices($1)',[w])),/Secret offer/)
 await call(owner,"set_right($1,$2,'campaigns',false)",[w,ids[manager]])
 assert.doesNotMatch(JSON.stringify(await call(manager,'my_notices($1)',[w])),/Secret offer/);assert.equal((await call(manager,'workspace_report($1,30)',[w]) as {campaigns:unknown}).campaigns,null)
 await db.close()
})
test('a queued bot message stays when its author may no longer run automations',async()=>{
 const {db,call,w,ids,one,receive}=await open(),f=id(),line=(await one<{phone:string}>('select phone from crm_fake.numbers')).phone
 await call(manager,"save_workflow($1,$2,null,'F',$3)",[w,f,JSON.stringify({trigger:{type:'inbound'},steps:[{id:'a',type:'message',text:'BOT'}]})]);await call(manager,'publish_workflow($1,$2,0)',[w,f])
 const {contact}=await one<{contact:string}>("select t.contact from crm_fake.threads t join leads l on l.id=t.lead_id where l.name='Mira Example'")
 await db.query("select crm_fake.ingest($1,$2,$3,'text','q',now())",[line,id(),contact]);await receive();await runAutomations(db)
 assert.equal((await one<{state:string}>("select state from crm_fake.outbound_intents where body='BOT'")).state,'queued')
 await call(owner,"set_right($1,$2,'campaigns',false)",[w,ids[manager]]);await dispatchReplies(db)
 assert.equal((await one<{state:string}>("select state from crm_fake.outbound_intents where body='BOT'")).state,'cancelled')
 await db.close()
})
test('exported cells cannot become formulas in any spreadsheet',()=>{
 const out=(v:string)=>toCsv([[v]])
 for(const v of ['=1+1',' =1+1','\uFF1D1+1','-1+1','@x'])assert.equal(out(v),"'"+v)
 for(const v of ['x;=1+1','x\t=1+1'])assert.equal(out(v),`"${v}"`)
 for(const v of ['+919800000004','-12.5','Mira'])assert.equal(out(v),v)
})
