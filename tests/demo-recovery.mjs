import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {launch,startWeb,withDemo} from './app.mjs'

const allow={'access-control-allow-origin':'*'}
const wide=async page=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
// Switching to another app and back.
const flip=async(page,state)=>page.evaluate(s=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>s==='hidden'});Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>s});document.dispatchEvent(new Event('visibilitychange'))},state)
// The demo has no real sign-in, so Supabase Auth is imitated here. tests/recovery-auth.mjs uses the real one in CI.
async function withAuth(work){
 const web=await startWeb('synthetic-only');let browser
 try{
   browser=await launch()
   const page=await browser.newPage({viewport:{width:360,height:800}}),errors=[],calls=[]
   page.setDefaultTimeout(6000);page.on('pageerror',e=>errors.push(e.message))
   const user={id:crypto.randomUUID(),email:'owner@example.com',email_confirmed_at:new Date().toISOString(),app_metadata:{},user_metadata:{},aud:'authenticated',factors:[]}
   const state={user,password:'old password',codes:{},rpc:{}}
   await page.routeWebSocket('ws://127.0.0.1:54321/**',()=>{})
   await page.route('http://127.0.0.1:54321/**',async route=>{
     const request=route.request(),{pathname}=new URL(request.url())
     if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:{...allow,'access-control-allow-headers':'*','access-control-allow-methods':'*'}})
     const body=request.postDataJSON?.()??null,token=(request.headers().authorization??'').replace('Bearer ','')
     calls.push({path:pathname,method:request.method(),token,body})
     const [status,json]=await work.answer({path:pathname,method:request.method(),token,body,state})
     await route.fulfill({status,json,headers:allow})
   })
   const button=name=>page.getByRole('button',{name,exact:true})
   await page.goto(web.url+'/')
   await work.run({page,button,click:name=>button(name).click(),field:name=>page.getByLabel(name,{exact:true}),calls,state,fits:()=>wide(page)})
   assert.deepEqual(errors,[])
 }finally{await browser?.close();await web.close()}
}
const session=(token,user)=>({access_token:token,refresh_token:token,expires_in:3600,token_type:'bearer',user})
const fail=(status,error_code)=>[status,{code:status,error_code,msg:'refused'}]
const known=({path,token,state})=>path.endsWith('/user')?[200,state.user]:path.endsWith('/logout')?[200,{}]:path.endsWith('/access_signals')?[200,[]]:
 path.endsWith('/tenants')?[200,[{id:state.user.id,name:'Academy',activation:'demo',memberships:[{role:'owner'}]}]]:path.endsWith('/team_roster')?[200,[]]:[200,null]

