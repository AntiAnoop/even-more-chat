import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The owner opens every lead to an agent and takes campaigns and export from a manager. Both see the change.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,db,workspace:w}=demo
 const mira=(await db.query("select h.id t,l.id l from public.leads l join crm_fake.threads h on h.lead_id=l.id where l.name='Mira Example'")).rows[0]
 await call(people.owner,'assign_chat($1,$2,(select version from public.leads where id=$3),null)',[w,mira.t,mira.l])
 const owner=await enter(people.owner,360),{page,click,fits}=owner
 await click('More');await click('Team');await click('Access for '+people.agent)
 const flip=async name=>{const s=page.getByRole('switch',{name,exact:true}),was=await s.getAttribute('aria-checked');await s.click();await page.locator(`[role=switch][aria-label="${name}"][aria-checked="${was==='true'?'false':'true'}"]`).waitFor()}
 assert.equal(await page.getByRole('switch',{name:'Campaigns and automations'}).count(),0)
 await flip('See every lead');await page.getByText('Sees every lead',{exact:false}).first().waitFor();await fits();await shot(page,'permissions-agent')
 await click('Access for '+people.agent);await click('Access for '+people.manager);await flip('Export leads');await flip('Campaigns and automations');await fits();await shot(page,'permissions-manager')
 await click('Back to More');await click('History');await page.getByText('Can no longer use campaigns and automations').waitFor();await page.getByText('Can see every lead').waitFor()
 assert.deepEqual(owner.errors,[])

 const agent=await enter(people.agent,1280);await agent.page.getByText('Mira Example').first().waitFor();await agent.click('Leads');await agent.page.getByText('Mira Example').first().waitFor();assert.deepEqual(agent.errors,[])
 const manager=await enter(people.manager,1280);await manager.click('More');await manager.page.getByRole('button',{name:'Reports',exact:true}).waitFor()
 for(const name of ['Campaigns','Templates','Automations','Export'])assert.equal(await manager.page.getByRole('button',{name,exact:true}).count(),0,name)
 assert.equal(await manager.page.getByRole('button',{name:'Saved replies',exact:true}).count(),1);assert.deepEqual(manager.errors,[])
 console.log('PASS permissions for one person')
})
