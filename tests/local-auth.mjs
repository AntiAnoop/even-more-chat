import {recoveryAuth} from './recovery-auth.mjs'
import {sessionBrowser} from './session-browser.mjs'
import {TOTP} from 'otpauth'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createClient} from '@supabase/supabase-js'

const key=process.env.LOCAL_ANON_KEY
assert.ok(key,'Missing local anon key')
const url='http://127.0.0.1:54321'
const mailbox='http://127.0.0.1:54324/api/v1'
async function confirm(email){
 for(let i=0;i<30;i++){
   const {messages}=await (await fetch(mailbox+'/messages')).json()
   const mail=messages.find(m=>m.To.some(t=>t.Address===email))
   if(!mail){await new Promise(r=>setTimeout(r,500));continue}
   const {HTML}=await (await fetch(mailbox+'/message/'+encodeURIComponent(mail.ID))).json()
   const link=HTML.match(/href=["']([^"']*\/verify\?[^"']+)["']/i)?.[1]
   assert.ok(link,'Missing local confirmation link')
   const parsed=new URL(link.replaceAll('&amp;','&'))
   assert.ok(['localhost','127.0.0.1'].includes(parsed.hostname))
   assert.equal(parsed.pathname,'/auth/v1/verify')
   const response=await fetch(url+parsed.pathname+parsed.search,{redirect:'manual'})
   assert.ok([302,303,307].includes(response.status))
   return
 }
 throw Error('Local confirmation mail timed out')
}
async function account(){
 const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}})
 const credentials={email:randomUUID()+'@example.com',password:randomUUID()+'Az1!'}
 const {data,error}=await client.auth.signUp(credentials)
 assert.ifError(error)
 assert.ok(!data.session)
 assert.ok((await client.auth.signInWithPassword(credentials)).error)
 await confirm(credentials.email)
 const login=await client.auth.signInWithPassword(credentials)
 assert.ifError(login.error)
 assert.ok(login.data.user.email_confirmed_at)
 const refreshed=await client.auth.refreshSession()
 assert.ifError(refreshed.error)
 assert.equal(refreshed.data.user.id,login.data.user.id)
 return {client,credentials}
}
const {client:owner,credentials:ownerLogin}=await account()
const {client:outsider,credentials:memberLogin}=await account()
const {data:id,error}=await owner.rpc('create_workspace',{workspace_name:'Synthetic school'})
assert.ifError(error)
assert.ok(id)
const read=async client=>{
 const result=await client.from('tenants').select('activation,memberships(role)').eq('id',id)
 assert.ifError(result.error)
 return result.data
}
assert.deepEqual(await read(owner),[])
assert.equal((await owner.rpc('owner_step_up')).data,true)
assert.equal((await owner.rpc('request_activation',{workspace:id})).error?.code,'42501')
assert.equal((await owner.rpc('demo_usage',{workspace:id})).error?.code,'42501')
const enrollment=await owner.auth.mfa.enroll({factorType:'totp',issuer:'Local CRM'})
assert.ifError(enrollment.error)
const generator=new TOTP({secret:enrollment.data.totp.secret})
const checked=await owner.auth.mfa.challengeAndVerify({factorId:enrollment.data.id,code:generator.generate()})
assert.ifError(checked.error)
assert.equal((await owner.rpc('owner_step_up')).data,false)
assert.deepEqual(await read(owner),[{activation:'demo',memberships:[{role:'owner'}]}])
assert.deepEqual(await read(outsider),[])
assert.equal((await outsider.rpc('request_activation',{workspace:id})).error?.code,'42501')
assert.ifError((await owner.rpc('request_activation',{workspace:id})).error)
const agent=(await outsider.auth.getUser()).data.user
const invite=await owner.rpc('invite_agent',{workspace:id,recipient:agent.email})
assert.ifError(invite.error)
const join=()=>outsider.rpc('join_workspace',{code:invite.data})
const results=await Promise.all([join(),join()])
assert.equal(results.filter(r=>!r.error).length,1)
assert.equal(results.find(r=>r.error)?.error.code,'42501')
assert.deepEqual(await read(outsider),[{activation:'requested',memberships:[{role:'agent'}]}])
assert.equal((await outsider.rpc('team_roster',{workspace:id})).error?.code,'42501')
assert.deepEqual((await owner.rpc('demo_usage',{workspace:id})).data,[])
assert.deepEqual((await owner.rpc('demo_inbox',{workspace:id})).data,[])
assert.deepEqual((await outsider.rpc('demo_inbox',{workspace:id})).data,[])
assert.equal((await outsider.rpc('demo_usage',{workspace:id})).error?.code,'42501')
const grant=async role=>{
 const r=await owner.rpc('set_access',{workspace:id,target:agent.id,new_role:role,team_name:'North'})
 assert.ifError(r.error)
}
await grant('agent')
const created=await owner.rpc('create_lead',{workspace:id,lead_name:'Synthetic enquiry',assignee:agent.id})
assert.ifError(created.error)
const populated=process.env.GITHUB_ACTIONS==='true'
const previews=async()=>{
 const r=await outsider.rpc('demo_inbox',{workspace:id})
 assert.ifError(r.error)
 return r.data.map(t=>t.preview)
}
if(populated){
 const {seedInbox}=await import('./inbox-fixture.mjs')
 seedInbox(id,created.data)
 assert.deepEqual(await previews(),['Synthetic appointment request'])
 assert.deepEqual((await owner.rpc('demo_usage',{workspace:id})).data,[{resource:'outbound',committed:0,held:1}])
 // The assigned agent replies through PostgREST. The simulator settles it once.
 const {connectLocal}=await import('../server/dispatch.ts')
 const {dispatchReplies}=await import('../server/fake-provider.ts')
 const thread=(await outsider.rpc('demo_inbox',{workspace:id})).data[0].thread_id
 const request=crypto.randomUUID()
 const reply=()=>outsider.rpc('demo_reply',{workspace:id,thread,request,message:'Synthetic answer'})
 const sent=await Promise.all([reply(),reply()])
 assert.deepEqual(sent.map(r=>[r.error,r.data]),[[null,'queued'],[null,'queued']])
 const local=await connectLocal()
 try{assert.deepEqual((await dispatchReplies(local.db)).outcomes,{sent:1})}finally{await local.close()}
 const view=await outsider.rpc('demo_thread',{workspace:id,thread})
 assert.ifError(view.error)
 assert.deepEqual(view.data.items.map(i=>[i.body,i.state]),[['Synthetic appointment request',null],['Synthetic answer','sent']])
 assert.deepEqual((await owner.rpc('demo_usage',{workspace:id})).data,[{resource:'outbound',committed:1,held:1}])
}
const list=async()=>{const r=await outsider.from('leads').select('stage,version').eq('tenant_id',id);assert.ifError(r.error);return r.data}
assert.deepEqual(await list(),[{stage:'New',version:0}])
const transfer=(client,expected,assignee)=>client.rpc('assign_lead',{workspace:id,lead_id:created.data,expected,assignee})
assert.equal((await transfer(outsider,0,null)).error?.code,'42501')
assert.ifError((await transfer(owner,0,null)).error)
assert.deepEqual(await list(),[])
assert.deepEqual(await previews(),[])
assert.equal((await transfer(owner,0,agent.id)).error?.code,'P0001')
assert.ifError((await transfer(owner,1,agent.id)).error)
assert.deepEqual(await list(),[{stage:'New',version:2}])
const move=()=>outsider.rpc('move_lead',{workspace:id,lead_id:created.data,expected:2,next_stage:'Qualified'})
await grant('analyst')
assert.deepEqual(await previews(),[])
assert.equal((await move()).error?.code,'42501')
await grant('manager')
assert.ifError((await move()).error)
assert.deepEqual(await list(),[{stage:'Qualified',version:3}])
const events=await owner.from('access_history').select('event').eq('tenant_id',id)
assert.ifError(events.error)
assert.ok(events.data.some(e=>e.event==='scope changed'))
assert.deepEqual((await outsider.from('access_history').select('event')).data,[])
const signal=async()=>{
 const result=await outsider.from('access_signals').select('*')
 assert.ifError(result.error)
 assert.equal(result.data.length,1)
 assert.equal(result.data[0].user_id,agent.id)
 return result.data[0].revision
}
const before=await signal()
let received
const channel=outsider.channel('access-'+agent.id,{config:{postgres_changes_options:{wait:true}}})
 .on('postgres_changes',{event:'UPDATE',schema:'public',table:'access_signals',filter:'user_id=eq.'+agent.id},payload=>{received=payload.new})
await new Promise((resolve,reject)=>{
 const timer=setTimeout(()=>reject(Error('Realtime join timeout')),20000)
 channel.subscribe(status=>{
   if(status==='SUBSCRIBED'){clearTimeout(timer);resolve()}
   if(status==='CHANNEL_ERROR'){clearTimeout(timer);reject(Error('Realtime join failed'))}
 })
})
await sessionBrowser({key,populated,member:memberLogin,owner:ownerLogin,generator,revoke:async()=>{
assert.ifError((await owner.rpc('remove_agent',{workspace:id,target:agent.id,pending:false})).error)
assert.deepEqual(await read(outsider),[])
assert.deepEqual(await list(),[])
assert.deepEqual(await previews(),[])
const after=await signal()
assert.notEqual(after,before)
for(let i=0;i<100&&received?.revision!==after;i++)await new Promise(resolve=>setTimeout(resolve,150))
assert.deepEqual(received,{user_id:agent.id,revision:after})
await outsider.removeChannel(channel)
await owner.auth.signOut({scope:'local'})
}})
await outsider.auth.signOut()
await recoveryAuth({url,key,mailbox,account})
console.log('Local signup, confirmation, renewal, concurrent acceptance and revocation passed')