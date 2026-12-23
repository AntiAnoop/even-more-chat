import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// A weak connection, two people at once and pressing too soon: nothing typed is lost, and every problem is in sight.
const wait=ms=>new Promise(done=>setTimeout(done,ms))
// Faults for the next n calls of one command. 'fail' never arrives, 'lose' does the work and drops the answer, 'slow' takes two seconds, a number refuses.
const faults=async page=>{
 await page.evaluate(()=>{const real=window.fetch.bind(window);window.rules=[];window.fetch=async(url,options)=>{
   const name=String(url?.url??url).split('/').pop().split('?')[0],rule=window.rules.find(r=>r.n>0&&r.name===name)
   if(!rule)return real(url,options)
   rule.n--
   if(rule.kind==='slow'){await new Promise(done=>setTimeout(done,2000));return real(url,options)}
   if(typeof rule.kind==='number')return new Response(JSON.stringify({code:rule.kind===401?'PGRST301':'22023',message:'refused'}),{status:rule.kind,headers:{'content-type':'application/json'}})
   if(rule.kind==='lose')await real(url,options)
   throw new TypeError('Failed to fetch')
 }})
 return (name,kind,n=1)=>page.evaluate(rule=>{window.rules=[rule]},{name,kind,n})
}
const flip=(page,hidden)=>page.evaluate(h=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>h});document.dispatchEvent(new Event('visibilitychange'))},hidden)
// On screen now, not somewhere above it.
const inSight=async found=>{await found.waitFor();const box=await found.boundingBox();assert.ok(box.y>=60&&box.y+box.height<=800,'In sight: '+JSON.stringify(box))}
await withDemo(async({demo,people,enter,shot})=>{
 const w=demo.workspace,count=async(sql,args=[w])=>(await demo.db.query('select count(*)::int n from public.'+sql,args)).rows[0].n
 const owner=await enter(people.owner,360),{page:p,click}=owner,alert=text=>p.getByRole('alert').filter({hasText:text}),field=name=>p.getByLabel(name,{exact:true}),fault=await faults(p)
 // An invitation that fails says why and stays on the page, with the address still there.
 await click('More');await click('Team');await field('Agent email').fill('ravi@gmail');await click('Create agent invitation')
 await inSight(alert('This invitation could not be made.'));assert.equal(await field('Agent email').inputValue(),'ravi@gmail');await shot(p,'trouble-invite')
 await field('Agent email').fill('ravi@example.test');await fault('invite_agent','fail');await click('Create agent invitation');await inSight(alert('No answer from the server.'))
 await fault('owner_step_up','fail');await click('Create agent invitation');await alert('Copy this code before leaving.').waitFor()
 // Coming back without a connection keeps the cover up, and the work behind it.
 await click('Back to More');await click('Templates');await click('Start from Admissions open');await p.getByRole('heading',{name:'New template'}).waitFor()
 await field('Message').fill('A long message');await fault('owner_step_up','fail',2);await flip(p,true);await flip(p,false)
 await p.getByText('No connection. Trying again…').waitFor();assert.equal(await field('Message').isVisible(),false)
 await field('Message').waitFor({timeout:15000});assert.equal(await field('Message').inputValue(),'A long message')
 // Leaving asks first.
 await click('Back to Templates');await p.getByRole('dialog').getByText('Leave without saving?').waitFor();await shot(p,'trouble-leave');await click('Keep editing');assert.equal(await field('Message').inputValue(),'A long message')
 await click('Back to Templates');await click('Leave');await p.getByRole('button',{name:'New template'}).waitFor()
 // One of the two forms is saved, the other keeps what was typed.
 await click('Back to More');await click('Pipeline and fields');await click('Add field');await field('Field 1').fill('Course wanted');await field('Stage 1').fill('Fresh');await click('Save pipeline')
 await inSight(alert('Pipeline saved.'));assert.equal(await field('Field 1').inputValue(),'Course wanted');await click('Save fields');await inSight(alert('Fields saved.'))
 // A lost answer about a key is explained.
 await click('Back to More');await click('API keys');await field('Key name').fill('Site');await fault('create_api_key','lose');await click('Create key');await inSight(alert('a key may have been made'));await p.getByRole('button',{name:'Revoke Site'}).waitFor()
 // Typed details stay when the lead changes, by oneself or by a teammate.
 await click('Back to More');await click('Leads');await click('Open lead Sana Example');await click('Edit details');await field('Source').fill('A friend');await click('Move to Contacted')
 const lead=async()=>(await demo.db.query("select id,version,stage,source,phone from public.leads where tenant_id=$1 and name='Sana Example'",[w])).rows[0]
 for(let i=0;i<50&&(await lead()).stage!=='Contacted';i++)await wait(50)
 await p.getByRole('button',{name:'Move to Qualified',exact:true}).waitFor();await wait(500);assert.equal(await field('Source').inputValue(),'A friend')
 const before=await lead();await demo.call(people.manager,'update_lead($1,$2,$3,$4,$5,null,$6,$7)',[w,before.id,before.version,'Sana Example','+919811110000',[],{}])
 await click('Save details');await inSight(alert('What you typed is still here.'));assert.equal(await field('Source').inputValue(),'A friend');assert.equal(await field('Phone').inputValue(),'+919811110000');await shot(p,'trouble-conflict')
 await click('Close');assert.equal(await alert('What you typed is still here.').count(),0)
 await click('Save details');await field('Tags, separated by commas').waitFor({state:'detached'});const after=await lead();assert.deepEqual([after.source,after.phone],['A friend','+919811110000'])
 // A failure at the end of a long page is still seen, and trying again adds one note.
 await field('Private note').fill('Called');await fault('add_note','lose');await click('Add note');await inSight(alert('Could not confirm the change.'));await shot(p,'trouble-note')
 await click('Add note');await p.getByText('Called',{exact:true}).last().waitFor();assert.equal(await count("lead_activity where tenant_id=$1 and body='Called'"),1)
 // A slow save shows that it is working. Leaving meanwhile is fine, and the new lead appears.
 await click('Back to Leads');await click('Add lead');await field('Lead name').fill('Leela Slow');await fault('capture_lead','slow');await p.getByRole('button',{name:'Create lead'}).click({clickCount:3})
 await p.getByRole('progressbar').waitFor();await click('Back to Leads');await click('Tasks');await click('Leads');await p.getByRole('button',{name:'Open lead Leela Slow'}).waitFor();assert.equal(await count("leads where tenant_id=$1 and name='Leela Slow'"),1)
 // A slow filter does not show the leads of another one.
 await fault('find_leads','slow');await click('Show Qualified');await p.getByText('Loading…').waitFor();assert.equal(await p.getByRole('button',{name:/^Open lead/}).count(),0)
 await p.getByText('No matching leads').waitFor()
 // A chat keeps its messages through a lost request, and has its name before the answer.
 await click('Chats');await fault('chat_list','slow');await click('Open conversation with Mira Example');assert.equal(await p.getByText('Unlinked conversation').count(),0);await p.getByRole('heading',{name:'Mira Example'}).waitFor()
 const message=p.getByText('Hello, are BBA admissions open for this year?');await message.waitFor();await field('Reply').fill('Half typed')
 await fault('demo_thread','fail',2);await p.getByText('No connection. Trying again…').waitFor({timeout:20000});assert.ok(await message.isVisible());assert.equal(await field('Reply').inputValue(),'Half typed')
 await p.getByText('No connection. Trying again…').waitFor({state:'detached'})
 // A refusal still hides them at once.
 await fault('demo_thread',401);await click('Refresh messages');await alert('Could not load this conversation.').waitFor();assert.equal(await message.count(),0)

 // Wide screens: a failed search leaves the open lead alone.
 const desk=await enter(people.owner,1280),d=desk.page,broken=await faults(d)
 await desk.click('Leads');await desk.click('Open lead Mira Example');await desk.click('Edit details');await d.getByLabel('Source',{exact:true}).fill('Typed')
 await broken('find_leads','fail');await d.getByLabel('Search leads').fill('mira');await d.getByText('Could not load leads.').waitFor();assert.equal(await d.getByLabel('Source',{exact:true}).inputValue(),'Typed');await shot(d,'trouble-search')
 await desk.click('Try again');await d.getByText('Could not load leads.').waitFor({state:'detached'});await desk.click('Chats');await desk.click('Keep editing');assert.equal(await d.getByLabel('Source',{exact:true}).inputValue(),'Typed')
 // Refused while coming back: the workspace closes at once.
 await broken('owner_step_up',401);await flip(d,true);await flip(d,false);await d.getByText('Your workspaces').waitFor();assert.equal(await d.getByText('Mira Example').count(),0)
 // So does any other refusal, also one that would only mean a typing mistake elsewhere.
 const third=await enter(people.owner,1280),t=third.page,odd=await faults(t);await t.getByText('Mira Example').first().waitFor()
 await odd('owner_step_up',400);await flip(t,true);await flip(t,false);await t.getByText('Your workspaces').waitFor();assert.equal(await t.getByText('Mira Example').count(),0)
 for(const s of [owner,desk,third]){await s.fits();assert.deepEqual(s.errors,[])}
})
console.log('PASS nothing typed is lost when something goes wrong')
