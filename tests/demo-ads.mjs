import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

await withDemo(async({demo,people,enter,shot})=>{
 const owner=await enter(people.owner,360),{page}=owner
 await owner.click('More');await owner.click('Meta ads');await page.getByText('No ad forms yet').waitFor();await owner.fits()
 await owner.click('Add a form');await page.getByLabel('Form name').fill('Admissions enquiry');await owner.click('Give leads to '+people.agent);await owner.click('Save form')
 await page.getByText('0 replies · New leads go to '+people.agent).waitFor()
 await owner.click('Send a practice lead to Admissions enquiry');await page.getByText('Results by campaign').waitFor()
 await page.getByText('New lead',{exact:true}).waitFor();await owner.fits();await shot(page,'ads-phone')
 const {rows:[lead]}=await demo.db.query("select name from public.leads where source='Meta ad'")
 await owner.click('Turn off Admissions enquiry');await page.getByRole('button',{name:'Turn on Admissions enquiry'}).waitFor()
 await owner.click('Send a practice lead to Admissions enquiry');await page.getByText('The form was turned off.').waitFor()
 // The agent who was given the lead sees where it came from, but not the ad settings.
 const agent=await enter(people.agent,1280)
 await agent.click('Leads');await agent.click('Open lead '+lead.name);await agent.page.getByText('Came from an ad').waitFor();await agent.fits();await shot(agent.page,'ads-lead')
 await agent.click('More');await agent.page.getByText('Reports',{exact:true}).waitFor();assert.equal(await agent.page.getByText('Meta ads').count(),0)
 assert.deepEqual([...owner.errors,...agent.errors],[])
})
console.log('PASS ad leads on phone and desktop')
