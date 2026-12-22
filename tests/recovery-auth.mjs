import {TOTP} from 'otpauth'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createClient} from '@supabase/supabase-js'

// Account recovery against the real local Auth service and Mailpit. Called by tests/local-auth.mjs, with accounts of its own.
export async function recoveryAuth({url,key,mailbox,account}){
 const connect=()=>createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}})
 const ok=result=>{assert.ifError(result.error);return result.data}
 const seen=new Set()
 async function mailed(email){
   for(let i=0;i<30;i++){
     const {messages}=await (await fetch(mailbox+'/messages')).json()
     const mail=messages.find(m=>!seen.has(m.ID)&&m.Subject==='Your password reset code'&&m.To.some(t=>t.Address===email))
     if(!mail){await new Promise(r=>setTimeout(r,500));continue}
     seen.add(mail.ID)
     const {HTML}=await (await fetch(mailbox+'/message/'+encodeURIComponent(mail.ID))).json()
     assert.doesNotMatch(HTML,/href=/i)
     const code=HTML.match(/<strong>(\d{6})<\/strong>/)?.[1]
     assert.ok(code,'The reset e-mail does not show a six-digit code')
     return code
   }
   throw Error('Reset mail timed out')
 }
 // Auth accepts the current and the next code, so most steps need no waiting. No code is used twice.
 function authenticator(secret){
   const totp=new TOTP({secret}),used=new Set()
   return async()=>{
     for(;;){
       for(const ahead of [0,30000]){
         const code=totp.generate({timestamp:Date.now()+ahead})
         if(!used.has(code)){used.add(code);return code}
       }
       await new Promise(r=>setTimeout(r,1000))
     }
   }
 }
 async function enroll(client){
   const made=ok(await client.auth.mfa.enroll({factorType:'totp',issuer:'Local CRM'}))
   const next=authenticator(made.totp.secret)
   ok(await client.auth.mfa.challengeAndVerify({factorId:made.id,code:await next()}))
   return {id:made.id,next}
 }
 const {client:first,credentials}=await account()
 const login=async password=>{const client=connect();ok(await client.auth.signInWithPassword({email:credentials.email,password}));return client}
 const strong=async(password,factor)=>{const client=await login(password);ok(await client.auth.mfa.challengeAndVerify({factorId:factor.id,code:await factor.next()}));return client}
 const names=async client=>ok(await client.from('tenants').select('name')).map(t=>t.name)
 const refused=async(client,name,args)=>assert.equal((await client.rpc(name,args)).error?.code,'42501',name)
 const workspace=ok(await first.rpc('create_workspace',{workspace_name:'Recovery school'}))
 await refused(first,'create_recovery_codes')
 let factor=await enroll(first)
 assert.deepEqual(await names(first),['Recovery school'])

 // 1. Forgotten password with two-step verification on.
 const reset=connect(),stranger=randomUUID()+'@example.com'
 assert.deepEqual(ok(await reset.auth.resetPasswordForEmail(stranger)),{})
 assert.deepEqual(ok(await reset.auth.resetPasswordForEmail(credentials.email)),{})
 const code=await mailed(credentials.email)
 const guess=email=>reset.auth.verifyOtp({email,token:code==='000000'?'000001':'000000',type:'recovery'})
 const [unknown,wrong]=[(await guess(stranger)).error,(await guess(credentials.email)).error]
 assert.deepEqual([unknown?.code,unknown?.message],[wrong?.code,wrong?.message])
 assert.equal(wrong?.code,'otp_expired')
 ok(await reset.auth.verifyOtp({email:credentials.email,token:code,type:'recovery'}))
 const shut=async()=>{
   assert.deepEqual(await names(reset),[])
   await refused(reset,'create_workspace',{workspace_name:'No'})
   await refused(reset,'recovery_codes_left')
   await refused(reset,'use_recovery_code',{code:'AAAABBBBCCCCDDDD',request:randomUUID()})
 }
 await shut()
 const next=randomUUID()+'Az1!'
 assert.equal((await reset.auth.updateUser({password:next})).error?.code,'insufficient_aal')
 const [listed]=ok(await reset.auth.mfa.listFactors()).totp
 assert.equal(listed.id,factor.id)
 ok(await reset.auth.mfa.challengeAndVerify({factorId:listed.id,code:await factor.next()}))
 await shut();await refused(reset,'create_recovery_codes')
 assert.equal((await reset.auth.updateUser({password:credentials.password})).error?.code,'same_password')
 ok(await reset.auth.updateUser({password:next}))
 // The first session is gone at once, although its access token has not expired.
 assert.deepEqual(await names(first),[])
 assert.ok((await first.auth.refreshSession()).error)
 assert.ifError((await reset.auth.signOut()).error)
 assert.ok((await connect().auth.verifyOtp({email:credentials.email,token:code,type:'recovery'})).error)
 assert.ok((await connect().auth.signInWithPassword(credentials)).error)

 // 2. Lost authenticator, from a session that has only the password.
 const laptop=await strong(next,factor)
 assert.deepEqual(await names(laptop),['Recovery school'])
 const codes=ok(await laptop.rpc('create_recovery_codes'))
 assert.equal(new Set(codes).size,10)
 const phone=await login(next)
 await refused(phone,'create_recovery_codes')
 assert.ok((await phone.auth.mfa.unenroll({factorId:factor.id})).error)
 const use=async(client,code,request=randomUUID())=>ok(await client.rpc('use_recovery_code',{code,request}))
 assert.deepEqual(await use(phone,'AAAA-BBBB-CCCC-DDDD'),{result:'wrong',left:4})
 const request=randomUUID()
 assert.deepEqual(await use(phone,codes[0],request),{result:'ok'})
 assert.deepEqual(await use(phone,codes[0],request),{result:'ok'})
 assert.deepEqual(await names(laptop),[])
 assert.ok((await laptop.auth.refreshSession()).error)
 assert.equal(ok(await phone.rpc('owner_step_up')),true)
 assert.deepEqual(await names(phone),[])
 assert.deepEqual(ok(await phone.auth.mfa.listFactors()).all,[])
 factor=await enroll(phone)
 assert.deepEqual(await names(phone),['Recovery school'])
 assert.equal(ok(await phone.rpc('recovery_codes_left')),9)
 const history=ok(await phone.from('access_history').select('event').eq('tenant_id',workspace)).map(e=>e.event)
 assert.equal(history.filter(e=>e.startsWith('account recovery used')).length,1)

 // 3. The same from a two-step session, with one code sent twice at the same moment. Its own token must lose the level.
 const both=await Promise.all([1,2].map(()=>use(phone,codes[1]).catch(error=>error)))
 assert.equal(both.filter(r=>r.result==='ok').length,1)
 assert.equal(ok(await phone.rpc('owner_step_up')),true)
 assert.deepEqual(await names(phone),[])
 const renewed=ok(await phone.auth.refreshSession())
 assert.equal(JSON.parse(Buffer.from(renewed.session.access_token.split('.')[1],'base64url')).aal,'aal1')
 factor=await enroll(phone)
 assert.deepEqual(await names(phone),['Recovery school'])

 // 4. Ten wrong codes at once: one was wrong before, so exactly four more count.
 const burst=await Promise.all(Array.from({length:10},()=>use(phone,'AAAA-BBBB-CCCC-DDDD')))
 assert.deepEqual(burst.map(r=>r.left).filter(Number.isInteger).sort(),[0,1,2,3])
 assert.equal((await use(phone,codes[2])).result,'locked')
 assert.deepEqual(await names(phone),['Recovery school'])
 assert.ifError((await phone.auth.signOut()).error)
 console.log('Real Auth: password reset by e-mail code, recovery codes, immediate sign-out and try limit passed')
}
