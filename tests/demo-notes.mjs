import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

await withDemo(async({demo,people,enter,shot})=>{
 const agent=await enter(people.agent,360),{page}=agent
 const label=page.getByText('Note · only your team sees this'),field=page.getByLabel('Note for your team'),reply=page.getByLabel('Reply',{exact:true})
 const count=async(from)=>(await demo.db.query('select count(*)::int n from '+from)).rows[0].n
 await agent.click('Open conversation with Mira Example')
 // Two separate fields with two separate buttons. Saving a note leaves the reply draft alone and sends nothing.
 await reply.fill('Reply draft');await agent.click('Attach and more');await agent.click('Add a team note')
 assert.equal(await page.getByRole('button',{name:'Save note',exact:true}).isEnabled(),false)
 await field.fill('Father pays the fees');await agent.fits();await shot(page,'notes-writing-phone')
 await agent.click('Save note');await page.getByText('Father pays the fees',{exact:true}).waitFor();await label.waitFor()
 assert.equal(await field.count(),0);assert.equal(await reply.inputValue(),'Reply draft');assert.equal(await count('crm_fake.outbound_intents'),0)
 // A lost answer keeps the text locked, and trying again saves one note.
 let lose=false
 await page.route('**/rpc/add_conversation_note',async route=>{
   if(route.request().method()!=='POST'||!lose)return route.fallback()
   // Reaches the server through the page, which knows this run's own port. Only the answer is lost.
   lose=false;await page.evaluate(([url,options])=>fetch(url,options).then(r=>r.text()),[route.request().url(),{method:'POST',headers:route.request().headers(),body:route.request().postData()}]).catch(()=>{})
   await route.abort()
 })
 await agent.click('Attach and more');await agent.click('Add a team note');await field.fill('Call after six');lose=true
 await agent.click('Save note');await page.getByText(/No confirmation received/).waitFor()
 assert.equal(await field.isEditable(),false);assert.equal(await count("crm_fake.thread_notes where body='Call after six'"),1)
 await agent.click('Try saving note again');await page.getByText('Call after six',{exact:true}).waitFor()
 await agent.click('Refresh messages');assert.equal(await count("crm_fake.thread_notes where body='Call after six'"),1)
 // Notes and messages share one time order.
 await agent.click('Send reply');await page.getByLabel(/^(Accepted by simulator|Delivered|Read)/).first().waitFor()
 const text=await page.locator('body').innerText(),at=['BBA admissions','Father pays','Call after six','Reply draft'].map(t=>text.indexOf(t));assert.deepEqual(at,[...at].sort((a,b)=>a-b));assert.ok(at[0]>=0)
 await agent.fits();await shot(page,'notes-phone')
 // Removing asks first.
 await agent.click('Remove note: Father pays the fees');await agent.click('Keep note');await agent.click('Remove note: Father pays the fees')
 await agent.click('Remove note');await page.getByText('Father pays the fees',{exact:true}).waitFor({state:'detached'})
 // Still possible when replies are not.
 for(const [name,why] of [['Kabir',/This contact opted out/],['Riya',/24-hour reply window has closed/]]){
   await agent.click('Back to Chats');await agent.click(`Open conversation with ${name} Example`);await page.getByText(why).waitFor()
   assert.equal(await reply.count(),0);await agent.click('Attach and more');await agent.click('Add a team note');await field.fill('Visited for '+name);await agent.click('Save note');await page.getByText('Visited for '+name,{exact:true}).waitFor()
 }
 await agent.fits();await shot(page,'notes-closed-phone')
 await agent.click('Back to Chats');await page.getByLabel('Search conversations').waitFor();assert.equal(await page.getByText('Visited for').count(),0)
 // Notes older than the first page appear with their own messages, and one removed there goes away.
 const mira=await demo.call(people.owner,"(select thread_id from demo_inbox($1) where lead_name='Mira Example')",[demo.workspace])
 await demo.db.query(`with added as (insert into crm_fake.inbound(tenant_id,phone,external_id,contact,kind,body,occurred_at)
   select h.tenant_id,h.phone,gen_random_uuid(),h.contact,'text','Old '||n,now()-make_interval(hours=>n) from crm_fake.threads h,generate_series(1,60) n where h.id=$1 returning tenant_id,id)
   insert into crm_fake.messages(tenant_id,thread_id,inbound_id) select tenant_id,$1,id from added`,[mira])
 for(const [body,hours] of [['Ancient note',500],['Early note',55.5]])await demo.db.query('insert into crm_fake.thread_notes(tenant_id,id,thread_id,author,at,body) values($1,gen_random_uuid(),$2,$3,now()-make_interval(secs=>$4::float8*3600),$5)',[demo.workspace,mira,demo.ids[people.agent],hours,body])
 const owner=await enter(people.owner,1280)
 await owner.click('Open conversation with Mira Example');await owner.page.getByText('Call after six',{exact:true}).waitFor()
 await owner.page.getByText(people.agent,{exact:false}).first().waitFor()
 assert.equal(await owner.page.getByText('Early note',{exact:true}).count(),0)
 await owner.click('Load older messages');await owner.page.getByText('Early note',{exact:true}).waitFor()
 // Someone else removes a note on an older page. Refreshing starts again from the latest page, so it goes too.
 await demo.db.query("insert into crm_fake.thread_notes(tenant_id,id,thread_id,author,at,body) values($1,gen_random_uuid(),$2,$3,now()-interval '56 hours','Gone soon')",[demo.workspace,mira,demo.ids[people.agent]])
 await owner.click('Refresh messages');await owner.page.getByText('Early note',{exact:true}).waitFor({state:'detached'});await owner.click('Load older messages');await owner.page.getByText('Gone soon',{exact:true}).waitFor()
 await demo.db.query("update crm_fake.thread_notes set body=null where body='Gone soon'")
 await owner.click('Refresh messages');await owner.page.getByText('Gone soon',{exact:true}).waitFor({state:'detached'});await owner.click('Load older messages');await owner.page.getByText('Early note',{exact:true}).waitFor()
 for(const note of ['Ancient note','Early note','Call after six'])assert.equal(await owner.page.getByText(note,{exact:true}).count(),1,note)
 const old=await owner.page.locator('body').innerText();assert.ok(old.indexOf('Old 56')<old.indexOf('Early note')&&old.indexOf('Early note')<old.indexOf('Old 55')&&old.indexOf('Ancient note')<old.indexOf('Old 60'))
 await owner.click('Remove note: Early note');await owner.click('Remove note');await owner.page.getByText('Early note',{exact:true}).waitFor({state:'detached'})
 assert.equal(await owner.page.getByText('Ancient note',{exact:true}).count(),1)
 await owner.fits();await shot(owner.page,'notes-desktop')
 assert.deepEqual([...agent.errors,...owner.errors],[])
 console.log('PASS conversation notes on phone and desktop')
})