test('forgotten password: same answer for everyone, authenticator when asked, and a temporary session that opens nothing',()=>withAuth({
 answer(call){
   const {path,method,token,body,state}=call
   if(path.endsWith('/recover'))return body.email==='nobody@example.com'?[200,{}]:state.asked++?fail(429,'over_email_send_rate_limit'):[200,{}]
   if(path.endsWith('/verify')&&path.includes('/factors/')){if(body.code!=='222222')return fail(422,'mfa_verification_failed');state.level=2;return [200,session('temporary',state.user)]}
   if(path.endsWith('/challenge'))return [200,{id:'c1',type:'totp',expires_at:9e9}]
   if(path.endsWith('/verify'))return body.token==='111111'&&body.type==='recovery'?[200,session('temporary',state.user)]:fail(403,'otp_expired')
   if(path.endsWith('/user')&&method==='PUT'){
     if(state.level!==2){state.user.factors=[{id:'f1',factor_type:'totp',status:'verified'}];return fail(401,'insufficient_aal')}
     if(body.password===state.password)return fail(422,'same_password')
     state.password=body.password;return [200,state.user]
   }
   if(path.endsWith('/token'))return body.password===state.password?[200,session('fresh',state.user)]:fail(400,'invalid_credentials')
   if(path.endsWith('/owner_step_up'))return [200,false]
   return known(call)
 },
 async run({page,click,button,field,calls,state,fits}){
   state.asked=0
   const said=async email=>{
     await field('Email').fill(email);await click('Send code');await field('Code from the e-mail').waitFor()
     return page.locator('body').innerText()
   }
   await click('Can’t sign in?')
   const nobody=await said('nobody@example.com')
   await click('Back to sign in');await click('Can’t sign in?')
   assert.equal(await said('owner@example.com'),nobody)
   // Asking again too soon is refused only for real accounts, so it must look the same.
   await click('Send a new code');await button('Send a new code').isEnabled()
   assert.equal(await page.locator('body').innerText(),nobody)
   await field('Code from the e-mail').fill('999999');await field('New password').fill('short')
   assert.equal(await button('Change password').isEnabled(),false)
   await field('New password').fill('old password');await click('Change password')
   await page.getByText(/That code is wrong or too old/).waitFor()
   await field('Code from the e-mail').fill('111111');await click('Change password')
   await field('Authenticator code').fill('000000');await fits()
   await click('Change password');await page.getByText(/That authenticator code did not work/).waitFor()
   await field('Authenticator code').fill('222222');await click('Change password')
   await page.getByText(/already your password/).waitFor()
   await field('New password').fill('a brand new one');await click('Change password')
   await page.getByText(/Password changed/).waitFor()
   assert.ok(calls.some(c=>c.path.endsWith('/logout')&&c.token==='temporary'))
   assert.deepEqual(calls.filter(c=>c.token==='temporary'&&!c.path.startsWith('/auth/')),[])
   assert.deepEqual(await page.evaluate(()=>[localStorage.length,sessionStorage.length]),[0,0])
   assert.equal(await field('Email').inputValue(),'owner@example.com')
   await field('Password').fill('a brand new one');await click('Sign in');await button('Open workspace').waitFor()
 }
}))
test('leaving half-way ends the temporary session',()=>withAuth({
 answer:call=>call.path.endsWith('/verify')?[200,session('temporary',call.state.user)]:call.path.endsWith('/user')&&call.method==='PUT'?fail(422,'weak_password'):known(call),
 async run({page,click,field,calls}){
   await click('Can’t sign in?');await field('Email').fill('owner@example.com');await click('Send code')
   await field('Code from the e-mail').fill('111111');await field('New password').fill('12345678');await click('Change password')
   await page.getByText(/too easy to guess/).waitFor()
   const ended=page.waitForRequest(r=>r.url().includes('/logout'))
   await click('Back to sign in');await ended
   await page.getByLabel('Password').waitFor()
   assert.deepEqual(calls.filter(c=>c.token==='temporary'&&!c.path.startsWith('/auth/')),[])
 }
}))
test('lost authenticator: code, new authenticator, new codes offered once',()=>withAuth({
 answer(call){
   const {path,method,body,state}=call
   if(path.endsWith('/token'))return [200,session('plain',state.user)]
   if(path.endsWith('/owner_step_up'))return [200,!state.verified]
   if(path.endsWith('/use_recovery_code')){
     if(!body.code.toUpperCase().startsWith('GOOD'))return [200,{result:'wrong',left:4}]
     if(!state.lost){state.lost=true;state.first=body.request;return [503,{message:'lost'}]}
     assert.equal(body.request,state.first);state.user.factors=[];return [200,{result:'ok'}]
   }
   if(path.endsWith('/factors')&&method==='POST')return [200,{id:'f2',type:'totp',totp:{secret:'NEWSECRET',qr_code:'',uri:''}}]
   if(path.endsWith('/challenge'))return [200,{id:'c1',type:'totp',expires_at:9e9}]
   if(path.endsWith('/verify')){state.verified=true;return [200,session('strong',state.user)]}
   if(path.endsWith('/recovery_codes_left'))return [200,9]
   if(path.endsWith('/create_recovery_codes'))return [200,Array.from({length:10},(_,i)=>'NEWC-ODE'+i+'-AAAA-BBBB')]
   return known(call)
 },
 async run({page,click,button,field,state,fits}){
   state.user.factors=[{id:'f1',factor_type:'totp',status:'verified'}]
   await field('Email').fill('owner@example.com');await field('Password').fill('x');await click('Sign in')
   await click('Continue verification');await click('Lost your authenticator?')
   await page.getByText(/by hand, and that is not built yet/).waitFor();await fits()
   await field('Recovery code').fill('GOOD-2222')
   assert.equal(await button('Use recovery code').isEnabled(),false)
   await field('Recovery code').fill('AAAA-BBBB-CCCC-DDDD');await click('Use recovery code')
   await page.getByText(/Tries left this hour: 4/).waitFor()
   await field('Recovery code').fill('GOOD-BBBB-CCCC-DDDD');await click('Use recovery code')
   await page.getByText(/Could not confirm/).waitFor()
   await flip(page,'hidden');await page.getByText('Workspace hidden.').waitFor();await flip(page,'visible')
   await field('Recovery code').fill('');await field('Recovery code').fill('good bbbb cccc dddd');await click('Use recovery code')
   await page.getByText('NEWSECRET').waitFor()
   assert.equal(await button('Open workspace').count(),0)
   assert.equal(await button('Lost your authenticator?').count(),0)
   await field('Authenticator code').fill('123456');await click('Verify')
   await click('Make new recovery codes');await page.getByText(/old recovery codes will stop working/).waitFor();await click('Replace codes')
   await page.getByText(/NEWC-ODE0-AAAA-BBBB/).waitFor();await fits()
   await click('I have saved them')
   assert.equal(await page.getByText(/NEWC-ODE0/).count(),0)
   await button('Open workspace').waitFor();assert.equal(await page.getByText('Recovery codes').count(),0)
 }
}))
test('account area with the real SQL, and a clear answer in the demo',()=>withDemo(async({enter,people,shot})=>{
 for(const width of [360,1280]){
   const {page,click,fits,errors}=await enter(people.owner,width)
   await page.context().grantPermissions(['clipboard-read','clipboard-write'])
   await click('More')
   if(width===360){await page.getByText('You have no recovery codes.').waitFor();await click('Create recovery codes')}
   else{await page.getByText('10 of 10 codes left').waitFor();await click('Make new recovery codes');await click('Replace codes')}
   const codes=(await page.getByText(/^([A-Z2-9]{4}-){3}/).innerText()).split('\n')
   assert.equal(new Set(codes).size,10)
   await flip(page,'hidden');await page.getByText('Workspace hidden.').waitFor();await flip(page,'visible');await page.getByText(codes[0]).waitFor();await fits();await shot(page,'recovery-codes-'+width)
   await click('Copy recovery codes');await page.getByText('Copied.').waitFor()
   assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),codes.join('\n'))
   const saving=page.waitForEvent('download');await click('Save recovery codes as a file')
   assert.equal(await readFile(await (await saving).path(),'utf8'),codes.join('\n')+'\n')
   await click('I have saved them');await page.getByText('10 of 10 codes left').waitFor()
   assert.equal(await page.getByText(codes[0]).count(),0)
   await click('History');await page.getByText('recovery codes created').first().waitFor()
   await click(width===360?'Back to More':'More');await click('Sign out')
   await click('Can’t sign in?');await page.getByLabel('Email',{exact:true}).fill(people.owner);await click('Send code')
   await page.getByText(/not available in the demo/).waitFor();await shot(page,'recovery-reset-'+width)
   assert.deepEqual(errors,[]);await page.close()
 }
 const agent=await enter(people.agent,360);await agent.click('More');await agent.page.getByText('Account',{exact:true}).waitFor()
 assert.equal(await agent.page.getByText('Recovery codes').count(),0)
}))
