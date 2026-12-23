import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright-core'
import {buildInside} from '../mobile/inside/build.mjs'

// The page that runs the practice demo inside the Android test app, opened from a file as the app does.
test('the demo runs inside one page, without a server or the internet',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'inside-'));t.after(()=>rm(dir,{recursive:true}));await buildInside(dir)
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,channel:process.env.CHROME_PATH?undefined:'chrome'});t.after(()=>browser.close())
 const page=await browser.newPage(),asked=[],told=[],waiting=new Map();let ready
 const started=new Promise((ok,no)=>{ready=v=>v.ready?ok():no(Error(v.failed))})
 page.on('request',r=>asked.push(r.url()));page.on('console',m=>told.push(m.text()));page.on('pageerror',e=>told.push(String(e)))
 await page.exposeFunction('hear',text=>{const v=JSON.parse(text);if(v.id)waiting.get(v.id)(v);else ready(v)})
 await page.addInitScript('window.ReactNativeWebView={postMessage:t=>window.hear(t)}')
 await page.goto(pathToFileURL(join(dir,'index.html')).href);await started
 let last=0;const ask=(url,body={},token='')=>new Promise(done=>{const id=++last;waiting.set(id,done);void page.evaluate(d=>document.dispatchEvent(new MessageEvent('message',{data:d})),JSON.stringify({id,method:'POST',url,token,body}))})
 assert.equal((await ask('/rest/v1/tenants')).status,401)
 const {access_token:token}=(await ask('/auth/v1/token?grant_type=password',{email:'owner@demo.test',password:'x'})).value
 // A saved session continues once. After a restart the demo does not know it, and says so in the way the app expects.
 const first=(await ask('/auth/v1/token?grant_type=password',{email:'agent@demo.test',password:'x'})).value,renew=()=>ask('/auth/v1/token?grant_type=refresh_token',{refresh_token:first.refresh_token})
 assert.equal((await renew()).value.user.email,'agent@demo.test')
 assert.equal((await renew()).value.error_code,'refresh_token_not_found')
 const [{id:workspace}]=(await ask('/rest/v1/tenants?select=id',{},token)).value,rpc=(name,body={})=>ask('/rest/v1/rpc/'+name,{workspace,...body},token)
 const list=async()=>(await rpc('chat_list',{show:'open',words:'',amount:50,chosen:null,person:null})).value
 const found=JSON.stringify(await list());assert.match(found,/Mira Example/)
 const thread=/"(?:id|thread_id)": ?"([0-9a-f-]{36})"/.exec(found)[1],request=crypto.randomUUID()
 assert.equal((await rpc('demo_reply',{thread,request,message:'From inside'})).value,'queued')
 // The practice worker sends it by itself.
 let state;for(let i=0;i<40&&state!=='sent';i++){await new Promise(r=>setTimeout(r,300));state=(await rpc('demo_thread',{thread})).value.items.find(x=>x.id===request)?.state}
 assert.equal(state,'sent')
 // Webhooks are signed in here too, which needs a part that a web page does not have by itself.
 await rpc('create_webhook',{address:'https://hooks.example.com/crm',wanted:['lead.created']});await rpc('capture_lead',{request:crypto.randomUUID(),lead_name:'Hook Example',lead_phone:null,lead_source:null,assignee:null})
 let hooks='';for(let i=0;i<40&&!/"status": ?20\d/.test(hooks);i++){await new Promise(r=>setTimeout(r,300));hooks=JSON.stringify((await rpc('list_webhooks')).value)}
 assert.match(hooks,/"status": ?20\d/)
 const other=(await ask('/auth/v1/token?grant_type=password',{email:'sunrise@demo.test',password:'x'})).value.access_token
 assert.equal((await ask('/rest/v1/rpc/home_overview',{workspace},other)).status,403)
 assert.ok(asked.every(u=>/^(file|blob):/.test(u)),asked.join());assert.deepEqual(told,[])
})
