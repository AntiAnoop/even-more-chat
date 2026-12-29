import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {withDemo} from './app.mjs'

await withDemo(async({demo,people,enter,until,shot})=>{
 const {db,call,workspace:w}=demo,form='Admissions enquiry'
 const owner=await enter(people.owner,360),{page}=owner,see=text=>page.getByText(text,{exact:true}).first().waitFor()
 const snap=async name=>{await owner.fits();if(!process.env.SHOTS)return;for(const scheme of ['light','dark']){await page.emulateMedia({colorScheme:scheme});await page.setViewportSize({width:360,height:1900});await page.waitForTimeout(150);await page.screenshot({path:`${process.env.SHOTS}/${name}-${scheme}.png`})}await page.emulateMedia({colorScheme:'light'});await page.setViewportSize({width:360,height:800})}
 await owner.click('More');await owner.click('Meta ads');await owner.click('Add a form');await page.getByLabel('Form name').fill(form);await owner.click('Give leads to '+people.agent)
 // A question needs at least one answer, and the page says what it will do.
 await page.getByLabel('Question about permission').fill('May we send you offers?');assert.ok(await page.getByRole('button',{name:'Save form'}).isDisabled())
 await page.getByLabel('Answer 1 that means yes').fill('Yes');await owner.click('Add another answer');await page.getByLabel('Answer 2 that means yes').fill('YES');await see('Two of these answers are the same. Capital letters do not matter.');assert.ok(await page.getByRole('button',{name:'Save form'}).isDisabled())
 await page.getByLabel('Answer 2 that means yes').fill('Sure');await page.getByText('If somebody answers “Yes” or “Sure”, permission').waitFor();await snap('form');await owner.click('Save form');await see('Asks for permission: “May we send you offers?”')
 // Without an approved template the page says how to get one.
 await owner.click('Send a welcome message for '+form);await page.getByText('You need an approved template first.').waitFor();await snap('no-template');assert.ok(await page.getByRole('button',{name:'Turn on this welcome'}).isDisabled());await owner.click('Cancel')
 const make=async name=>{const id=randomUUID();await call(people.owner,"save_template($1,$2,null,$3,'en','marketing','Hello {{name}}, thank you for asking about {{course}}.',$4)",[w,id,name,JSON.stringify({name:'Mira',course:'BBA'})]);await call(people.owner,'submit_template($1,$2,0)',[w,id]);await db.query('select crm_fake.review_templates()');return id}
 const template=await make('welcome_note')
 // Said yes before the welcome is on: permission, but no message.
 await owner.click(`Practice lead for ${form}: Said yes`);await see('Permission recorded · No welcome was on')
 await owner.click('Send a welcome message for '+form);await owner.click('Welcome with template welcome_note');assert.ok(await page.getByRole('button',{name:'Turn on this welcome'}).isDisabled())
 await page.getByLabel('Text for course').fill('MBA');await see('Hello Mira, thank you for asking about MBA.');await snap('setup')
 // The answer is lost on the way back. Pressing again does not make a second one.
 let cut=true;await page.route('**/rpc/start_ad_welcome',async route=>{if(!cut)return route.fallback();cut=false;const b=route.request().postDataJSON();await call(people.owner,'start_ad_welcome($1,$2,$3,$4,$5,$6)',[b.workspace,b.form,b.request,b.expected,b.message_template,JSON.stringify(b.variables)]);await route.abort()})
 await owner.click('Turn on this welcome');await page.getByText('Could not confirm the change.').waitFor();assert.equal((await db.query('select 1 from public.workflows')).rows.length,1);await owner.click('Turn on this welcome')
 await see('Template: welcome_note');assert.equal((await db.query('select 1 from public.workflows')).rows.length,1)
 await owner.click(`Practice lead for ${form}: Said yes`);await until(owner,'Refresh Meta ads',()=>page.getByText('Permission recorded · Welcome sent',{exact:true}))
 await owner.click(`Practice lead for ${form}: Said no`);await until(owner,'Refresh Meta ads',()=>page.getByText('Did not say yes · No welcome: No marketing permission recorded',{exact:true}))
 await owner.click(`Practice lead for ${form}: Did not answer`);await until(owner,'Refresh Meta ads',()=>page.getByText('Did not answer about permission · No welcome: No marketing permission recorded',{exact:true}))
 await snap('on');assert.equal((await db.query("select 1 from crm_fake.outbound_intents where template_id is not null and state='sent'")).rows.length,1)
 await owner.click('Turn off the welcome for '+form);await page.getByRole('button',{name:'Turn on the welcome for '+form}).waitFor();await owner.click('Turn on the welcome for '+form);await page.getByRole('button',{name:'Turn off the welcome for '+form}).waitFor()
 // The template loses its approval.
 await db.query("update public.templates set state='rejected' where id=$1",[template]);await owner.click('Refresh Meta ads');await see('Its template is no longer approved, so nothing is sent. Choose another one.');await see('Not sending');await snap('stuck')
 await db.query("update public.templates set state='approved' where id=$1",[template])
 // The proof is on the lead, with nobody's name on it.
 const {rows:[yes]}=await db.query("select l.name,l.id from public.leads l join public.consent_events e on e.lead_id=l.id limit 1");await db.query("update public.leads set name='Welcomed Person' where id=$1",[yes.id])
 const agent=await enter(people.agent,1280);await agent.click('Leads');await agent.click('Open lead Welcomed Person');await agent.page.getByText('Marketing consent recorded: Ad form “Admissions enquiry”: “May we send you offers?” Answer: “Yes”.').first().waitFor();await agent.page.getByText('Marketing messages are allowed for this phone number.').waitFor();await agent.fits()
 // It is an ordinary automation: visible, editable, and it can start for any form or a certain one.
 const wide=await enter(people.owner,1280);await wide.click('More');await wide.click('Automations');await wide.page.getByText('Welcome: '+form,{exact:true}).waitFor();await wide.click('Edit Welcome: '+form);await wide.page.getByText('The form “Admissions enquiry” is filled in').first().waitFor()
 assert.equal(await wide.page.getByRole('button',{name:'Start with form: '+form}).getAttribute('aria-pressed'),'true');if(process.env.SHOTS)await wide.page.screenshot({path:process.env.SHOTS+'/automation.png'})
 await wide.click('Start with form: Any form');await wide.click('Save automation');await wide.page.getByText('You have changes that are not published yet.').waitFor()
 await owner.click('Refresh Meta ads');await see('You changed it in Automations. Edit it there, or choose a new one here.')
 // A manager writes automations too and sees the names of forms, but not the ads page.
 const manager=await enter(people.manager,360);await manager.click('More');assert.equal(await manager.page.getByText('Meta ads').count(),0);await manager.click('Automations');await manager.click('New automation');await manager.click('An ad form is filled in');await manager.click('Start with form: '+form);await manager.fits()
 const total=async()=>(await db.query('select count(*)::int n from crm_fake.ad_leads where tenant_id=$1',[w])).rows[0].n
 const before=await total()
 await owner.click('Deny practice access');await see('Practice permission denied')
 await owner.click('Allow practice access');await owner.click('Simulate an ad lead');await see('Sample received.')
 await owner.click('Revoke practice access');await see('Practice access revoked')
 await owner.click('Allow practice access');await owner.click('Replay the same event');await see('Duplicate ignored.')
 assert.equal(await total(),before+1);await owner.fits()
 // Hindi, on a wide screen too.
 await wide.click('More');await wide.click('Meta ads');const p=wide.page;if(process.env.SHOTS){await p.waitForTimeout(400);await p.screenshot({path:process.env.SHOTS+'/wide.png'})}
 await wide.click('More').catch(()=>{});await wide.click('Language: English');await wide.click('Language हिन्दी');await p.getByRole('button',{name:'Meta विज्ञापन',exact:true}).last().click()
 await p.getByText('अनुमति दर्ज हुई · स्वागत संदेश भेजा गया',{exact:true}).waitFor();await p.getByText('हाँ नहीं कहा · स्वागत संदेश नहीं गया: ',{exact:false}).waitFor();await p.getByText('अनुमति पूछता है: “May we send you offers?”',{exact:true}).waitFor()
 await p.getByRole('button',{name:form+' का स्वागत संदेश बदलें',exact:true}).click();await p.getByText('उन्हें यह मिलेगा',{exact:true}).waitFor();await p.getByText(form+' के लिए स्वागत संदेश',{exact:true}).waitFor();await wide.fits();if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/hindi.png'})
 assert.deepEqual([...owner.errors,...agent.errors,...wide.errors,...manager.errors],[])
})
console.log('PASS ad welcome on phone and desktop, Hindi too')
