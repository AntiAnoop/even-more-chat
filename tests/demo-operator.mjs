import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

await withDemo(async({people,open,enter,shot})=>{
 const {applicants}=await import('../server/demo.ts')
 const see=(s,text)=>s.page.getByText(text,{exact:false}).first().waitFor()
 // Nobody else sees the button.
 const owner=await open(people.owner,360)
 await owner.page.getByRole('button',{name:'Open workspace',exact:true}).waitFor()
 await owner.page.waitForLoadState('networkidle')
 assert.equal(await owner.page.getByRole('button',{name:'Customer approvals'}).count(),0)

 const operator=await open(people.operator,360)
 await operator.click('Customer approvals');await see(operator,'5 of 5 places left');await see(operator,'1 member · 2 leads · 0 messages')
 assert.equal(await operator.page.getByText(/Tara|sunrise@/).count(),0)
 for(const b of await operator.page.getByRole('button').all())assert.ok((await b.boundingBox()).height>=44)
 await operator.fits();await shot(operator.page,'operator-phone')
 // Declining needs a reason.
 await operator.click('Decline: Sunrise Tuition')
 assert.equal(await operator.page.getByRole('button',{name:'Confirm: decline',exact:true}).isEnabled(),false)
 await operator.page.getByLabel('Reason for the owner').fill('Tell us what you teach');await operator.fits();await shot(operator.page,'operator-decline-phone')
 await operator.click('Confirm: decline');await see(operator,'Sunrise Tuition: declined.')
 await operator.click('Approve: Lotus Dental');await see(operator,'does not connect WhatsApp');await operator.click('Confirm: approve')
 await see(operator,'4 of 5 places left');await see(operator,'Recent decisions');await operator.fits();await shot(operator.page,'operator-decided-phone')

 // The owner reads the reason and asks again.
 const sunrise=await enter(applicants.sunrise,360)
 await sunrise.click('More');await see(sunrise,'Reason: Tell us what you teach');await sunrise.fits();await shot(sunrise.page,'owner-declined-phone')
 await sunrise.click('Request activation');await see(sunrise,'Waiting for approval. Practice mode continues.')

 const lotus=await enter(applicants.lotus,1280)
 await lotus.click('More');await see(lotus,'Approved. Connecting WhatsApp comes next. Practice mode continues.')
 await operator.click('Pause sending: Lotus Dental');await operator.page.getByLabel('Reason for the owner').fill('Complaints received');await operator.click('Confirm: pause sending')
 await see(operator,'Sending paused (1)');await see(operator,'4 of 5 places left')
 await lotus.click('Refresh');await see(lotus,'Practice mode · sending is paused');await see(lotus,'Reason: Complaints received');await lotus.fits();await shot(lotus.page,'owner-paused-desktop')
 await lotus.click('Automations');await lotus.page.getByRole('button',{name:'New automation',exact:true}).waitFor()

 await operator.page.setViewportSize({width:1280,height:800});await operator.click('Refresh');await see(operator,'Waiting (1)');await operator.fits();await shot(operator.page,'operator-desktop')
 await operator.click('Allow sending again: Lotus Dental');await see(operator,'Cancelled messages stay cancelled');await operator.click('Confirm: allow sending again');await see(operator,'Lotus Dental: sending allowed again.')
 await operator.click('Back to workspaces');await operator.page.getByText('Your workspaces').waitFor()
 for(const s of [owner,operator,sunrise,lotus])assert.deepEqual(s.errors,[])
})
