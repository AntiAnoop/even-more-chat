import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {withDemo} from './app.mjs'

// The owner narrows a report, saves it as a file, and copies a campaign and an automation.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,db,ids,workspace:w}=demo,template=randomUUID(),campaign=randomUUID(),flow=randomUUID()
 await call(people.owner,'capture_lead($1,gen_random_uuid(),$2,null,$3,null)',[w,'Site Example','Website'])
 await call(people.owner,"save_template($1,$2,null,'offer','en','marketing','Hello {{name}}, see {{place}}.',$3)",[w,template,JSON.stringify({name:'Sam',place:'Pune'})])
 await call(people.owner,'submit_template($1,$2,0)',[w,template]);await db.query('select crm_fake.review_templates()')
 await call(people.owner,"save_campaign($1,$2,null,'June offer',$3,null,null,$4)",[w,campaign,template,JSON.stringify({name:{from:'name'},place:{from:'text',text:'our office'}})])
 await db.query("update public.campaigns set state='cancelled' where id=$1",[campaign])
 await call(people.owner,"save_workflow($1,$2,null,'Greeting',$3)",[w,flow,JSON.stringify({trigger:{type:'inbound'},steps:[{id:'a',type:'message',text:'Hi there'}]})])
 const s=await enter(people.owner,360),{page,click,fits}=s
 await click('More');await click('Reports');await page.getByText('New leads by source').waitFor();await click('Source: Every source');await click('Source Website')
 await page.getByRole('button',{name:'Source: Website',exact:true}).waitFor();await page.getByText('Not set',{exact:true}).waitFor({state:'detached'})
 await click('Person: Everyone');await click('Person '+people.agent);await page.getByText('No new leads in this period.').waitFor();await fits();await shot(page,'reports-narrow')
 await click('Person: '+people.agent);await click('Person Everyone');await page.getByText('Website: 1').waitFor({timeout:2000}).catch(()=>{})
 const file=page.waitForEvent('download');await click('Save as a file');const text=await readFile(await (await file).path(),'utf8')
 assert.match(text,/New leads,1/);assert.match(text,/Source,Website/)
 await click('Back to More');await click('Campaigns');await click('Copy June offer');assert.equal(await page.getByLabel('Campaign name').inputValue(),'June offer (copy)');assert.equal(await page.getByLabel('Text for place').inputValue(),'our office')
 await click('Save and check audience');await page.getByText('will receive this',{exact:false}).waitFor();await fits()
 await click('Back to Campaigns');await click('Back to More');await click('Automations');await click('Copy Greeting');assert.equal(await page.getByLabel('Automation name').inputValue(),'Greeting (copy)')
 await click('Save automation');await page.getByRole('button',{name:'Publish Greeting (copy)',exact:true}).waitFor();await fits()
 assert.equal((await db.query("select from public.workflows where name like 'Greeting%'")).rows.length,2);assert.deepEqual(s.errors,[]);void ids
 console.log('PASS report filters and copies')
})
