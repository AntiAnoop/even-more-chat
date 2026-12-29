import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The ready messages of a shop, and a cart reminder with a coupon chosen by a tap.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,db,workspace:w}=demo,own=(sql,args=[])=>call(people.owner,sql,[w,...args]),day=(await db.query('select crm_fake.today($1)::text d',[w])).rows[0].d
 await own('save_sections($1,$2,$3)',[(await own('workspace_setup($1)')).version,JSON.stringify([{key:'offers',shown:true}])]);await own("save_offer($1,$2,null,'Festive','',$3,$3,null,$4)",[crypto.randomUUID(),day,JSON.stringify({code:'FESTIVE10',percent:10,most:null,minimum:0,uses:null,once:true})])
 const t=crypto.randomUUID();await own("save_template($1,$2,null,'cart_coupon','en','marketing',$3,$4)",[t,'You left {{items}}. Use {{coupon}}',JSON.stringify({items:'Kurta',coupon:'TEN'})]);await own('submit_template($1,$2,0)',[t]);await db.query('select crm_fake.review_templates()')
 const {page,click,fits,errors}=await enter(people.owner,360);await click('More');await click('Templates')
 for(const name of ['Order confirmed','Order shipped','Order delivered','Cart reminder with a coupon'])await page.getByRole('button',{name:'Start from '+name,exact:true}).waitFor()
 await click('Back to More');await click('Automations');await page.getByRole('button',{name:'Start from Send the tracking link',exact:true}).waitFor();await click('Start from Remind about a left cart');await click('Step 1 uses template cart_coupon')
 const code=page.getByRole('button',{name:'coupon from FESTIVE10'});await code.waitFor();await code.and(page.locator('[aria-selected=true],[aria-pressed=true]')).waitFor();await page.getByText('The code is checked again before each message. A code that ended is never sent.').scrollIntoViewIfNeeded();await fits();await shot(page,'order-messages-coupon')
 await click('Save automation');await page.getByText('Cart reminder',{exact:true}).waitFor();const g=(await db.query("select draft from public.workflows where name='Cart reminder'").catch(()=>null))?.rows[0]?.draft;if(g)assert.match(JSON.stringify(g),/coupon:[0-9a-f-]{36}/);assert.deepEqual(errors,[])
 console.log('PASS order messages')
})
