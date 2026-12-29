import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db}=demo
 const {version}=await call(people.owner,'workspace_setup($1)',[w])
 await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'visits',shown:true}])])
 const {page,click,fits}=await enter(people.owner,360)
 const slot=()=>page.getByRole('button',{name:/^Visit time: /}).first().click()
 await click('Leads');await click('Open lead Mira Example');await click('Book a visit')
 await page.getByLabel('Place',{exact:true}).fill('Green Park')
 await click('Visit day: Tomorrow');await slot();await fits();await shot(page,'visit-book')
 await click('Book visit');await page.getByText('Green Park',{exact:true}).first().waitFor()
 await click('Move visit');await page.getByRole('button',{name:/^Visit time: /}).last().click();await click('Move visit')
 await page.getByRole('button',{name:'Cancel visit',exact:true}).waitFor()
 await click('Back to Leads');await click('Chats');await click('Open conversation with Mira Example')
 await click('Attach and more');await click('Site visit');await click('Send visit details')
 await page.getByText(/Your visit: Green Park/).first().waitFor();await fits()
 assert.equal((await db.query('select count(*)::int n from crm_fake.outbound_intents')).rows[0].n,1)
 await click('Attach and more');await click('Site visit');await click('Book a visit')
 await page.getByLabel('Place',{exact:true}).fill('Second office');await click('Visit day: Tomorrow');await slot();await click('Book visit')
 await page.getByText('Second office',{exact:true}).first().waitFor();await fits()
 assert.equal((await db.query('select count(*)::int n from crm_fake.visits')).rows[0].n,2)
})
