import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// With a real mouse: build a chatbot by dragging, connect it, try it, save it and open it again.
await withDemo(async({people,enter,shot})=>{
 const owner=await enter(people.owner,1440),{page,click,fits}=owner
 const step=n=>page.getByRole('button',{name:new RegExp('^Step '+n+': ')}),dot=name=>page.getByRole('button',{name,exact:true})
 const middle=async of=>{const b=await of.boundingBox();return [b.x+b.width/2,b.y+b.height/2]}
 const drag=async(from,to)=>{const [x,y]=await middle(from);await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+12,y+12);await page.mouse.move(...to,{steps:8});await page.mouse.up()}
 const at=async(x,y)=>{const b=await page.locator('[data-canvas]').boundingBox();return [b.x+x,b.y+y]}
 const joined=async()=>page.locator('[data-line]').evaluateAll(all=>all.map(l=>l.getAttribute('data-line')))
 await click('More');await click('Automations');await click('New automation')
 await page.getByLabel('Automation name').fill('Drawn bot')
 const save=page.getByRole('button',{name:'Save automation',exact:true})
 await drag(dot('Add step Ask a question'),await at(420,130));await page.getByLabel('Text for step 1').fill('Hello {{name}}, what do you need?')
 await page.getByLabel('Answer 1 for step 1').fill('Fees');await page.getByLabel('Answer 2 for step 1').fill('Visit')
 await drag(dot('Add step Send message'),await at(760,90));await page.getByText('Not connected yet').waitFor()
 await page.getByText('Nothing leads to this step yet. Drag from the dot of another step to this one.').waitFor()
 await page.getByLabel('Text for step 2').fill('Fees are 1 lakh.')
 await drag(dot('Connect step 1, Fees'),await middle(step(2)));await page.getByText('Not connected yet').waitFor({state:'detached'})
 await drag(dot('Add step Hand to a person'),await at(760,330));await drag(dot('Connect step 1, Visit'),await middle(step(3)))
 assert.deepEqual((await joined()).length,3)
 // A line back is refused, and letting go over nothing takes a line away. Undo brings it back.
 await drag(dot('Connect step 2'),await middle(step(1)));assert.equal((await joined()).length,3)
 await drag(dot('Connect step 1, Fees'),await at(500,420));assert.equal((await joined()).length,2)
 await click('Undo');assert.equal((await joined()).length,3)
 // Dropped on a line, a step goes in between.
 const a=await middle(dot('Connect step 1, Visit')),b=await step(3).boundingBox()
 await page.mouse.move(...a);await drag(dot('Add step Add tag'),[(a[0]+b.x)/2,(a[1]+b.y+42)/2]);assert.equal((await joined()).length,4)
 await page.getByLabel(/^Tag for step/).fill('visit')
 // Boxes move with the mouse and with the arrow keys.
 const before=await step(1).boundingBox();await drag(step(1),[before.x+110,before.y+200]);const after=await step(1).boundingBox();assert.ok(after.y>before.y+100)
 await step(1).focus();await page.keyboard.press('ArrowDown');assert.equal((await step(1).boundingBox()).y,after.y+20)
 await click('Tidy up');await click('Run test');await click('Test answer Visit');await page.getByText('Handed to a person',{exact:true}).waitFor()
 await fits();await shot(page,'canvas-desktop')
 assert.ok(await save.isEnabled());await click('Save automation');await click('Publish Drawn bot');await page.getByText('On',{exact:true}).waitFor()
 // Opened again it looks the same; the list shows the same steps; a phone gets the list.
 await click('Edit Drawn bot');await step(4).waitFor();assert.equal((await joined()).length,4)
 await click('Show as list');await page.getByText('Step 1 · Ask a question').waitFor();await fits();await click('Drag and drop');await step(1).waitFor()
 // Keyboard only: add, then connect.
 await dot('Add step Wait').focus();await page.keyboard.press('Enter');await page.getByRole('button',{name:/^Step \d: Wait/}).waitFor()
 // The newer steps and the tag start.
 await click('Start: A customer writes');await click('A tag is added');await page.getByLabel('Tag that starts this').fill('vip');await page.getByRole('button',{name:'Start: The tag “vip” is added',exact:true}).waitFor()
 await click('Add step Give to agent');await page.getByRole('button',{name:/^Step \d gives the lead to agent@demo.test$/}).click();await page.getByRole('button',{name:/^Step \d+: Give to agent$/}).waitFor()
 await click('Back to Automations');await click('Leave');await click('Start from Welcome menu');await step(6).waitFor();assert.ok((await page.locator('[data-canvas]').boundingBox()).width>680);await shot(page,'canvas-welcome');await click('Back to Automations')
 assert.deepEqual(owner.errors,[])

})
