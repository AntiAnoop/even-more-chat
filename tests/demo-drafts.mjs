import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// Unsent words survive leaving a chat and losing the connection. A lost answer never sends twice.
await withDemo(async({demo,people,enter,shot})=>{
 const s=await enter(people.agent,360),{page,click}=s,reply=page.getByLabel('Reply',{exact:true}),sent=async text=>(await demo.db.query('select count(*)::int n from crm_fake.outbound_intents where body=$1',[text])).rows[0].n
 const open=async()=>{await click('Open conversation with Mira Example');await reply.waitFor()}
 await open();await reply.fill('We open at nine');await click('Back to Chats');await page.getByText('Draft:').waitFor();await page.getByText('We open at nine').waitFor();await shot(page,'draft-list')
 await click('Open conversation with Sana Example');await reply.waitFor();assert.equal(await reply.inputValue(),'');await click('Back to Chats')
 // Offline: every customer detail goes, and only the unsent words come back.
 await open();await page.context().setOffline(true);await page.getByText(/Offline. Workspace data/).waitFor();assert.equal(await page.getByText('Mira Example').count(),0);assert.equal(await page.getByText('We open at nine').count(),0)
 await page.context().setOffline(false);await page.getByText('Draft:').waitFor();await open();assert.equal(await reply.inputValue(),'We open at nine')
 // The server gets the reply, but its answer is lost. Leaving and coming back keeps the same send.
 let cut=true;await page.route('**/rpc/demo_reply',async route=>{if(!cut)return route.fallback();cut=false;const b=route.request().postDataJSON();await demo.call(people.agent,'demo_reply($1,$2,$3,$4)',[b.workspace,b.thread,b.request,b.message]);await route.abort()})
 await click('Send reply');await page.getByText('No confirmation received.',{exact:false}).waitFor();await click('Back to Chats');await open()
 await page.getByText('No confirmation received.',{exact:false}).waitFor();assert.equal(await reply.inputValue(),'We open at nine')
 await page.getByRole('button',{name:'Check again',exact:true}).click();for(let i=0;i<40&&await reply.inputValue();i++)await page.waitForTimeout(100)
 assert.equal(await reply.inputValue(),'')
 assert.equal(await sent('We open at nine'),1);await click('Back to Chats');assert.equal(await page.getByText('Draft:').count(),0)
 // Signing out drops them, also for the next person on this device.
 await open();await reply.fill('Private words');await click('Back to Chats');await page.getByText('Draft:').waitFor();await click('More');await click('Sign out');await page.getByLabel('Password').waitFor()
 await page.getByLabel('Email').fill(people.agent);await page.getByLabel('Password').fill('x');await click('Sign in');await click('Open workspace');await page.getByText('Mira Example').first().waitFor();assert.equal(await page.getByText('Draft:').count(),0)
 await open();assert.equal(await reply.inputValue(),'')
 assert.deepEqual(s.errors.filter(e=>!/Failed to (load|fetch)|ERR_/.test(String(e))),[])
 console.log('PASS drafts')
})
