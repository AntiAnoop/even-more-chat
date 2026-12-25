import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The owner builds a section from an example, an agent adds an entry for a customer and moves it on, and the lead shows it.
await withDemo(async({people,enter,shot})=>{
 const {page,click,fits}=await enter(people.owner,360),field=(p,name,text)=>p.getByLabel(name,{exact:true}).fill(text)
 await click('More');await click('Sections');await click('Build your own section');assert.ok(await page.getByRole('button',{name:'Save section',exact:true}).isDisabled())
 await click('Start from Service requests');await fits();await shot(page,'own-1-builder');await field(page,'Section name','Repairs');await click('Add field');await page.getByText('Every field and step needs a name.',{exact:true}).waitFor()
 await field(page,'Field 5','Part');await click('Field 5 type select');await page.getByText('Add the choices for each list.',{exact:true}).waitFor();await field(page,'Choices for field 5, separated by commas','Motor, Battery');await fits();await click('Save section')
 await page.getByText('Repairs',{exact:true}).first().waitFor();await shot(page,'own-2-sections')
 const agent=await enter(people.agent,1280),a=agent.page;await agent.click('More');await a.getByText('Repairs',{exact:true}).first().click();await a.getByText('Nothing here yet',{exact:true}).waitFor()
 await agent.click('New entry');await field(a,'Title','Mixer does not start');await agent.click('Choose a customer');await agent.click('Choose lead Mira Example');await field(a,'Charge (₹)','abc');assert.ok(await a.getByRole('button',{name:'Save entry',exact:true}).isDisabled())
 await field(a,'Charge (₹)','1500');await field(a,'Visit date','2027-01-15');await agent.click('Part: Motor');await agent.fits();await agent.click('Save entry')
 await a.getByText('Charge: ₹1,500',{exact:true}).waitFor();await agent.click('Open Mixer does not start');await agent.click('Step: In progress');assert.equal(await a.getByRole('button',{name:'Delete this entry',exact:true}).count(),0);await agent.click('Save entry')
 await agent.click('Show step: In progress');await a.getByText('Mixer does not start',{exact:true}).waitFor();await agent.fits();await shot(a,'own-3-list')
 await agent.click('Leads');await agent.click('Open lead Mira Example').catch(()=>a.getByText('Mira Example',{exact:true}).first().click());await a.getByRole('button',{name:'Add to Repairs',exact:true}).waitFor();await a.getByText('Mixer does not start',{exact:true}).waitFor()
 // The same section starts an automation: the owner picks the section and the step.
 await click('Back to More');await click('Automations');await click('New automation');await click('An entry reaches a step');await page.getByRole('button',{name:'Start in Repairs',exact:true}).waitFor();await click('Start at step: Finished');await page.getByText('Only entries with a customer start this. If an entry moves on first, its older message is not sent.').waitFor();await fits();await shot(page,'own-4-automation')
 await click('Back to Automations');await click('Leave').catch(()=>{});await click('Back to More');await click('Sections')
 await click('Hide Repairs');await page.getByText('Hidden from the menu',{exact:true}).waitFor();await click('Delete section Repairs');await click('Yes, delete it');await page.getByText('There are still entries in this section. Hide it instead.',{exact:true}).waitFor()
 console.log('PASS a section is built, used, shown on the lead and hidden')
})
