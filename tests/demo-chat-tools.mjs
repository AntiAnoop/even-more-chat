import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {withDemo} from './app.mjs'

await withDemo(async({demo,people,enter,until,shot})=>{
 const {db,call,ids,workspace:w}=demo,lead=name=>call(people.owner,'(select id from leads where name=$1)',[name]),sent=async()=>(await db.query('select body,state from crm_fake.outbound_intents order by created_at')).rows
 const act=(who,sql,args)=>call(who,sql,args),busy=(s,name)=>s.page.getByRole('button',{name,exact:true}).isDisabled()
 // An owner on a phone writes saved replies and lets agents pick up chats.
 const owner=await enter(people.owner,360),{page,click,fits}=owner
 await click('More');await click('Saved replies');await page.getByText('No saved replies yet').waitFor();await fits();await shot(page,'saved-empty-phone')
 await click('New saved reply');await page.getByLabel('Short name').fill('Fees');await page.getByLabel('Text',{exact:true}).fill('Hello {{course}}');await page.getByText(/Remove the other braces/).waitFor();assert.equal(await busy(owner,'Save reply'),true)
 await page.getByLabel('Text',{exact:true}).fill('Hello ');await click("Add lead's name");await page.getByLabel('Text',{exact:true}).pressSequentially(', the BBA fee is 90,000 a year.');await fits();await shot(page,'saved-edit-phone');await click('Save reply')
 await page.getByText('Hello {{name}}, the BBA fee is 90,000 a year.').waitFor();await click('New saved reply');await page.getByLabel('Short name').fill('FEES');await page.getByText('Another saved reply has this name.').waitFor()
 await page.getByLabel('Short name').fill('Hours');await page.getByLabel('Text',{exact:true}).fill('We are open from 10 to 6.');await click('Save reply');await page.getByText('We are open from 10 to 6.').waitFor()
 await click('Edit Hours');await page.getByLabel('Text',{exact:true}).fill('We are open from 9 to 6.');await click('Save reply');await page.getByText('We are open from 9 to 6.').waitFor()
 await page.getByRole('switch',{name:'Agents can pick up chats nobody has',checked:false}).click();await page.getByRole('switch',{name:'Agents can pick up chats nobody has',checked:true,disabled:false}).waitFor();await fits();await shot(page,'saved-phone')
 // An agent uses one. It joins the draft, carries the name, and nothing is sent.
 const agent=await enter(people.agent,360),reply=agent.page.getByLabel('Reply',{exact:true})
 await agent.click('Open conversation with Mira Example');await agent.click('Attach and more');await agent.click('Saved replies');await agent.page.getByLabel('Use Hours').waitFor();await agent.fits();await shot(agent.page,'chat-replies-phone')
 await agent.page.getByLabel('Search saved replies').fill('bba');await agent.page.getByLabel('Use Hours').waitFor({state:'detached'});await agent.click('Use Fees');assert.equal(await reply.inputValue(),'Hello Mira Example, the BBA fee is 90,000 a year.')
 await agent.click('Attach and more');await agent.click('Saved replies');await agent.click('Use Hours');assert.equal(await reply.inputValue(),'Hello Mira Example, the BBA fee is 90,000 a year.\nWe are open from 9 to 6.');assert.deepEqual(await sent(),[]);await agent.fits();await shot(agent.page,'chat-draft-phone')
 await agent.click('Attach and more');await agent.page.getByRole('button',{name:'Add a team note',exact:true}).waitFor();assert.equal(await agent.page.getByRole('button',{name:'Assign this chat',exact:true}).count(),0);await agent.fits();await shot(agent.page,'chat-menu-phone');await agent.click('Close menu')
 await agent.click('Back to Chats');await agent.click('More');assert.equal(await agent.page.getByRole('button',{name:'Saved replies',exact:true}).count(),0);await agent.click('Chats')
 // The reply window is closed. The reasons are explained first, then the template goes out once.
 await agent.click('Open conversation with Riya Example');await agent.page.getByText(/24-hour reply window has closed/).waitFor();await agent.click('Attach and more');await agent.page.getByRole('button',{name:'Send a template',exact:true}).waitFor();assert.equal(await agent.page.getByRole('button',{name:'Saved replies',exact:true}).count(),0);await agent.fits();await shot(agent.page,'closed-phone')
 await agent.click('Send a template');await agent.page.getByText(/There is no approved template yet/).waitFor();await agent.click('Close send a template')
 const template=randomUUID();await act(people.owner,"save_template($1,$2,null,'visit_note','en','utility','Hello {{name}}, see you at {{place}}.',$3,$4,$5,'Demo Academy')",[w,template,JSON.stringify({name:'Sam',place:'Pune'}),JSON.stringify([{type:'reply',text:'Confirm'}]),JSON.stringify({type:'text',text:'Your visit'})])
 await act(people.owner,'submit_template($1,$2,0)',[w,template]);await db.query('select crm_fake.review_templates()')
 await agent.click('Attach and more');await agent.click('Send a template');await agent.click('Use template visit_note');assert.equal(await busy(agent,'See the message'),true);await agent.page.getByLabel('Text for place').fill('our office');await agent.fits();await shot(agent.page,'template-fill-phone')
 await agent.click('See the message');await agent.page.getByText(/This lead has no phone number/).waitFor();assert.equal(await agent.page.getByRole('button',{name:'Send this message',exact:true}).count(),0);await agent.fits();await shot(agent.page,'template-refused-phone')
 const riya=await lead('Riya Example');await db.query("update public.leads set phone='+919812312312' where id=$1",[riya]);await agent.click('Edit what fills the template');await agent.click('See the message');await agent.page.getByText(/No marketing permission is recorded/).waitFor()
 await act(people.agent,"record_consent($1,$2,$3,true,'Signed form')",[w,riya,randomUUID()]);await agent.click('Edit what fills the template');await agent.click('See the message');await agent.page.getByText(/Hello Riya Example, see you at our office/).waitFor();await agent.fits();await shot(agent.page,'template-preview-phone')
 // The answer is lost. Trying again sends one message.
 let lose=true
 await agent.page.route('**/rpc/send_chat_template',async route=>{
   if(route.request().method()!=='POST'||!lose)return route.fallback()
   lose=false;await agent.page.evaluate(([url,options])=>fetch(url,options).then(r=>r.text()),[route.request().url(),{method:'POST',headers:route.request().headers(),body:route.request().postData()}]).catch(()=>{})
   await route.abort()
 })
 await agent.click('Send this message');await agent.page.getByText(/No confirmation received/).waitFor();assert.equal(await busy(agent,'Close send a template'),true);assert.equal((await sent()).length,1)
 await agent.click('Check again');await agent.page.getByRole('button',{name:'Attach and more',exact:true}).waitFor();await until(agent,'Refresh messages',()=>agent.page.getByLabel(/^(Accepted by simulator|Delivered|Read)/).first())
 assert.equal((await sent()).length,1);await agent.page.getByText(/Your visit/).waitFor();await agent.fits();await shot(agent.page,'template-sent-phone')
 await agent.click('Back to Chats');await agent.click('Open conversation with Kabir Example');await agent.page.getByText(/This contact opted out/).waitFor();await agent.click('Attach and more');await agent.page.getByRole('button',{name:'Add a team note',exact:true}).waitFor();assert.equal(await agent.page.getByRole('button',{name:'Send a template',exact:true}).count(),0);await agent.click('Back to Chats')
 // The owner gives a chat to nobody. The agent loses it, and gets it back only by picking it up.
 await click('Back to More');await click('Chats');await click('Open conversation with Sana Example');await page.getByRole('button',{name:'Attach and more',exact:true}).waitFor();await fits();await shot(page,'owner-chat-phone');await click('Attach and more');await click('Assign this chat');await page.getByRole('button',{name:'Assign chat to '+people.agent,exact:true}).waitFor();await fits();await shot(page,'assign-phone')
 await click('Assign chat to nobody');await page.getByRole('button',{name:'Attach and more',exact:true}).waitFor()
 const arjun=await lead('Arjun Example'),version=async id=>(await db.query('select version from public.leads where id=$1',[id])).rows[0].version;const give=async to=>act(people.owner,'assign_lead($1,$2,$3,$4)',[w,arjun,await version(arjun),to]);await give(null)
 // Losing a lead reloads the agent's workspace, so sign in again on a wide screen.
 const wide=await enter(people.agent,1280);await wide.click('Show chats without an agent');await wide.page.getByLabel('Search conversations').fill('sana');await wide.page.getByLabel('Pick up chat with Arjun Example').waitFor({state:'detached'});await wide.page.getByLabel('Search conversations').fill('');await wide.page.getByLabel('Pick up chat with Sana Example').waitFor()
 assert.equal(await wide.page.getByText(/MBA fee structure/).count(),0);await wide.fits();await shot(wide.page,'pick-up-desktop')
 // Somebody else is first for one of them.
 await act(people.owner,"set_access($1,$2,'agent','south')",[w,ids[people.manager]]);await give(ids[people.manager])
 await wide.click('Pick up chat with Arjun Example');await wide.page.getByText('Someone else picked this up.').waitFor()
 await wide.click('Pick up chat with Sana Example');await wide.page.getByText(/MBA fee structure/).first().waitFor();await wide.page.getByLabel('Reply',{exact:true}).waitFor()
 assert.equal((await db.query("select assigned from public.leads where name='Sana Example'")).rows[0].assigned,ids[people.agent]);await wide.click('Attach and more');await wide.click('Saved replies');await wide.page.getByLabel('Use Fees').waitFor();await wide.fits();await shot(wide.page,'chat-desktop')
 await wide.click('Close saved replies');await wide.click('Attach and more');await wide.click('Send a template');await wide.click('Use template visit_note');await wide.page.getByLabel('Text for place').fill('the main gate');await wide.fits();await shot(wide.page,'template-desktop')
 const small=await enter(people.agent,360);await small.click('Show chats without an agent');await small.page.getByText('No chats are waiting').waitFor();await give(null);await small.click('Refresh Chats');await small.page.getByLabel('Pick up chat with Arjun Example').waitFor();await small.fits();await shot(small.page,'pick-up-phone')
 assert.deepEqual([...owner.errors,...agent.errors,...wide.errors,...small.errors],[])
 console.log('PASS saved replies, templates in a chat, assigning and picking up')
})
