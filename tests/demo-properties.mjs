import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// A builder adds a project, a tower and prices; the team holds a flat, finds one for a lead and sends it in a chat.
await withDemo(async({demo,people,enter,shot})=>{
 const {db,call,workspace:w}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w]);await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'properties',shown:true}])])
 const owner=await enter(people.owner,360),{page,click,fits}=owner
 const button=(name,p=page)=>p.getByRole('button',{name,exact:true}),see=(text,p=page)=>p.getByText(text,{exact:true}).first().waitFor(),fill=(name,text,p=page)=>p.getByLabel(name,{exact:true}).fill(text)
 await click('More');await click('Properties');await see('No projects yet');await click('New project')
 await fill('Project name','Green Park');await fill('Area (optional)','Baner, Pune');await fill('Brochure link (optional)','http://example.com/x');await see('The link must start with https://.');assert.ok(await button('Create project').isDisabled())
 await fill('Brochure link (optional)','https://example.com/brochure.pdf');await fits();await shot(page,'properties-1-project');await click('Create project');await see('No flats or plots yet')
 // One floor is described once, and the whole tower follows.
 await click('Add flats or plots');await fill('Tower or block','A');await fill('Last floor','5');await fill('Type','2 BHK');await fill('Size in sq ft','950');await fill('Price','65 lak');await see('Write an amount, for example 65 lakh, 1.2 crore or 6500000.');assert.ok(await button('Add them').isDisabled())
 await fill('Price','65 lakh');await see('₹65,00,000');await click('Facing East');await click('Add another flat on the floor');await page.getByLabel('Type',{exact:true}).last().fill('3 BHK');await page.getByLabel('Price',{exact:true}).last().fill('1.2 cr')
 await fill('Each higher floor costs more by (optional)','50000');await see('This adds 10. Flats are numbered by floor, such as 302.');await fits();await shot(page,'properties-2-add');await click('Add them');await see('10 added.')
 const flat=(name,state)=>page.getByRole('button',{name:new RegExp(`^${name}, ${state}`)});await flat('502','Available').waitFor();assert.match(await flat('502','Available').getAttribute('aria-label'),/₹1.22 Cr/);await fits()
 // Plots of the same project, without floors.
 await click('Add flats or plots');await click('Plots or villas');await fill('Block or phase','Phase 1');await fill('How many','30');await fill('Type','Plot');await click('Add them');await see('30 added.');await flat('30','Available').waitFor();assert.equal(await flat('30','Available').getAttribute('aria-label'),'30, Available, Plot');const box=await flat('30','Available').boundingBox();assert.ok(box.x>=0&&box.x+box.width<=360,'plots wrap');await fits();await shot(page,'properties-3-plots');await click('Show tower A')
 // An agent holds one for a lead. The owner then books it for the same person.
 const agent=await enter(people.agent,1280),a=agent.page;await agent.click('More');await agent.click('Properties');await agent.click('Open project Green Park');assert.equal(await button('Edit project',a).count(),0)
 await a.getByRole('button',{name:/^101, Available/}).click();assert.equal(await button('Mark as sold: 101',a).count(),0);await agent.click('Put on hold: 101');assert.ok(await button('Confirm: Put on hold',a).isDisabled());await agent.click('Choose lead Mira Example');await agent.click('Hold for 3 days');await shot(a,'properties-4-hold');await agent.click('Confirm: Put on hold')
 await a.getByText('For Mira Example',{exact:true}).waitFor();await see('What happened',a);await agent.fits();await agent.click('Back to project');await a.getByRole('button',{name:/^101, On hold/}).waitFor();await shot(a,'properties-5-grid')
 await click('Refresh project');await flat('101','On hold').click();await click('Mark as booked: 101');await see('For Mira Example');await click('Confirm: Mark as booked');await button('Make available again: 101').waitFor();await fits();await shot(page,'properties-6-unit')
 await click('Back to project');await click('Show state: Booked');await flat('101','Booked').waitFor();await shot(page,'properties-7-filter')
 await click('Edit project');await click('Remove A');await click('Confirm removing A');await see('Something here is on hold, booked or sold. Open it again first.');await fits();await click('Back to project')
 // The lead's own wishes choose what is offered.
 const mira=(await db.query("select id,version from leads where name='Mira Example'")).rows[0]
 await click('Back to Properties');await click('Back to More');await click('Leads');await click('Open lead Mira Example');await see('A, 101 · Green Park');await click('Find a property');await fill('Highest price (optional)','70 lakh');await click('Show type: 2 BHK');await see('A, 201 · Green Park');assert.equal(await page.getByText('A, 202 · Green Park').count(),0);await fits();await shot(page,'properties-8-lead')
 await click('Put on hold: 201');await click('Confirm: Put on hold');await see('A, 201 · Green Park');await button('End the hold: 201').waitFor();await page.getByText('Property held: A, 201 · Green Park',{exact:false}).first().waitFor();assert.ok(mira)
 // In the chat: a brochure, then one flat.
 await click('Back to Leads');await click('Chats');await click('Open conversation with Mira Example');const menu=async()=>{await click('Attach and more');await click('Send a property')}
 await menu();await click('Choose brochure of Green Park');await shot(page,'properties-9-send');await click('Send now');await page.getByText('Brochure: https://example.com/brochure.pdf',{exact:false}).first().waitFor()
 await menu();await click('One property');await click('Choose A, 301 · Green Park');await click('Send now');await page.getByText('2 BHK, 950 sq ft, East facing',{exact:false}).first().waitFor();await fits()
 assert.deepEqual([...owner.errors,...agent.errors],[])
 console.log('PASS a project with towers and plots, holds and bookings, matching a lead, and sending in a chat')
})
