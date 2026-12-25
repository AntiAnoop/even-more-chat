import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// A workspace for a kind of business: its own menu, the + page, own names, order, hiding, and the same in Hindi.
await withDemo(async({demo,people,open,enter,shot})=>{
 const {db,workspace:old}=demo,owner=await open(people.owner,360),{page,click,fits}=owner
 const button=name=>page.getByRole('button',{name,exact:true}),see=text=>page.getByText(text,{exact:true}).first().waitFor(),gone=name=>button(name).waitFor({state:'detached'})
 const make=async(name,kind,type)=>{await page.getByLabel('Workspace name').fill(name);assert.ok(await button('Create demo workspace').isDisabled());await click('Type of business: Choose one');await click('Type of business '+kind);if(type){await click('Which kind?: Choose later');await click('Which kind? '+type)}}
 // Properties come first here, so the new order shows in which button comes first on the page.
 const above=(a,b)=>page.waitForFunction(([a,b])=>{const at=n=>[...document.querySelectorAll('button,[role=button]')].findIndex(e=>e.getAttribute('aria-label')===`Move ${n} up`);return at(a)>=0&&at(a)<at(b)},[a,b])
 // Real estate has no shop.
 await make('Green Homes','Real estate','Builder');await see('Inquiry → Qualified → Visit planned → Visited → Negotiation → Booked → Lost');await see('Starts with: Properties, Site visits, Payments');await page.getByText('Still being built: Offers',{exact:false}).waitFor();await fits();await shot(page,'sections-1-create')
 await click('Create demo workspace');await page.getByText('No conversations yet').waitFor();await click('More');await button('Sections').waitFor();await button('Properties').waitFor();await button('Site visits').waitFor()
 assert.equal(await button('Products').count(),0);assert.equal(await button('Orders').count(),0);await fits();await shot(page,'sections-2-menu')
 await click('Templates');await button('Start from Site visit invite').waitFor();assert.equal(await button('Start from Cart reminder').count(),0);await click('More examples');await button('Start from Cart reminder').waitFor();await click('Back to More')
 await click('Automations');await button('Start from Property enquiry menu').waitFor();assert.equal(await button('Start from Remind about a left cart').count(),0);await click('Start from Property enquiry menu');await button('Back to Automations').waitFor();assert.equal(await button('A cart was left').count(),0);await fits();await click('Back to Automations');await button('Back to More').or(button('Leave')).first().waitFor();if(await button('Leave').count())await click('Leave');await click('Back to More')
 // Adding orders brings products, because an order is made of them.
 await click('Sections');await see('From other businesses');await fits();await shot(page,'sections-3-add');await click('Add Orders');await button('Hide Orders').waitFor();await button('Hide Products').waitFor()
 // An own name, also in the menu and on the page itself.
 await click('Rename Products');await page.getByLabel('Name in the menu').fill('Brochures');await click('Save name');await button('Hide Brochures').waitFor();await click('Move Orders up');await above('Orders','Brochures');await shot(page,'sections-4-named')
 await click('Back to More');await button('Brochures').waitFor();const order=await page.evaluate(()=>[...document.querySelectorAll('button,[role=button]')].map(e=>e.getAttribute('aria-label')??e.textContent).filter(x=>['Orders','Brochures'].includes(x)));assert.deepEqual(order,['Orders','Brochures'])
 await click('Sections');await click('Move AI assistant up');await above('AI assistant','Meta ads');await click('Back to More');await button('AI assistant').waitFor();const menu=await page.evaluate(()=>[...document.querySelectorAll('button,[role=button]')].map(e=>e.getAttribute('aria-label')??e.textContent).filter(x=>['Orders','Brochures','Meta ads','AI assistant'].includes(x)));assert.deepEqual(menu,['Orders','Brochures','AI assistant','Meta ads'])
 await click('Brochures');await see('Brochures');await click('Back to More')
 // Hiding asks first, and says what goes with it.
 await click('Sections');await click('Hide Brochures');await see('Hide Brochures?');await see('Orders are made of products, so Orders is hidden too.');await fits();await shot(page,'sections-5-hide');await click('Keep it');await click('Hide Brochures');await click('Hide it');await button('Add Brochures').waitFor();await button('Add Orders').waitFor()
 // Someone else changed it meanwhile: told, and the latest is shown.
 const [{id}]=(await db.query("select id from tenants where name='Green Homes'")).rows;const {version}=await demo.call(people.owner,'workspace_setup($1)',[id]);await demo.call(people.owner,'save_sections($1,$2,$3)',[id,version,JSON.stringify([{key:'products',shown:true,name:'Price lists'}])])
 await click('Add Orders');await button('Hide Price lists').waitFor();assert.equal(await button('Hide Orders').count(),0)
 await click('Back to More');await click('Language: English');await click('Language हिन्दी');await button('सेक्शन').waitFor();await button('Price lists').waitFor();await click('सेक्शन');await see('आपके मेन्यू में');await button('ऑर्डर जोड़ें').or(button('Add ऑर्डर')).waitFor();await fits();await shot(page,'sections-6-hindi')
 assert.deepEqual(owner.errors,[])
 // The older workspace loses nothing, and the team sees no page for changing sections.
 const agent=await enter(people.agent,1280);await agent.click('More');assert.equal(await agent.page.getByRole('button',{name:'Sections',exact:true}).count(),0);await agent.page.getByRole('button',{name:'Products',exact:true}).waitFor();await agent.fits();assert.deepEqual(agent.errors,[])
 const wide=await open(people.owner,1280);await wide.page.getByRole('button',{name:'Open workspace',exact:true}).first().click();await wide.click('More');await wide.page.getByRole('button',{name:'Orders',exact:true}).waitFor();await wide.click('Sections');await wide.fits();await shot(wide.page,'sections-7-wide');assert.deepEqual(wide.errors,[])
 assert.ok(old);console.log('PASS a menu for each business, adding, naming, ordering and hiding sections, and Hindi')
})
