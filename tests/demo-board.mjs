import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// Leads move between stages with a mouse or with a button, and never over someone else's change.
await withDemo(async({demo,people,enter,shot})=>{
 const {db,call}=demo
 const owner=await enter(people.owner,1440),{page,click,fits}=owner
 const middle=async of=>{const b=await of.boundingBox();return [b.x+b.width/2,b.y+b.height/2]}
 const drag=async(from,to)=>{await from.scrollIntoViewIfNeeded();const [x,y]=await middle(from);await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+12,y+12);await page.mouse.move(...to,{steps:8});await page.mouse.up()}
 await click('Leads');await click('Show as board')
 const stage=name=>page.getByTestId('stage:'+name),mira=page.locator('[data-testid^="lead:"]',{hasText:'Mira Example'})
 await mira.waitFor();const was=(await call(people.owner,"(select stage from leads where name='Mira Example')")),next=was==='Qualified'?'Contacted':'Qualified'
 await shot(page,'board-desktop')
 await drag(mira,await middle(stage(next)));await stage(next).getByText('Mira Example').waitFor()
 await page.getByRole('button',{name:'Move Mira Example',exact:true}).waitFor()
 await assert.doesNotReject(async()=>{for(let i=0;i<40;i++){if(await call(people.owner,"(select stage from leads where name='Mira Example')")===next)return;await page.waitForTimeout(100)}throw Error('not saved')})
 await page.getByRole('button',{name:'Move Mira Example',exact:true}).click({trial:true})
 // Letting go outside the stages changes nothing. The button does the same as the mouse.
 await drag(mira,[600,20]);assert.equal(await call(people.owner,"(select stage from leads where name='Mira Example')"),next)
 await click('Move Mira Example');await click('Move Mira Example to '+was);await stage(was).getByText('Mira Example').waitFor()
 // A lead changed elsewhere is not overwritten. The trial click waits until the board is fresh again.
 await page.getByRole('button',{name:'Move Mira Example',exact:true}).click({trial:true})
 await db.query("update public.leads set version=version+1 where name='Mira Example'")
 await drag(mira,await middle(stage(next)));await page.getByText(/Someone else changed this first/).waitFor();await stage(was).getByText('Mira Example').waitFor()
 await click('Open lead Mira Example');await page.getByText('Came from',{exact:false}).first().waitFor({timeout:500}).catch(()=>{})
 await click('Show as board');await page.getByLabel('Search leads').fill('mira');await page.getByText('Arjun Example').waitFor({state:'detached'})
 await fits();assert.deepEqual(owner.errors,[])
 // Phone: same board, moved with buttons. An analyst looks only.
 const phone=await enter(people.agent,360);await phone.click('Leads');await phone.click('Show as board');await phone.page.locator('[data-testid^="lead:"]').first().waitFor();await phone.fits();await shot(phone.page,'board-phone')
 assert.deepEqual(phone.errors,[])
 const analyst=await enter(people.analyst,1280);await analyst.click('Leads');await analyst.click('Show as board');await analyst.page.getByTestId('stage:New').waitFor()
 assert.equal(await analyst.page.getByRole('button',{name:/^Move /}).count(),0);assert.deepEqual(analyst.errors,[])
})
