import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

await withDemo(async({demo,people,enter,until,shot})=>{
 const owner=await enter(people.owner,360),{page}=owner
 // Ticks move from accepted to read, in the chat and in the list.
 await owner.click('Open conversation with Mira Example');await page.getByLabel('Reply',{exact:true}).fill('See you on Saturday');await owner.click('Send reply')
 await until(owner,'Refresh messages',()=>page.getByLabel('Read (simulated)').first())
 await page.getByLabel('Reply',{exact:true}).fill('/fail');await owner.click('Send reply');await until(owner,'Refresh messages',()=>page.getByText('Not delivered',{exact:true}));await owner.fits();await shot(page,'delivery-chat');await owner.click('Back to Chats')
 // A chat from an ad opens in Chats, and the lead says where it came from.
 await owner.click('More')
 await owner.click('Meta ads');await owner.click('Try a chat from an ad');await page.getByText('Results by campaign').waitFor();await owner.fits();await shot(page,'ads-chat');await owner.click('Back to More')
 const {rows:[lead]}=await demo.db.query("select name from public.leads where source='WhatsApp ad'")
 await owner.click('Chats');await until(owner,'Refresh Chats',()=>page.getByRole('button',{name:'Open conversation with '+lead.name}));await owner.click('Open conversation with '+lead.name)
 await page.getByText('Hello, I saw your ad. Can you tell me more?').first().waitFor();await owner.click('View lead');await page.getByText('Came from an ad').waitFor();await owner.fits()
 // Extra form answers are matched to the owner's own fields.
 await demo.call(people.owner,'save_fields($1,(select crm_version from public.tenants where id=$1),$2)',[demo.workspace,JSON.stringify([{label:'Course',kind:'text'}])])
 await page.getByRole('button',{name:/^Back to/}).first().click();await owner.click('More');await owner.click('Meta ads');await owner.click('Add a form')
 await page.getByLabel('Form name').fill('Course form');await page.getByLabel('Question for Course').fill('which_course');await owner.fits();await shot(page,'ads-questions');await owner.click('Save form');await owner.click('Send a practice lead to Course form')
 await page.getByText('Course form').nth(1).waitFor();assert.equal((await demo.db.query("select details from public.leads where source='Meta ad'")).rows.some(r=>Object.values(r.details).includes('Practice answer')),true)
 await owner.click('Back to More')
 // A held campaign message is settled on the Usage page.
 const id=crypto.randomUUID(),attempt=crypto.randomUUID(),w=demo.workspace,who=demo.ids[people.owner]
 await demo.db.query("insert into public.templates(tenant_id,id,name,language,category,body,state,created_by) values($1,$2,'open_day','en','marketing','Hello','approved',$3)",[w,id,who])
 await demo.db.query("insert into public.campaigns(tenant_id,id,name,template_id,state,scheduled_at,created_by) values($1,$2,'Open day',$2,'completed',now(),$3)",[w,id,who]);await demo.db.query("select crm_fake.reserve($1,'outbound',$2,1)",[w,id])
 await demo.db.query("insert into crm_fake.recipients(tenant_id,id,campaign_id,lead_id,phone,body,position,state,attempt,started_at) select $1,$2,$2,l.id,'+919811119999','Hello',1,'sending',$3,now() from public.leads l where l.name='Mira Example'",[w,id,attempt])
 await demo.db.query("select crm_fake.finish_recipient($1,$2,$3,'unknown')",[w,id,attempt])
 await owner.click('Usage');await owner.click('Settle message to Mira Example');await owner.fits();await shot(page,'usage-settle');await owner.click('They did not');await page.getByText('Not confirmed',{exact:true}).waitFor({state:'detached'})
 assert.deepEqual(owner.errors,[])
})
console.log('PASS delivery ticks and chats from ads')
