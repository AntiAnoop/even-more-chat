import {chromium} from 'playwright-core'
import {createServer} from 'vite'
import assert from 'node:assert/strict'

export async function sessionBrowser({key,populated,member,owner,generator,revoke}){
 process.env.VITE_SUPABASE_PUBLISHABLE_KEY=key
 const server=await createServer({root:'web',server:{host:'127.0.0.1'}})
 let browser
 try{
   await server.listen()
   browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})})
   async function open(credentials){
     const page=await browser.newPage({viewport:{width:360,height:800}})
     page.setDefaultTimeout(20000)
     let revisions=0
     page.on('response',r=>{
       if(r.ok()&&new URL(r.url()).pathname==='/rest/v1/access_signals'&&r.request().method()==='GET')revisions++
     })
     await page.goto('http://127.0.0.1:5173/')
     const button=name=>page.getByRole('button',{name,exact:true})
     await page.getByLabel('Email',{exact:true}).fill(credentials.email)
     await page.getByLabel('Password').fill(credentials.password)
     await button('Sign in').click()
     return {page,button,ready:async()=>{
       for(let n=0;n<200&&revisions<2;n++)await page.waitForTimeout(100)
       assert.ok(revisions>=2,'Missing initial and post-subscription revision checks')
     }}
   }
   const agent=await open(member)
   await agent.button('Open workspace').click()
   await agent.button('Leads').click()
   const lead=agent.page.getByText(/Synthetic enquiry/)
   await lead.waitFor()
   await agent.ready()
   // The chat list shows the latest message from either side. Here that is the agent's reply.
   const preview=agent.page.getByText('Synthetic answer',{exact:true})
   if(populated){
     await agent.button('Chats').click()
     await preview.waitFor()
     await agent.button('More').click()
     await agent.button('Sign out').waitFor()
     assert.equal(await agent.button('Usage').count(),0)
     await agent.button('Chats').click()
     await preview.waitFor()
   }
   await revoke()
   await agent.page.getByText(/Access changed/).waitFor()
   assert.equal(await lead.count(),0)
   assert.equal(await preview.count(),0)
   assert.equal(await agent.page.getByText(/Synthetic school/).count(),0)
   await agent.button('Refresh').click()
   await agent.page.getByText('No active workspaces.').waitFor()
   await agent.page.close()

   const returning=await open(owner)
   await returning.button('Continue verification').click()
   const input=returning.page.getByLabel('Authenticator code')
   await input.waitFor()
   assert.equal(await returning.page.getByText(/Synthetic school/).count(),0)
   assert.equal(await returning.page.getByText(/Add this setup key/).count(),0)
   // Simulate a rejected challenge once. The retry uses the real isolated Auth service.
   await returning.page.route('**/auth/v1/factors/*/verify',async route=>{
     await route.fulfill({status:422,json:{code:422,error_code:'mfa_verification_failed',msg:'Verification failed'},headers:{'access-control-allow-origin':'*'}})
   },{times:1})
   await input.fill('000000')
   await returning.button('Verify').click()
   await returning.page.getByText(/Verification failed/).waitFor()
   assert.equal(await input.inputValue(),'')
   assert.equal(await returning.page.getByText(/Synthetic school/).count(),0)
   // Never reuse the enrollment code, even on fast machines.
   const wait=generator.remaining()
   await new Promise(resolve=>setTimeout(resolve,wait+300))
   await input.fill(generator.generate())
   await returning.button('Verify').click()
   await returning.button('Open workspace').click()
   await returning.button('More').click()
   if(populated){
     await returning.button('Usage').click()
     await returning.page.getByText(/1 used today.*1 on hold/).waitFor()
     await returning.button('Back to More').click()
   }
   await returning.button('Sign out').click()
   await returning.page.getByLabel('Password').waitFor()
   assert.equal(await returning.page.getByText(/Synthetic school/).count(),0)
   console.log('Chrome verified revocation, returning owner MFA and sign-out')
 }finally{
   await browser?.close()
   await server.close()
 }
}