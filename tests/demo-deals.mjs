import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {withDemo} from './app.mjs'

// Two deals for one person, and a template with everything on it inside a chat.
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
await withDemo(async({demo,people,enter,shot})=>{
 const {db,call,workspace:w}=demo,{owner,agent}=people,id=randomUUID()
 const lead=await call(owner,"(select id from leads where name='Mira Example')"),thread=await call(owner,"(select thread_id from demo_inbox($1) where lead_name='Mira Example')",[w])
 await db.query("update public.leads set phone='+919800000099' where id=$1",[lead]);await call(owner,"record_consent($1,$2,$3,true,'Signed form')",[w,lead,randomUUID()])
 const image=await call(owner,'save_image($1,$2,$3)',[w,randomUUID(),png])
 await call(owner,'save_template($1,$2,null,$3,$4,$5,$6,$7,$8,$9,$10)',[w,id,'open_day','en','marketing','Come and see us.','{}',JSON.stringify([{type:'reply',text:'Yes please'}]),JSON.stringify({type:'image',image}),'Reply any time'])
 await call(owner,'submit_template($1,$2,0)',[w,id]);await db.query('select crm_fake.review_templates()');await call(agent,'send_chat_template($1,$2,$3,$4,$5,$6)',[w,thread,randomUUID(),id,'{}','[Picture]\n\nCome and see us.\n\nReply any time'])
 for(const width of [360,1280]){
   const s=await enter(agent,width),{page,click,fits}=s,name='BBA '+width
   await click('Chats');await click('Open conversation with Mira Example')
   await page.getByRole('img',{name:'Picture at the top of the message'}).waitFor();await page.getByText('Yes please').waitFor();await page.getByText('Reply any time',{exact:true}).waitFor();assert.equal(await page.locator('text=[Picture]').filter({visible:true}).count(),0);await page.waitForTimeout(400);await fits();await shot(page,'frame-'+width)
   if(width<900)await click('Back to Chats')
   await click('Leads');await click('Open lead Mira Example');await click('Add deal')
   const save=page.getByRole('button',{name:'Save deal'});await page.getByLabel('Deal name').fill(name);await page.getByLabel('Amount in rupees (optional)').fill('1.5');assert.equal(await save.isDisabled(),true)
   await page.getByLabel('Amount in rupees (optional)').fill('85,000');await page.getByLabel('Expected date (optional)').fill('2027-06-01');await click('Save deal');await page.getByText(/₹85,000 · Expected/).last().waitFor()
   await click('Add deal');await page.getByLabel('Deal name').fill('Hostel '+width);await click('Save deal');await page.getByText('No amount').last().waitFor()
   await click('Mark won '+name);await page.getByRole('button',{name:'Reopen deal '+name}).waitFor();await page.getByText('Deal won: '+name).waitFor()
   await page.getByText('Hostel '+width,{exact:true}).scrollIntoViewIfNeeded();await fits();await shot(page,'deals-'+width);assert.deepEqual(s.errors,[])
 }
 const s=await enter(owner,360);await s.click('More');await s.click('Reports');await s.page.getByText('Won in 30 days: 2 · ₹1,70,000').waitFor();await s.fits();assert.deepEqual(s.errors,[])
})
