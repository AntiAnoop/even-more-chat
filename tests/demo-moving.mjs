import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// Finding the way: the browser's Back button, long lists, the keyboard and what a screen reader hears.
await withDemo(async({demo,people,enter,shot})=>{
 const w=demo.workspace,wait=ms=>new Promise(done=>setTimeout(done,ms))
 await demo.db.query("insert into public.leads select (jsonb_populate_record(l,jsonb_build_object('id',gen_random_uuid(),'phone',null,'name','Bulk '||g))).* from public.leads l,generate_series(1,45) g where l.tenant_id=$1 and l.name='Mira Example'",[w])
 await demo.db.query("update public.leads set name=$2 where tenant_id=$1 and name='Arjun Example'",[w,'Rajlakshmi'.repeat(10)])
 await demo.db.query("insert into public.tasks(tenant_id,id,lead_id,title,due_at,created_by) select tenant_id,gen_random_uuid(),id,'Call '||g,now()-interval '1 hour',$2 from public.leads,generate_series(1,101) g where tenant_id=$1 and name='Mira Example'",[w,demo.ids[people.owner]])
 const s=await enter(people.owner,360),{page:p,click}=s,button=name=>p.getByRole('button',{name,exact:true}),focused=()=>p.evaluate(()=>document.activeElement?.getAttribute('aria-label'))
 const back=async()=>{await wait(150);await p.goBack();await wait(150)}
 // Back closes one page at a time and never leaves the app while one is open.
 await click('Open conversation with Mira Example');await click('View lead');await p.getByRole('heading',{name:'Lead info'}).waitFor();await back();await p.getByLabel('Search leads').waitFor();await back();await p.getByLabel('Search conversations').waitFor()
 await click('More');await click('Templates');await click('New template');await p.getByLabel('Message',{exact:true}).fill('Typed');await back();await p.getByText('Leave without saving?').waitFor();await back();assert.equal(await p.getByLabel('Message',{exact:true}).inputValue(),'Typed')
 await back();await click('Leave');await button('New template').waitFor();await back();await button('Webhooks').waitFor()
 // The menu is where it was, and a page closed with the arrow leaves nothing behind in the browser.
 await button('Webhooks').scrollIntoViewIfNeeded();await wait(200);const at=(await button('Webhooks').boundingBox()).y;await click('Webhooks');await click('Back to More');await wait(200);assert.ok(Math.abs((await button('Webhooks').boundingBox()).y-at)<3)
 await back();await p.getByLabel('Search conversations').waitFor();assert.equal(await p.evaluate(()=>history.state?.open??0),0)
 // Long lists: the next page starts at the top, and the place is kept.
 await click('Leads');const rows=p.getByRole('button',{name:/^Open lead/}),top=async()=>(await rows.first().boundingBox()).y;await rows.first().waitFor();const start=await top();await click('Next');await button('Previous').waitFor();assert.equal(await top(),start)
 const row=rows.nth(15),name=await row.getAttribute('aria-label');await row.scrollIntoViewIfNeeded();await wait(200);const y=(await row.boundingBox()).y;await row.focus();await p.keyboard.press('Enter');await p.getByRole('heading',{name:'Lead info'}).waitFor();assert.equal(await focused(),'Back to Leads')
 await p.keyboard.press('Enter');await button(name).waitFor();await wait(200);assert.ok(Math.abs((await button(name).boundingBox()).y-y)<3);assert.equal(await focused(),name)
 // The stage stands on the line of the name. A name without spaces stays inside its card.
 await p.getByLabel('Search leads').fill('Rajlak');const long=p.getByRole('button',{name:/^Open lead Rajlak/});await long.waitFor();await shot(p,'moving-leads');await long.click()
 const place=()=>p.getByRole('heading',{name:/^Rajlak/}).boundingBox();let title=await place();for(let i=0,old;i<20&&old!==title.x;i++){old=title.x;await wait(100);title=await place()} // The page slides in first.
 assert.ok(title.x>=16&&title.x+title.width<=344);await s.fits();await shot(p,'moving-long-name');await click('Back to Leads')
 await click('Tasks');await p.getByText('Overdue (100+)').waitFor()
 // What is chosen or open is said aloud.
 const has=async(name,attribute)=>button(name).getAttribute(attribute)
 assert.equal(await has('Tasks','aria-current'),'page');assert.equal(await has('Leads','aria-current'),null);await click('Leads');assert.equal(await has('Show all stages','aria-pressed'),'true');assert.equal(await has('Show New','aria-pressed'),'false')
 await click('More');await click('Reports');assert.equal(await has('Person: Everyone','aria-expanded'),'false');await click('Person: Everyone');assert.equal(await has('Person: Everyone','aria-expanded'),'true');await click('Back to More')
 // The menu in a chat: into it, out with Escape, and a press beside it closes it.
 for(const width of [360,1280]){
   const c=width===360?s:await enter(people.owner,width),q=c.page,b=name=>q.getByRole('button',{name,exact:true}),on=()=>q.evaluate(()=>document.activeElement?.getAttribute('aria-label'))
   await c.click('Chats');await c.click('Open conversation with Mira Example');await b('Attach and more').focus();await q.keyboard.press('Enter');await b('Attach a file').waitFor();assert.equal(await on(),'Attach a file')
   await shot(q,'moving-menu-'+width);await q.keyboard.press('Escape');await b('Attach a file').waitFor({state:'detached'});assert.equal(await on(),'Attach and more')
   await c.click('Attach and more');await q.mouse.click(width-40,300);await b('Attach a file').waitFor({state:'detached'})
   await c.click('Attach and more');await c.click('Saved replies');await b('Close saved replies').waitFor();assert.equal(await on(),'Close saved replies');await q.keyboard.press('Escape');assert.equal(await on(),'Attach and more')
   await c.fits();assert.deepEqual(c.errors,[])
 }
})
console.log('PASS Back, long lists, keyboard and screen reader names')
