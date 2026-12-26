import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The owner switches on both alerts, opens a waiting chat, reads yesterday and makes a chat link.
await withDemo(async({demo,people,enter,shot})=>{
 const {db,workspace:w}=demo;await db.query('delete from crm_fake.notices');const s=await enter(people.owner,360),{page,click,fits}=s,see=t=>page.getByText(t,{exact:true}).first().waitFor()
 await click('More');await click('Notifications');await see('What to tell you');await click('Warn when nobody has replied: Off');await click('Warn when nobody has replied After 15 minutes')
 await page.getByRole('button',{name:/^No reply yet: /}).first().waitFor();await page.getByRole('switch',{name:'Daily summary at 9 am'}).click();await page.getByRole('switch',{name:'Daily summary at 9 am',checked:true}).waitFor();await fits();await shot(page,'owner-1-alerts')
 assert.deepEqual((await db.query('select wait_minutes,summary from crm_fake.owner_settings where tenant_id=$1',[w])).rows,[{wait_minutes:15,summary:true}])
 await page.getByRole('button',{name:/^No reply yet: /}).first().click();await page.getByRole('button',{name:'Back to Chats',exact:true}).waitFor();await fits();await click('Back to Chats')
 await click('More');await click('Home');await see('Yesterday');await see('Customers who wrote');await page.getByText('Yesterday',{exact:true}).scrollIntoViewIfNeeded();await fits();await shot(page,'owner-2-summary')
 await click('Back to More');await click('Chat link');await see('Save number');await page.getByLabel('WhatsApp number of your business',{exact:true}).fill('98765 43210');await see('+919876543210');await click('Save number');await see('No chat links yet')
 await click('New chat link');await page.getByLabel('Where you will use it',{exact:true}).fill('Shop counter');await page.getByLabel('First message of the customer',{exact:true}).fill('Hello, I saw your shop');await fits();await click('Save link')
 await page.getByLabel('QR code of Shop counter',{exact:true}).waitFor();await see('https://wa.me/919876543210?text=Hello%2C%20I%20saw%20your%20shop');await page.getByRole('button',{name:'Save QR code',exact:true}).scrollIntoViewIfNeeded();await fits();await shot(page,'owner-3-link')
 const [file]=await Promise.all([page.waitForEvent('download'),click('Save QR code')]);assert.equal(file.suggestedFilename(),'chat-link.png')
 await click('New chat link');await page.getByLabel('Where you will use it',{exact:true}).fill('Poster');await page.getByLabel('First message of the customer',{exact:true}).fill('hello, i saw your shop');await click('Save link');await see('Another link has the same first message. Change a word, so you can tell them apart.')
 assert.deepEqual(s.errors.filter(e=>!/409|400/.test(e)),[])
 const a=await enter(people.agent,360);await a.click('More');assert.equal(await a.page.getByRole('button',{name:'Chat link',exact:true}).count(),0);await a.click('Notifications');await a.page.getByText('Shown inside the app.',{exact:false}).waitFor();assert.equal(await a.page.getByText('What to tell you',{exact:true}).count(),0)
 console.log('PASS alerts, yesterday and a chat link')
})
