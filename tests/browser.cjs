const assert=require('node:assert/strict')
;(async()=>{
 const {launch,startWeb}=await import('./app.mjs')
 const server=await startWeb('synthetic-only')
 let browser
 try{
 browser=await launch()
 const p=await browser.newPage({viewport:{width:360,height:800}})
 p.setDefaultTimeout(5500)
 const errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(m.type()==='error'&&!/503|403/.test(m.text()))errors.push(m.text())})
 const id=crypto.randomUUID(), code=crypto.randomUUID()
 const other=crypto.randomUUID(), sent=[], replies=[]
 let lose=true,refuse=false
 const user={id:crypto.randomUUID(),email:'owner@example.com',email_confirmed_at:new Date().toISOString(),app_metadata:{},user_metadata:{},aud:'authenticated'}
 await p.routeWebSocket('ws://127.0.0.1:54321/**',()=>{})
 await p.route('http://127.0.0.1:54321/**',async route=>{
 const path=new URL(route.request().url()).pathname
 if(path.endsWith('/demo_reply')&&route.request().method()==='POST'){
   const body=route.request().postDataJSON()
   if(refuse){await route.fulfill({status:403,json:{code:'42501',message:'denied'},headers:{'access-control-allow-origin':'*'}});return}
   sent.push(body)
   if(!replies.some(m=>m.id===body.request))replies.push({id:body.request,direction:'out',body:body.message,at:'2026-12-22T06:01:00+00:00',state:'queued'})
   // Accept the first request but lose its response.
   if(lose){lose=false;await route.fulfill({status:503,json:{message:'lost'},headers:{'access-control-allow-origin':'*'}});return}
   await route.fulfill({json:'queued',headers:{'access-control-allow-origin':'*'}});return
 }
 if(path.endsWith('/demo_thread')&&route.request().method()==='POST'){
   const blocked=route.request().postDataJSON().thread===id
   await route.fulfill({json:{reply:blocked?'opted_out':'open',items:[{id,direction:'in',body:blocked?'Test conversation':'Fees please',at:'2026-12-22T06:00:00+00:00',state:null},...(blocked?[]:replies)]},headers:{'access-control-allow-origin':'*'}});return
 }
 const chats=[{thread_id:id,lead_name:'Enquiry',preview:'Test conversation',last_inbound:'2026-12-22T05:00:00+00:00',opted_out:true},{thread_id:other,lead_name:'Riya',preview:'Fees please',last_inbound:'2026-12-22T06:00:00+00:00',opted_out:false}],ask=path.endsWith('/chat_list')?route.request().postDataJSON():null
 const body=ask?{any:true,unread:0,more:false,chats:chats.filter(c=>c.lead_name.toLowerCase().includes(ask.words)),chosen:chats.find(c=>c.thread_id===ask.chosen)??null,found:null}:
 path.endsWith('/usage_overview')?{zone:'Asia/Kolkata',resets:'5:30 am',campaigns:35,meters:[{resource:'outbound',used:3,held:2,left:45,limit:50,shared:false,highest:false,request:null}],counts:[]}:
 path.endsWith('/workspace_setup')?{category:null,subtype:null,version:0,sections:['products','orders','ads','assistant'].map(key=>({key,shown:true,name:null}))}:path.endsWith('/owner_step_up')?false:path.endsWith('/token')?{access_token:'synthetic',refresh_token:'synthetic',expires_in:3600,token_type:'bearer',user}:path.endsWith('/user')?user:path.endsWith('/tenants')?[{id,name:'Academy',activation:'demo',memberships:[{role:'owner'}]}]:path.endsWith('/invite_agent')?code:path.endsWith('/member_rights')?{}:path.endsWith('/member_scopes')?[{member_id:id,address:'test@example.com',member_role:'agent',team_name:'north'}]:path.endsWith('/find_leads')?[{id,name:'Enquiry',stage:'New',version:0,phone:null,assigned:null,tags:[],next_due:null}]:path.endsWith('/lead_detail')?{id,name:'Enquiry',stage:'New',version:0,phone:null,source:null,assigned:null,tags:[],details:{},tasks:[],activity:[]}:path.endsWith('/lead_consent')?'unknown':path.endsWith('/crm_config')?{version:0,stages:[{id,name:'New',outcome:'open'}],fields:[]}:[]
 await route.fulfill({json:body,headers:{'access-control-allow-origin':'*'}})
 })
 await p.clock.install()
 await p.goto(server.url+'/',{timeout:60000}) // The first start also prepares the site, which is slow on a busy machine.
 const click=name=>p.getByRole('button',{name,exact:true}).click()
 await p.getByLabel('Email',{exact:true}).fill(user.email)
 await p.getByLabel('Password').fill('synthetic')
 await click('Sign in')
 await click('Open workspace')
 await click('Leads')
 await click('Open lead Enquiry')
 await click('Change assignment')
 await click('Assign to test@example.com')
 assert.equal(await p.getByRole('button',{name:'Save assignment'}).isEnabled(),true)
 await click('Cancel')
 await click('Back to Leads')
 await click('Chats')
 await p.getByText('Test conversation').waitFor()
 await p.getByLabel('Search conversations').fill('riya')
 await p.getByText('Test conversation').waitFor({state:'hidden'});await p.getByText('Fees please').waitFor()
 await p.getByLabel('Search conversations').fill('')
 await p.getByText('Opted out',{exact:true}).first().waitFor()
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=360))
 await click('Open conversation with Enquiry')
 await p.getByText(/This contact opted out/).waitFor()
 assert.equal(await p.getByLabel('Reply',{exact:true}).count(),0)
 await click('Back to Chats')
 await click('Open conversation with Riya')
 await p.getByLabel('Reply',{exact:true}).fill('Fees are attached')
 await click('Send reply')
 await p.getByText(/No confirmation received/).waitFor()
 assert.equal(await p.getByLabel('Reply',{exact:true}).isEditable(),false)
 await click('Check again')
 await p.getByLabel('Queued',{exact:true}).waitFor()
 assert.equal(sent.length,2);assert.equal(sent[0].request,sent[1].request);assert.equal(replies.length,1)
 assert.equal(await p.getByLabel('Reply',{exact:true}).inputValue(),'')
 replies[0].state='unknown'
 await click('Refresh messages')
 await p.getByText(/Not confirmed · do not resend/).waitFor()
 replies[0].state='sent'
 await click('Refresh messages')
 await p.getByLabel(/^Accepted by simulator/).waitFor()
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=360))
 if(process.env.SHOT)await p.screenshot({path:process.env.SHOT,fullPage:true})
 refuse=true
 await p.getByLabel('Reply',{exact:true}).fill('Second')
 await click('Send reply')
 await p.getByText(/Reply refused/).waitFor()
 assert.equal(await p.getByLabel('Reply',{exact:true}).inputValue(),'Second')
 assert.equal(replies.length,1)
 await click('Back to Chats')
 await click('More')
 await click('Usage')
 await p.getByText(/3 used today.*2 on hold/).waitFor()
 assert.equal(await p.getByText('Test conversation').count(),0)
 await click('Back to More')
 await click('Team')
 await click('Access for test@example.com')
 await p.getByLabel('Team name').fill('east')
 await click('manager')
 await click('Back to More')
 await click('History')
 await p.getByText('No events recorded yet.').waitFor()
 await click('Back to More')
 await click('Team')
 await p.getByLabel('Agent email').fill('agent@example.com')
 await click('Create agent invitation')
 await p.getByText(code).waitFor()
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=360))
 await p.clock.fastForward(16*60*1000)
 await p.getByText(/Workspace hidden after/).waitFor()
 assert.equal(await p.getByText(code).count(),0)
 assert.equal(await p.getByText(/Academy/).count(),0)
 await click('Reload workspace list')
 await click('Open workspace')
 await click('Back to More')
 await click('Leads')
 await p.getByText(/Enquiry/).first().waitFor()
 await p.context().setOffline(true)
 await p.getByText(/Offline. Workspace data/).waitFor()
 assert.equal(await p.getByText(/Enquiry/).count(),0)
 await p.context().setOffline(false)
 await p.getByText(/Enquiry/).first().waitFor()
 await click('More')
 await click('Switch workspace')
 assert.equal(await p.getByText(code).count(),0)
 await click('Sign out')
 await p.getByLabel('Password').waitFor()
 assert.deepEqual(errors,[]);console.log('PASS 360px mock sign in, workspace, invitation, switch, sign out')
 }finally{await browser?.close();await server.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})