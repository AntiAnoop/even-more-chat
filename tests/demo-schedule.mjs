import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// An owner makes an automation for chosen days on a phone, turns it on, and the right lead gets its follow-up.
await withDemo(async({demo,people,enter,until,shot})=>{
 const {db,workspace:w}=demo
 await db.query("update public.leads set tags='{weekly}' where name='Mira Example'")
 for(const width of [360,1280]){
   const s=await enter(people.owner,width),{page,click,fits}=s,name='Check in '+width
   await click('More');await click('Automations');await click('Start from Every Monday');await page.getByLabel('Automation name').fill(name)
   if(width>900){await page.getByText('Every Monday at 10 am').first().waitFor();await shot(page,'schedule-canvas');await click('Show as list')}
   await click('Leave out Monday');await page.getByText('Choose at least one day.').waitFor()
   for(const day of ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'])await click('Include '+day)
   const hour=(await db.query("select extract(hour from clock_timestamp() at time zone 'Asia/Kolkata')::int h")).rows[0].h
   const label=(hour%12||12)+(hour<12?' am':' pm')
   if(hour!==10){await click('At: 10 am');await click('At '+label)}
   assert.equal(await page.getByLabel('Only leads with this tag (optional)').inputValue(),'weekly')
   await fits();await shot(page,'schedule-'+width)
   await click('Save automation');await click('Publish '+name);await page.getByText('Every day at '+label).first().waitFor().catch(()=>{})
   await db.query("update public.workflows set enabled_at=now()-interval '1 day' where tenant_id=$1 and name=$2",[w,name])
   await until(s,'Refresh Automations',()=>page.getByText('Finished: 1').nth(width>900?1:0));await fits();assert.deepEqual(s.errors,[])
 }
 const {rows}=await db.query("select l.name from public.tasks t join public.leads l on l.id=t.lead_id where t.title='Check in with this lead'")
 assert.deepEqual(rows.map(r=>r.name),['Mira Example','Mira Example'])
 console.log('PASS automations on chosen days')
})
