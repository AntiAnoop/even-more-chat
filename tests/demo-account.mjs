import test from 'node:test'
import assert from 'node:assert/strict'
import {people} from '../server/demo.ts'
import {withDemo} from './app.mjs'
test('deleting your own account from the list of workspaces',()=>withDemo(async({demo,enter})=>{
 const s=await enter(people.agent,360),{page,click,fits}=s
 await click('More');await click('Switch workspace');await click('Delete my account')
 const field=page.getByLabel('Type your email address to confirm'),button=page.getByRole('button',{name:'Delete for ever',exact:true})
 await field.fill('someone@demo.test');assert.equal(await button.isDisabled(),true);await fits()
 await field.fill(people.agent);await button.click();await page.getByText('Your account is deleted.').waitFor();await page.getByRole('button',{name:'Sign in',exact:true}).waitFor()
 assert.equal((await demo.db.query('select from auth.users where email=$1',[people.agent])).rows.length,0)
 // An owner is told what to do first.
 const o=await enter(people.owner,1280);await o.click('More');await o.click('Switch workspace');await o.click('Delete my account')
 await o.page.getByLabel('Type your email address to confirm').fill(people.owner);await o.click('Delete for ever');await o.page.getByText(/You own a workspace\. Close it first/).waitFor()
}))
