import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// Looking at another tab or app, or opening a phone's file picker, hides the page for a moment.
const flip=(page,state)=>page.evaluate(s=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>s==='hidden'});Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>s});document.dispatchEvent(new Event('visibilitychange'))},state)
await withDemo(async({demo,people,enter})=>{
 const owner=await enter(people.owner,360),{page}=owner
 const away=async()=>{await flip(page,'hidden');await page.getByText('Workspace hidden.').waitFor();assert.equal(await page.getByText('Demo Academy').filter({visible:true}).count(),0);await flip(page,'visible')}
 const count=async sql=>(await demo.db.query('select count(*)::int n from '+sql)).rows[0].n
 // A checked import survives, and the button still works.
 await owner.click('More');await owner.click('Import and export')
 await page.getByLabel('Or paste CSV text').fill('First Name;Phone\nTara Away;p:+919811112222\nOld Away;9811113333.0')
 await owner.click('Continue with pasted text');await owner.click('Check rows');await page.getByText('2 ready to import. 0 will be skipped. Press Import to add them.').waitFor()
 await away();await page.getByRole('button',{name:'Import 2 leads',exact:true}).waitFor()
 // Changing something says why the button changed back.
 await owner.click('Assign import to '+people.agent);await page.getByText('You changed something. Check the rows again to import.').waitFor()
 await owner.click('Check rows');await owner.click('Import 2 leads');await page.getByText(/Imported 2 leads/).waitFor()
 assert.equal(await count("public.leads where phone in ('+919811112222','+919811113333')"),2)
 // Nothing left to import is said plainly.
 await page.getByLabel('Or paste CSV text').fill('Name,Phone\nTara Away,98111 12222');await owner.click('Continue with pasted text');await owner.click('Check rows')
 assert.equal(await page.getByRole('button',{name:'Nothing to import'}).isEnabled(),false);await owner.click('Start again');await owner.click('Back to More')
 // A reply draft survives, and an open chat is not marked as read while nobody is looking.
 await owner.click('Chats');await owner.click('Open conversation with Mira Example')
 const reply=page.getByLabel('Reply',{exact:true});await reply.fill('Half written');await away();await reply.waitFor();assert.equal(await reply.inputValue(),'Half written')
 let calls=0;page.on('request',r=>{if(r.url().includes('/rpc/'))calls++})
 await flip(page,'hidden');await page.waitForTimeout(500);calls=0;await page.waitForTimeout(16000);assert.equal(calls,0);await flip(page,'visible')
 await owner.click('Send reply');await page.getByLabel(/^(Accepted by simulator|Delivered|Read)/).first().waitFor()
 // Access lost while away: nothing comes back.
 const agent=await enter(people.agent,360);await agent.click('Open conversation with Sana Example');await flip(agent.page,'hidden')
 await demo.call(people.owner,'remove_agent($1,$2,false)',[demo.workspace,demo.ids[people.agent]]);await flip(agent.page,'visible')
 await agent.page.getByText('No active workspaces.').waitFor();assert.equal(await agent.page.getByText('Sana Example').count(),0)
 assert.deepEqual([...owner.errors,...agent.errors],[])
})
console.log('PASS unfinished work survives leaving the app')
