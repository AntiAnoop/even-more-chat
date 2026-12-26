import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The owner adds a ready-made section with one tap, looks at another business, and an agent uses it. A private one stays with the owner.
await withDemo(async({demo,people,enter,shot})=>{
 await demo.db.query("update public.tenants set category='education' where id=$1",[demo.workspace])
 const {page,click,fits}=await enter(people.owner,360),see=text=>page.getByText(text,{exact:true}).first().waitFor()
 await click('More');await click('Sections');await see('Ready-made sections');await see('Visa steps');await page.getByText('Ready-made sections',{exact:true}).scrollIntoViewIfNeeded();await fits();await shot(page,'ready-1-list')
 await click('Add ready-made Visa steps');await page.getByRole('button',{name:'Change section Visa steps',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Add ready-made Visa steps',exact:true}).count(),0)
 await click('Add ready-made Agents and referrals');await page.getByRole('button',{name:'Change section Agents and referrals',exact:true}).waitFor()
 await click('Ready-made for: Education');await click('Ready-made for Wholesale and manufacturing');await click('Add ready-made Samples');await page.getByRole('button',{name:'Change section Samples',exact:true}).waitFor();await fits();await shot(page,'ready-2-added')
 const {page:a,...agent}=await enter(people.agent,360);await agent.click('More');await a.getByText('Visa steps',{exact:true}).first().waitFor();assert.equal(await a.getByText('Agents and referrals',{exact:true}).count(),0)
 await a.getByText('Visa steps',{exact:true}).first().click();await agent.click('New entry');await a.getByLabel('Title',{exact:true}).fill('Student visa');await a.getByLabel('Country',{exact:true}).fill('Canada');await agent.click('Save entry');await a.getByText('Student visa',{exact:true}).first().waitFor();await agent.fits();await shot(a,'ready-3-entry')
 console.log('PASS ready-made sections are added with one tap, used by an agent, and private ones stay private')
})
