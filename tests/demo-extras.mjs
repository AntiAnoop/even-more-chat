import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {withDemo} from './app.mjs'

// Stage colours, tags in a chat, starter pipelines, custom fields in search and campaigns, and the follow-up trigger.
await withDemo(async({demo,people,enter,shot})=>{
 const {db,call,workspace:w}=demo
 const owner=await enter(people.owner,360),{page,click,fits}=owner,see=text=>page.getByText(text,{exact:true}).first().waitFor()
 const saved=async(sql,want)=>{for(let i=0;i<50;i++){if(JSON.stringify((await db.query(sql)).rows[0]?.v)===JSON.stringify(want))return;await page.waitForTimeout(100)}throw Error('not saved: '+sql+' is '+JSON.stringify((await db.query(sql)).rows[0]))}
 // Colours.
 await click('More');await click('Pipeline and fields');await click('Use Doctors and clinics example');await page.getByLabel('Stage 2',{exact:true}).waitFor();assert.equal(await page.getByLabel('Stage 2',{exact:true}).inputValue(),'Appointment requested')
 await click('Colour of stage 1: blue');await fits();await shot(page,'extras-colours');await click('Stage 1 colour purple')
 await click('Move leads to Enquiry');await click('Save pipeline');await see('Pipeline saved.');await saved(`select array_agg(color order by position) v from public.pipeline_stages where tenant_id='${w}'`,['purple','teal','purple','green','red'])
 await click('Add field');await page.getByLabel('Field 1',{exact:true}).fill('City');await click('Save fields');await see('Fields saved.');await click('Back to More')
 const [{id:city}]=(await db.query('select id from public.lead_fields where tenant_id=$1',[w])).rows,[mira]=(await db.query("select id,version from public.leads where name='Mira Example'")).rows
 await call(people.owner,'update_lead($1,$2,$3,$4,null,null,$5,$6)',[w,mira.id,mira.version,'Mira Example',['open'],JSON.stringify({[city]:'Pune'})])
 // Tags in the chat.
 await click('Chats');await click('Open conversation with Mira Example');await click('Attach and more');await click('Tags');await click('Remove tag open')
 await page.getByLabel('New tag',{exact:true}).fill('Hot Lead');await click('Add tag');await click('Remove tag hot lead');await see('No tags yet.')
 await page.getByLabel('New tag',{exact:true}).fill('scholar');await click('Add tag');await page.getByRole('button',{name:'Remove tag scholar',exact:true}).waitFor();await fits();await shot(page,'extras-tags');await saved("select tags v from public.leads where name='Mira Example'",['scholar'])
 await click('Close tags');await click('Back to Chats');await page.getByLabel('Search conversations').fill('scholar');await page.getByRole('button',{name:'Open conversation with Arjun Example'}).waitFor({state:'detached'});await page.getByRole('button',{name:'Open conversation with Mira Example'}).waitFor()
 // A custom field in the lead search.
 await click('Leads');await page.getByLabel('Search leads').fill('pune');await page.getByRole('button',{name:'Open lead Arjun Example'}).waitFor({state:'detached'});await page.getByRole('button',{name:'Open lead Mira Example'}).waitFor();await fits();await shot(page,'extras-leads');await page.getByLabel('Search leads').fill('')
 // A campaign for that field only.
 const template=randomUUID();await call(people.owner,"save_template($1,$2,null,'hello','en','marketing','Hello','{}')",[w,template]);await call(people.owner,'submit_template($1,$2,0)',[w,template]);await db.query('select crm_fake.review_templates()')
 await click('More');await click('Campaigns');await click('New campaign');await page.getByLabel('Campaign name').fill('Pune');await click('Use template hello');await click('Only leads where: Any details');await click('Only leads where City');await page.getByLabel('City is').fill('pune');await fits();await shot(page,'extras-campaign')
 await click('Save and check audience');await page.getByText('0 leads will receive this').waitFor();await page.getByText(/^Not included · .*: 1$/).waitFor();await saved('select field_value v from public.campaigns','pune')
 await click('Change campaign');assert.equal(await page.getByLabel('City is').inputValue(),'pune');await click('Back to Campaigns');await click('Back to More')
 // Start when a follow-up is due.
 await click('Automations');await click('Start from Welcome menu');await click('A follow-up is due');await page.getByText(/^Starts when a follow-up your team added/).waitFor();await fits();await shot(page,'extras-trigger')
 assert.deepEqual(owner.errors,[])
 // A new workspace for a kind of business, and the board in colour.
 const wide=await enter(people.owner,1280);await wide.click('Leads');await wide.click('Show as board');await wide.page.getByTestId('stage:Visited').waitFor();await wide.fits();await shot(wide.page,'extras-board')
 await wide.click('More');await wide.click('Switch workspace');await wide.page.getByLabel('Workspace name').fill('City clinic');await wide.click('Type of business: Choose one');await wide.click('Type of business Doctors and clinics');await wide.page.getByText('Enquiry → Appointment requested',{exact:false}).waitFor();await shot(wide.page,'extras-start')
 await wide.click('Create demo workspace');await wide.page.getByText('No conversations yet').waitFor();await wide.click('Leads');await wide.page.getByRole('button',{name:'Show Appointment booked',exact:true}).waitFor()
 assert.deepEqual(wide.errors,[]);console.log('PASS colours, tags, starters, field filters and the follow-up trigger')
})
