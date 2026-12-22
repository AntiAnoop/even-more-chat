import {chromium} from 'playwright-core'
import {createServer} from 'vite'
import assert from 'node:assert/strict'
import {startDemo,people} from '../server/demo.ts'

// The real app and the real SQL together, with made-up accounts and no mocks.
process.env.VITE_SUPABASE_PUBLISHABLE_KEY='local-demo-only'
const demo=await startDemo()
const web=await createServer({root:'web',server:{host:'127.0.0.1',port:5173,strictPort:true}})
let browser
const shot=async(page,name)=>{if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'/'+name+'.png'})}
try{
 await web.listen()
 browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})})
 const open=async(email,width)=>{
   const page=await browser.newPage({viewport:{width,height:800}})
   page.setDefaultTimeout(12000)
   const errors=[];page.on('pageerror',e=>errors.push(e.message))
   const click=name=>page.getByRole('button',{name,exact:true}).click()
   await page.goto('http://127.0.0.1:5173/')
   await page.getByLabel('Email',{exact:true}).fill(email)
   await page.getByLabel('Password').fill('anything')
   await click('Sign in');await click('Open workspace')
   const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
   return {page,click,fits,errors}
 }
 const agent=await open(people.agent,360)
 await agent.page.getByText('Search conversations').waitFor()
 await agent.fits();await shot(agent.page,'inbox-phone')
 await agent.click('Open conversation with Mira Example')
 await agent.page.getByLabel('Reply',{exact:true}).fill('Yes, admissions are open.')
 await agent.click('Send reply')
 await agent.page.getByText(/Accepted by simulator/).waitFor()
 await agent.fits();await shot(agent.page,'thread-phone')
 await agent.click('Back to Inbox')
 await agent.click('Open conversation with Kabir Example')
 await agent.page.getByText(/This contact opted out/).waitFor()
 await agent.click('Back to Inbox')
 await agent.click('Open conversation with Riya Example')
 await agent.page.getByText(/24-hour reply window has closed/).waitFor()
 await agent.click('Leads')
 await agent.click('Open lead Mira Example')
 await agent.click('Qualified')
 await agent.page.getByText('Qualified',{exact:true}).nth(1).waitFor()
 await agent.fits();await shot(agent.page,'lead-phone')
 await agent.click('More')
 await agent.page.getByRole('button',{name:'Sign out',exact:true}).waitFor()
 assert.equal(await agent.page.getByRole('button',{name:'Team',exact:true}).count(),0)
 const owner=await open(people.owner,1280)
 await owner.click('Open conversation with Mira Example')
 await owner.page.getByText('Yes, admissions are open.').first().waitFor()
 await owner.fits();await shot(owner.page,'inbox-desktop')
 await owner.click('Leads');await owner.page.getByText('Qualified',{exact:true}).waitFor()
 await shot(owner.page,'leads-desktop')
 await owner.click('More');await owner.click('Usage')
 await owner.page.getByText(/1 used today/).waitFor()
 const analyst=await open(people.analyst,360)
 await analyst.click('Open lead Mira Example')
 await analyst.page.getByText(/can view stages but not change/).waitFor()
 assert.equal(await analyst.page.getByRole('button',{name:'Inbox',exact:true}).count(),0)
 assert.deepEqual([agent.errors,owner.errors,analyst.errors],[[],[],[]])
 console.log('PASS signed-in demo as agent, owner and analyst')
}finally{await browser?.close();await web.close();await demo.close()}
