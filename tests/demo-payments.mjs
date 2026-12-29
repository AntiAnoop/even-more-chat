import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The owner sets up practice UPI, splits a price into stages, asks in a chat, records what came and refunds.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w])
 await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'payments',shown:true}])])
 const owner=await enter(people.owner,360),{page,click,fits}=owner,see=(text,p=page)=>p.getByText(text,{exact:true}).first().waitFor(),fill=(name,text)=>page.getByLabel(name,{exact:true}).fill(text),button=(name,p=page)=>p.getByRole('button',{name,exact:true})
 await click('More');await click('Payments');await see('No payments here');await click('Set up UPI')
 await fill('Name the customer sees','Green Park Homes');await fill('Practice UPI ID','me@okbank');assert.ok(await button('Save UPI settings').isDisabled())
 await fill('Practice UPI ID','greenpark');await see('greenpark@practice');await fits();await shot(page,'payments-1-setup');await click('Save UPI settings');await see('Still to collect')
 // A plan for one lead. The shares must make 100, and the parts add up to the price.
 await click('Back to More');await click('Leads');await click('Open lead Mira Example');await click('Payment plan');await fill('Full price','65 lakh');await see('₹65,00,000');await see('₹13,00,000')
 await fill('Share of stage 1 in %','5');await see('The shares add up to 95%. They must make 100%.');assert.ok(await button('Save plan').isDisabled());await fill('Share of stage 1 in %','10');await see('The shares add up to 100%.');await fits();await shot(page,'payments-2-plan')
 await click('Save plan');await see('₹65,00,000 left to pay');await fits();await shot(page,'payments-3-lead')
 assert.equal(Number((await db.query('select sum(amount)::text n from crm_fake.dues')).rows[0].n),650000000)
 // Asked in the chat, with a QR picture and a reference.
 await click('Back to Leads');await click('Chats');await click('Open conversation with Mira Example');await click('Attach and more');await click('Ask for payment');await click('Ask for Booking amount')
 await page.getByLabel('Practice QR code for ₹6,50,000',{exact:true}).waitFor();await fits();await shot(page,'payments-4-ask');await click('Send request');await page.getByText(/Payment request: Booking amount/).first().waitFor();await fits();await shot(page,'payments-5-chat')
 assert.equal((await db.query('select count(*)::int n from crm_fake.chat_files')).rows[0].n,1)
 await click('Back to Chats');await click('More');await click('Payments');await click('Customer says paid');await see('The customer says this is paid. Check your bank before you record it.')
 await click('Show payments: Check bank');await see('The customer says this is paid. Check your bank before you record it.');await click('Record payment');await fill('Amount received','2 lakh');assert.ok(await button('Save payment').isDisabled())
 await fill('Bank or UPI reference number','4123 4567 8901');await fits();await shot(page,'payments-6-record');await click('Save payment');await see('No payments here')
 await click('Show payments: To collect');await see('₹2,00,000 of ₹6,50,000');await see('Part paid')
 // A receipt for the recorded money, in the chat.
 await click('Back to More');await click('Chats');await click('Open conversation with Mira Example');await click('Attach and more');await click('Ask for payment');await see('Send a receipt');await button('Send the receipt of ₹2,00,000').scrollIntoViewIfNeeded();await fits();await shot(page,'payments-5b-receipt');await click('Send the receipt of ₹2,00,000');await page.getByText(/Payment received: ₹2,00,000/).first().waitFor();await click('Back to Chats');await click('More');await click('Payments')
 // The same bank reference cannot count twice, and more than is left needs a second yes.
 await button('Record payment').first().click();await fill('Bank or UPI reference number','412345678901');await click('Save payment');await see('This bank reference is already recorded in this workspace. Check the number.')
 await fill('Bank or UPI reference number','500000000001');await fill('Amount received','5 lakh');await see('This is ₹50,000 more than what is left.');assert.ok(await button('Save payment').isDisabled());await click('Yes, extra was paid');await click('Save payment')
 await click('Show payments: Paid');await see('₹50,000 extra was paid. Refund it or use it for the next payment.');await click('Refund');await fill('Amount to refund','50000');await click('Save refund')
 await click('Show payments: Refunds');await see('Refund: Booking amount');await see('Refund due');await fits();await shot(page,'payments-7-refund')
 // A wrong entry is taken back on the lead page, and both stay.
 await click('Back to More');await click('Leads');await click('Open lead Mira Example');await click('Take back the entry of ₹2,00,000');await click('Yes, take it back');await page.getByText(/₹2,00,000 · UPI · 412345678901 .*Taken back/).waitFor()
 // Six equal monthly parts, without percentages.
 await click('Payment plan');await click('6 monthly parts');await fill('Full price','1 lakh');await see('₹16,667');await see('₹16,665');assert.equal(await page.getByLabel('Share of stage 1 in %',{exact:true}).count(),0);await see('Every part is the same. The last one takes what rounding leaves over.');await fits();await shot(page,'payments-7b-monthly');await click('Save plan');await see('Part 1 of 6');assert.equal(Number((await db.query("select sum(amount)::text n from crm_fake.dues where title like 'Part % of 6'")).rows[0].n),10000000)
 // What came in and what is late, in Reports.
 await click('Back to Leads');await click('More');await click('Reports');await see('Money received and still to come');await page.getByText('Who recorded it',{exact:true}).scrollIntoViewIfNeeded();await fits();await shot(page,'payments-7c-report')
 // An agent asks for money but records it only when the owner allows it. An analyst only looks.
 const agent=await enter(people.agent,1280),a=agent.page;await agent.click('More');await agent.click('Payments');await see('Still to collect',a);await button('Show QR',a).first().waitFor();assert.equal(await button('Record payment',a).count(),0);assert.equal(await button('UPI settings',a).count(),0);await agent.fits();await shot(a,'payments-8-agent')
 const member=(await db.query('select user_id from public.memberships m join auth.users u on u.id=m.user_id where m.tenant_id=$1 and u.email=$2',[w,people.agent])).rows[0].user_id;await call(people.owner,"set_right($1,$2,'payments',true)",[w,member]);await agent.click('Refresh payments');await button('Record payment',a).first().waitFor()
 const analyst=await enter(people.analyst,360);await analyst.click('Leads');await analyst.click('Open lead Mira Example');await see('Payments',analyst.page);assert.equal(await button('Show QR',analyst.page).count()+await button('Edit payment Agreement',analyst.page).count(),0)
 console.log('PASS practice UPI, a payment plan, asking in a chat, recording, extra money, a refund, and who may do what')
})
