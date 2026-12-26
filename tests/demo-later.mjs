import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The owner starts from an example, changes the number of days, and picks a yearly date.
await withDemo(async({demo,people,enter,shot})=>{
 const {page,click,fits}=await enter(people.owner,360),see=text=>page.getByText(text,{exact:true}).first().waitFor()
 await click('More');await click('Automations');await page.getByRole('button',{name:/Ask for a review/}).first().click()
 await see('After a purchase or visit');const days=page.getByLabel('After how many days?',{exact:true});assert.equal(await days.inputValue(),'3');await days.fill('0');await see('Write a number of days from 1 to 730.');await days.fill('5');assert.equal(await page.getByText('Write a number of days from 1 to 730.',{exact:true}).count(),0)
 await days.scrollIntoViewIfNeeded();await fits();await shot(page,'later-1-after')
 await click('Start when: They have not come back');await see('Counts from their last order or visit. Nobody gets it who has something booked, an open order or wrote in the last 3 days.')
 const dates=(await demo.db.query("select label from public.lead_fields where tenant_id=$1 and kind='date' and not archived",[demo.workspace])).rows
 await click('Start when: Every year on a date');if(!dates.length)await see('First add a date field for leads, such as Birthday, in Pipeline and fields.');await page.getByLabel('How many days before? 0 is the same day',{exact:true}).waitFor();await fits();await shot(page,'later-2-yearly')
 console.log('PASS automations that start some time later: days, silence and a yearly date')
})
