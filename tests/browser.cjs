const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
;(async()=>{
 process.env.VITE_SUPABASE_PUBLISHABLE_KEY='synthetic-only'
 const {createServer}=await import('vite')
 const server=await createServer({root:'web',server:{host:'127.0.0.1'}})
 await server.listen()
 let browser
 try{
 browser=await chromium.launch({channel:'chrome',headless:true})
 const p=await browser.newPage({viewport:{width:360,height:800}})
 p.setDefaultTimeout(5500)
 const errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
 const id=crypto.randomUUID(), code=crypto.randomUUID()
 const user={id:crypto.randomUUID(),email:'owner@example.com',email_confirmed_at:new Date().toISOString(),app_metadata:{},user_metadata:{},aud:'authenticated'}
 await p.routeWebSocket('ws://127.0.0.1:54321/**',()=>{})
 await p.route('http://127.0.0.1:54321/**',async route=>{
 const path=new URL(route.request().url()).pathname
 const body=path.endsWith('/owner_step_up')?false:path.endsWith('/token')?{access_token:'synthetic',refresh_token:'synthetic',expires_in:3600,token_type:'bearer',user}:path.endsWith('/user')?user:path.endsWith('/tenants')?[{id,name:'Academy',activation:'demo',memberships:[{role:'owner'}]}]:path.endsWith('/invite_agent')?code:path.endsWith('/member_scopes')?[{member_id:id,address:'test@example.com',member_role:'agent',team_name:'north'}]:path.endsWith('/leads')?[{id,name:'Enquiry',stage:'New',version:0}]:[]
 await route.fulfill({json:body,headers:{'access-control-allow-origin':'*'}})
 })
 await p.goto('http://127.0.0.1:5173/')
 const click=name=>p.getByRole('button',{name,exact:true}).click()
 await p.getByLabel('Email',{exact:true}).fill(user.email)
 await p.getByLabel('Password').fill('synthetic')
 await click('Sign in')
 await click('Open workspace')
 await p.getByText('Enquiry',{exact:false}).first().waitFor()
 await click('Change assignment')
 await click('Assign to test@example.com')
 assert.equal(await p.getByRole('button',{name:'Save assignment'}).isEnabled(),true)
 await click('Cancel')
 await click('Team')
 await p.getByLabel('Team name').fill('east')
 await click('manager')
 await click('History')
 await p.getByText('No events recorded yet.').waitFor()
 await click('Leads')
 await p.getByLabel('Agent email').fill('agent@example.com')
 await click('Create agent invitation')
 await p.getByText(code).waitFor()
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=360))
 await click('Switch workspace')
 assert.equal(await p.getByText(code).count(),0)
 await click('Sign out')
 await p.getByLabel('Password').waitFor()
 assert.deepEqual(errors,[]);console.log('PASS 360px mock sign in, workspace, invitation, switch, sign out')
 }finally{await browser?.close();await server.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})