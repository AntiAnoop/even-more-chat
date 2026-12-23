import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

await withDemo(async({demo,people,enter,open,shot})=>{
 const see=(s,text)=>s.page.getByText(text,{exact:false}).first().waitFor(),button=(s,name)=>s.page.getByRole('button',{name,exact:true})
 const w=demo.workspace
 const tall=async s=>{for(const b of await s.page.getByRole('button').all())if(await b.isVisible())assert.ok((await b.boundingBox()).height>=44,await b.getAttribute('aria-label'))}
 await demo.db.query("insert into public.tasks(tenant_id,id,lead_id,title,due_at,created_by) select tenant_id,gen_random_uuid(),id,'Call about fees',now()-interval '1 hour',$2 from public.leads where tenant_id=$1 and name='Mira Example'",[w,demo.ids[people.owner]])
 const owner=await enter(people.owner,360),{page}=owner
 // Chats still opens first, and there is no Home tab.
 await page.getByLabel('Search conversations').waitFor();assert.equal(await button(owner,'Home').count(),0)
 await owner.click('More');await owner.click('Home');await button(owner,'Chats waiting for a reply: 4').waitFor()
 await see(owner,'50 left');await see(owner,'2 of 6 done');await see(owner,'Later, not needed for practice')
 await owner.fits();await tall(owner);await shot(page,'home-phone');await page.getByText('Connect WhatsApp').scrollIntoViewIfNeeded();await shot(page,'home-phone-setup')
 // Each number and step opens its page.
 const back=async()=>{await owner.click('More');await owner.click('Home');await see(owner,'Get started')}
 await owner.click('Chats waiting for a reply: 4');await page.getByLabel('Search conversations').waitFor();await back()
 await owner.click('Overdue follow-ups: 1');await see(owner,'Overdue (1)');await back()
 await owner.click('Follow-ups due today: 0');await see(owner,'Follow-ups for your leads');await back()
 await owner.click('New leads today: 5');await page.getByLabel('Search leads').waitFor();await back()
 for(const [step,mark] of [['Set your pipeline and fields, to do','Pipeline and fields'],['Invite your team, done','Team'],['Get a message template approved, to do','Templates'],['Turn on an automation, to do','Automations']]){await owner.click(step);await page.getByRole('heading',{name:mark,exact:true}).waitFor();await owner.click('Back to More');await owner.click('Home');await see(owner,'Get started')}
 await owner.click('Get your workspace approved, to do');await button(owner,'Request activation').waitFor();await owner.click('Home')
 // Asking for more.
 await owner.click('See usage');await see(owner,'0 used today · 0 on hold');await see(owner,'Limit: 50 a day. Starts again at midnight UTC. In your time zone: 5:30 am (Asia/Kolkata)');await see(owner,'0 of 10 MB')
 await owner.fits();await tall(owner);await shot(page,'usage-phone');await owner.click('Ask for more: Messages');assert.equal(await button(owner,'Send request').isEnabled(),false)
 await page.getByLabel('Why do you need more?').fill('Admissions week');await owner.fits();await shot(page,'usage-ask-phone');await owner.click('Send request')
 await see(owner,'Waiting for an answer');assert.equal(await button(owner,'Ask for more: Messages').count(),0)
 assert.equal(await page.getByText(/\b(pay|price|upgrade|plan|buy)\b/i).count(),0)

 const operator=await open(people.operator,360)
 await operator.click('Customer approvals');await see(operator,'Reason: Admissions week');await see(operator,'System health');await see(operator,'1 practice only · 2 waiting for approval')
 await operator.click('Raise limit: Demo Academy');const field=operator.page.getByLabel('New limit a day'),confirm=button(operator,'Confirm: raise limit')
 for(const bad of ['50','101','abc','']){await field.fill(bad);assert.equal(await confirm.isEnabled(),false,bad)}
 await field.fill('80');await field.scrollIntoViewIfNeeded();await operator.fits();await tall(operator);await shot(operator.page,'operator-limit-phone');await operator.click('Confirm: raise limit');await see(operator,'Demo Academy: limit raised to 80.')
 await operator.page.getByText('Shared limit today').scrollIntoViewIfNeeded();await shot(operator.page,'operator-health-phone')
 await owner.click('Back to More');await owner.click('Usage');await see(owner,'80 left today');await see(owner,'Raised to 80 a day')
 // It can come down again. The owner no longer reads that it was raised.
 await operator.click('Lower limit: Demo Academy, Messages');const down=operator.page.getByLabel('New limit a day'),less=button(operator,'Confirm: lower limit');assert.equal(await down.inputValue(),'50')
 for(const bad of ['49','80','']){await down.fill(bad);assert.equal(await less.isEnabled(),false,bad)}
 await down.fill('70');await down.scrollIntoViewIfNeeded();await operator.fits();await shot(operator.page,'operator-lower-phone');await operator.click('Confirm: lower limit');await see(operator,'Demo Academy: limit lowered to 70.')
 await owner.click('Back to More');await owner.click('Usage');await see(owner,'70 left today');assert.equal(await page.getByText('Raised to 80 a day').count(),0)
 // A decline shows its reason, and the owner can ask again.
 await owner.click('Ask for more: Automation runs');await page.getByLabel('Why do you need more?').fill('More bots');await owner.click('Send request');await see(owner,'Waiting for an answer')
 await operator.page.setViewportSize({width:1280,height:800});await operator.click('Refresh');await operator.click('Decline higher limit: Demo Academy');await operator.page.getByLabel('Reason for the owner').fill('Busy this week');await operator.fits();await shot(operator.page,'operator-limit-desktop')
 await operator.click('Confirm: decline request');await see(operator,'higher limit declined')

 // Twelve used and five on hold.
 for(const [n,state] of [[12,'settled'],[5,'unknown']]){const id=crypto.randomUUID();await demo.db.query("select crm_fake.reserve($1,'outbound',$2,$3)",[w,id,n]);await demo.db.query("select crm_fake.resolve_capacity($1,'outbound',$2,$3)",[w,id,state])}
 const desk=await enter(people.owner,1280);await desk.click('More');await desk.click('Usage');await see(desk,'Reason: Busy this week');await see(desk,'12 used today · 5 on hold');await see(desk,'Campaigns can use 39 more today');await button(desk,'Ask for more: Automation runs').waitFor();await desk.fits();await shot(desk.page,'usage-desktop')
 await desk.click('Home');await see(desk,'53 left');await see(desk,'12 used · 5 on hold · limit 70');await desk.fits();await shot(desk.page,'home-desktop')
 // The setup list goes away once everything is really done.
 await demo.db.query("update public.tenants set crm_version=1 where id=$1",[w]);await demo.db.query("update public.tenants set activation='restricted' where id=$1",[w])
 await demo.db.query("insert into public.templates(tenant_id,id,name,language,category,body,state,created_by) values($1,gen_random_uuid(),'open_day','en','marketing','Hello','approved',$2)",[w,demo.ids[people.owner]])
 await desk.click('Refresh Home');await see(desk,'5 of 6 done')
 await demo.db.query("update public.tenants set activation='approved' where id=$1",[w])
 const flow=crypto.randomUUID();await demo.call(people.owner,"save_workflow($1,$2,null,'Flow',$3)",[w,flow,JSON.stringify({trigger:{type:'created'},steps:[{id:'a',type:'tag',tag:'new'}]})]);await demo.call(people.owner,'publish_workflow($1,$2,0)',[w,flow])
 await desk.click('Refresh Home');await desk.page.getByText('Get started').waitFor({state:'detached'})

 const agent=await enter(people.agent,360);await agent.click('More');await agent.click('Home');await button(agent,'Overdue follow-ups: 1').waitFor()
 for(const text of ['Get started','Messages today'])assert.equal(await agent.page.getByText(text).count(),0)
 await agent.fits();await shot(agent.page,'home-agent-phone')
 const analyst=await enter(people.analyst,360);await analyst.click('More');await analyst.click('Home');await button(analyst,'Overdue follow-ups: 1').waitFor();assert.equal(await analyst.page.getByText('Chats waiting for a reply').count(),0)
 for(const s of [owner,operator,desk,agent,analyst])assert.deepEqual(s.errors,[])
})
console.log('PASS home, usage and higher limits')
