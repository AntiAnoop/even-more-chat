import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {withDemo} from './app.mjs'

// A clinic's day: arriving, the number, calling in, a late doctor, and a cancelled time offered to somebody who waits.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w]),consult=randomUUID(),meera=randomUUID(),id=randomUUID(),gone=randomUUID()
 await db.query("update public.tenants set category='clinic' where id=$1",[w]);await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify(['visits','people','services'].map(key=>({key,shown:true})))])
 await call(people.owner,"save_service($1,$2,null,'Consultation',50000,'{\"minutes\":30}')",[w,consult]);await call(people.owner,"save_person($1,$2,null,'Dr. Meera Example','{}',$3,'[]',$4)",[w,meera,JSON.stringify([1,2,3,4,5,6,7].map(day=>({day,opens:600,closes:1200}))),[consult]])
 const {rows:[mira]}=await db.query("select id from public.leads where tenant_id=$1 and name='Mira Example'",[w]),{rows:[other]}=await db.query("select id,name from public.leads where tenant_id=$1 and name<>'Mira Example' order by name limit 1",[w]),day=async n=>(await db.query('select (crm_fake.today($1)+$2::int)::text d',[w,n])).rows[0].d,today=await day(0),next=await day(1)
 const book=(visit,lead,on,hour)=>call(people.owner,"book_appointment($1,$2,$3,$4,$5,$6,false,'')",[w,visit,lead,consult,meera,on+'T'+hour+':00+05:30']);await book(id,mira.id,next,'11:00');await db.query("update crm_fake.visits set starts=($2||'T12:00:00+05:30')::timestamptz,ends=($2||'T12:30:00+05:30')::timestamptz where id=$1",[id,today]);await book(gone,other.id,next,'15:00')
 const s=await enter(people.owner,360),{page,click,fits}=s,see=t=>page.getByText(t,{exact:true}).first().waitFor(),bodies=async()=>(await db.query('select body from crm_fake.outbound_intents order by created_at')).rows.map(r=>r.body)
 await click('Leads');await page.getByText('Mira Example',{exact:true}).first().click();await click('Add to waiting list');await click('Waiting for Consultation');await page.getByLabel('Note (optional)',{exact:true}).fill('After work');await fits();await page.getByText('For what?',{exact:true}).scrollIntoViewIfNeeded();await shot(page,'desk-1-wait');await click('Save to waiting list');await see('On the waiting list')
 await click('Back to Leads');await click('More');await click('Appointments');await click('Mira Example arrived');await see('Number 1');await see('Next one');await click('Send the number to Mira Example');await see('Number sent')
 await click('Set delay of Dr. Meera Example');await click('30 minutes late');await see('Dr. Meera Example: 30 minutes late');await click('Tell everyone waiting: 1');await see('Told: 1');await page.getByText('Running late today?',{exact:true}).scrollIntoViewIfNeeded();await fits();await shot(page,'desk-2-today')
 await click('Call in Mira Example');await see('Called in');assert.deepEqual((await bodies()).slice(-2).map(b=>b.split('\n')[0]),['Your number with Dr. Meera Example: 1','Dr. Meera Example is running about 30 minutes late today.'])
 const label=await page.evaluate(d=>new Date(d+'T00:00:00Z').toLocaleDateString('en-IN',{timeZone:'UTC',weekday:'long',month:'long',day:'numeric'}),next);if(!await page.getByRole('button',{name:label,exact:true}).count())await click('Next week')
 const to=page.getByRole('button',{name:label,exact:true});if(await to.count())await to.click();else await page.getByRole('button',{name:new RegExp(' '+Number(next.slice(-2))+'\\b|\\b'+Number(next.slice(-2))+' ')}).first().click()
 await see(other.name);await click('Cancel appointment');await click('Yes, cancel it');await see('Waiting for a time like this');await page.getByText('Waiting for a time like this',{exact:true}).scrollIntoViewIfNeeded();await fits();await shot(page,'desk-3-free');await click('Offer this time to Mira Example');await see('Offer sent');assert.match((await bodies()).at(-1),/^A time is free with Dr\. Meera Example\n/)
 assert.deepEqual(s.errors,[]);console.log('PASS arriving, numbers, a delay and the waiting list')
})
