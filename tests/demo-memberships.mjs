import {withDemo} from './app.mjs'

// The owner of a gym adds a plan, starts a membership, asks for it by UPI and renews it. The report counts it.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w])
 await db.query("update public.tenants set category='salon' where id=$1",[w]);await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify(['memberships','payments'].map(key=>({key,shown:true})))]);await call(people.owner,"save_pay_setup($1,null,'Gym','gym@practice',true)",[w])
 const {page,click,fits}=await enter(people.owner,360),fill=(name,text)=>page.getByLabel(name,{exact:true}).fill(text),see=text=>page.getByText(text,{exact:true}).first().waitFor()
 await click('More');await click('Memberships');await see('Nothing ends in the next 30 days');await click('Show: Plans');await see('No plans yet');await click('New plan');await fill('Plan name','Gym 1 month');await fill('Price in rupees','1500');await fits();await click('Save plan');await see('₹1,500 · 1 month')
 await click('New membership');await page.getByRole('button',{name:/Mira Example/}).first().click();await click('Plan: Gym 1 month');await fits();await shot(page,'memberships-1-new');await click('Start membership');await see('Running')
 await click('Ask Mira Example to pay for Gym 1 month');await page.getByText(/choose the payment\.$/).first().waitFor();await db.query("update crm_fake.passes set starts_on=starts_on-28,ends_on=crm_fake.today(tenant_id)+3");await click('Refresh memberships');await see('Days left: 3');await fits();await page.waitForTimeout(600);await shot(page,'memberships-2-list')
 await click('Renew Gym 1 month for Mira Example');await page.getByText(/so no day is lost\.$/).waitFor();await fits();await click('Renew');await see('Already renewed');await see('Starts later')
 await click('Back to More');await click('Reports');await see('Renewals and customers who stopped coming');await page.getByText('Renewals and customers who stopped coming',{exact:true}).scrollIntoViewIfNeeded();await fits();await shot(page,'memberships-3-report')
 await page.getByRole('button',{name:/^Back/}).first().click();await page.getByRole('button',{name:/^(Back|Leads)/}).first().click();await page.getByText('Mira Example',{exact:true}).first().click();await page.getByText('Already renewed',{exact:true}).first().waitFor();await fits()
 const agent=await enter(people.agent,1280);await agent.click('More');await agent.click('Memberships');await agent.click('Show: Running now');await agent.page.getByText('Mira Example',{exact:true}).first().waitFor();await agent.fits();await agent.click('Show: Plans');await agent.page.getByText('Gym 1 month',{exact:true}).first().waitFor();if(await agent.page.getByRole('button',{name:'New plan'}).count())throw Error('An agent must not change plans')
 console.log('PASS a membership is sold, asked by UPI, renewed and counted')
})
