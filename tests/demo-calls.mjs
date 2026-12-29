import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// A college plans a counselling call with whoever is free, then a campus visit, and sends the call's time in the chat.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w])
 await call(people.owner,"save_business($1,$2,'education','College')",[w,version]);await call(people.owner,'save_sections($1,$2,$3)',[w,version+1,JSON.stringify([{key:'visits',shown:true}])]);await call(people.owner,"save_calendar($1,array[1,2,3,4,5,6,7],600,1080,30,24,'Main campus')",[w])
 const {page,click,fits}=await enter(people.owner,360),slot=n=>page.getByRole('button',{name:/^Visit time: /}).nth(n).click(),see=text=>page.getByText(text,{exact:true}).first().waitFor()
 await click('Leads');await click('Open lead Mira Example');await click('Book a call or visit');await click('Anyone free');await click('Visit day: Tomorrow');await slot(0);await page.getByText(/^Free then: /).waitFor();await fits();await shot(page,'calls-1-book');await click('Book call')
 await page.getByText(/^Phone call/).first().waitFor();await click('Move call');await slot(2);await click('Move call');await page.getByRole('button',{name:'Cancel call',exact:true}).waitFor()
 await click('Book a call or visit');await click('In person');assert.equal(await page.getByLabel('Place',{exact:true}).inputValue(),'Main campus');await click('Visit day: Tomorrow');await slot(4);await click('Book visit');await see('Main campus');await fits()
 await click('Back to Leads');await click('More');await click('Calls and visits');await click('Next week').catch(()=>{});await click('Today');await fits();await shot(page,'calls-2-calendar')
 await click('Back to More');await click('Chats');await click('Open conversation with Mira Example');await click('Attach and more');await click('Call or visit');await click('Send call details');await page.getByText(/We will call you: /).last().waitFor();await fits()
 console.log('PASS calls and visits share one calendar')
})
