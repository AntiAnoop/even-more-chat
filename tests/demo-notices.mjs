import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

await withDemo(async({demo,people,enter,shot})=>{
 const {db,call,workspace:w,ids}=demo
 await db.query('delete from crm_fake.notices')
 for(const to of [null,ids[people.agent]]){const {id,version}=(await db.query("select id,version from public.leads where name='Mira Example'")).rows[0];await call(people.owner,'assign_lead($1,$2,$3,$4)',[w,id,version,to])}
 for(const width of [360,1280]){
   await db.query('delete from crm_fake.notice_reads')
   const s=await enter(people.agent,width),{page,click,fits}=s
   await click('More');await page.getByText('Leads given to you and follow-ups that are due').first().waitFor();await click('Notifications')
   const row=page.getByRole('button',{name:'A lead was given to you: Mira Example, new'});await row.waitFor();await page.waitForTimeout(400);await fits();await shot(page,'notices-'+width)
   await click('Mark all as read');await page.getByText('All read').waitFor()
   await click('A lead was given to you: Mira Example');await page.getByRole('button',{name:'Add deal'}).waitFor();assert.deepEqual(s.errors,[])
 }
})
