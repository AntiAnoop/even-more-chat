import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,webcrypto} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {deliverWebhooks,publicAddress,safeTarget,sign,type Outgoing} from '../server/webhooks.ts'

type Hook={id:string,enabled:boolean,recent:{id:string,event:string,state:string,attempts:number,status:number|null}[]}
test('webhook addresses cannot reach private networks',async()=>{
 for(const ip of ['127.0.0.1','10.1.2.3','172.20.0.1','192.168.1.1','169.254.169.254','100.64.0.1','0.0.0.0','224.0.0.1','255.255.255.255','::1','::','fe80::1','fd00::1','::ffff:127.0.0.1','::ffff:8.8.8.8','64:ff9b::7f00:1','2002:7f00:1::','2001:db8::1','nope'])assert.equal(publicAddress(ip),false,ip)
 for(const ip of ['8.8.8.8','1.1.1.1','2606:4700:4700::1111'])assert.equal(publicAddress(ip),true,ip)
 const as=(...ips:string[])=>async()=>ips.map(address=>({address,family:address.includes(':')?6:4}))
 assert.equal((await safeTarget('https://hooks.example.com/a',as('8.8.8.8'))).address,'8.8.8.8')
 await assert.rejects(safeTarget('https://hooks.example.com',as('8.8.8.8','10.0.0.1')),{message:'Address not allowed'})
 await assert.rejects(safeTarget('https://hooks.example.com',as()),{message:'Address not allowed'})
 for(const url of ['http://hooks.example.com','https://hooks.example.com:8443','https://a:b@hooks.example.com','https://127.0.0.1','https://2130706433','https://[::1]/'])await assert.rejects(safeTarget(url,as('8.8.8.8')),{message:'Address not allowed'},url)
})
test('a receiver can verify the signature, and any change breaks it',async()=>{
 // Verified with Web Crypto, separately from the code that signs.
 const bytes=webcrypto.getRandomValues(new Uint8Array(32)),secret='whsec_'+Buffer.from(bytes).toString('base64')
 const key=await webcrypto.subtle.importKey('raw',bytes,{name:'HMAC',hash:'SHA-256'},false,['verify'])
 const [version,mac]=sign(secret,'msg_1',1700000000,'{"a":1}').split(',')
 const valid=(text:string)=>webcrypto.subtle.verify('HMAC',key,Buffer.from(mac,'base64'),Buffer.from(text))
 assert.equal(version,'v1');assert.equal(await valid('msg_1.1700000000.{"a":1}'),true)
 for(const text of ['msg_2.1700000000.{"a":1}','msg_1.1700000001.{"a":1}','msg_1.1700000000.{"a":2}'])assert.equal(await valid(text),false,text)
})
test('webhooks are owner-only, signed, retried and stoppable',async()=>{
 const {db,call,workspace:w}=await demoDatabase(),{owner,manager,agent}=people
 const make=(url:string,events=['lead.created','lead.stage_changed'],who=owner)=>call<string>(who,'create_webhook($1,$2,$3)',[w,url,events])
 const list=()=>call<Hook[]>(owner,'list_webhooks($1)',[w])
 const lead=async()=>{const id=randomUUID();await call(owner,'capture_lead($1,$2,$3,null,null,null)',[w,id,'Secret Name']);return id}
 const due=()=>db.query("update crm_fake.webhook_deliveries set next_at=now()-interval '1 second' where state in ('pending','sending')")
 try{
 for(const who of [manager,agent])await assert.rejects(make('https://hooks.example.com',undefined,who),{code:'42501'})
 for(const url of ['http://hooks.example.com','https://localhost','https://127.0.0.1/x','https://a@hooks.example.com','https://hooks.example.com:444','https://db.internal','https://hooks.example.com/#x'])await assert.rejects(make(url),{code:'22023'},url)
 await assert.rejects(make('https://hooks.example.com',['other']),{code:'23514'})
 const secret=await make('https://hooks.example.com/crm?x=1');assert.match(secret,/^whsec_[A-Za-z0-9+/]{43}=$/)
 assert.ok(!JSON.stringify(await list()).includes('whsec_'))
 const seen:Outgoing[]=[],answer=(status:number|null)=>async(m:Outgoing)=>{seen.push(m);if(status===null)throw Error('offline');return status}
 const id=await lead();assert.deepEqual(await deliverWebhooks(db,answer(200)),{delivered:1,failed:0})
 const m=seen[0],h=m.headers,body=JSON.parse(m.body)
 assert.equal(h['webhook-signature'],sign(secret,h['webhook-id'],Number(h['webhook-timestamp']),m.body))
 assert.equal(body.type,'lead.created');assert.equal(body.data.lead_id,id);assert.ok(!m.body.includes('Secret Name'))
 // The new stage is reported, not the previous one.
 await call(owner,'move_lead($1,$2,0,$3)',[w,id,'Qualified']);await deliverWebhooks(db,answer(200))
 assert.deepEqual([JSON.parse(seen[1].body).type,JSON.parse(seen[1].body).data.stage],['lead.stage_changed','Qualified'])
 // Both secrets sign during a change.
 const [hook]=await list(),next=await call<string>(owner,'rotate_webhook($1,$2)',[w,hook.id])
 await lead();await deliverWebhooks(db,answer(null))
 const r=seen[2],sigs=r.headers['webhook-signature'].split(' ')
 assert.deepEqual(sigs,[next,secret].map(s=>sign(s,r.headers['webhook-id'],Number(r.headers['webhook-timestamp']),r.body)))
 // A failure waits, keeps its ID, then stops after six attempts. The owner can retry it.
 assert.deepEqual(await deliverWebhooks(db,answer(500)),{delivered:0,failed:0})
 for(let i=0;i<5;i++){await due();assert.equal((await deliverWebhooks(db,answer(500))).failed,1)}
 assert.equal(new Set(seen.slice(2).map(x=>x.headers['webhook-id'])).size,1)
 let last=(await list())[0].recent[0];assert.deepEqual([last.state,last.attempts,last.status],['failed',6,500])
 await call(owner,'retry_webhook($1,$2)',[w,last.id]);await deliverWebhooks(db,answer(204));last=(await list())[0].recent[0];assert.equal(last.state,'delivered')
 // A late worker cannot overwrite the result of the one that took over.
 await lead();const first=(await db.query<{workspace:string,id:string,token:string}>('select * from crm_fake.claim_webhook()')).rows[0]
 await due();const second=(await db.query<{token:string}>('select * from crm_fake.claim_webhook()')).rows[0];assert.notEqual(first.token,second.token)
 const finish=async(token:string)=>(await db.query<{v:boolean}>('select crm_fake.finish_webhook($1,$2,$3,200) v',[first.workspace,first.id,token])).rows[0].v
 assert.equal(await finish(first.token),false);assert.equal(await finish(second.token),true)
 // Off means nothing is recorded or sent. 410 turns it off.
 await call(owner,'change_webhook($1,$2,$3)',[w,hook.id,'off']);await lead();assert.deepEqual(await deliverWebhooks(db,answer(200)),{delivered:0,failed:0})
 await call(owner,'change_webhook($1,$2,$3)',[w,hook.id,'on']);await lead();await deliverWebhooks(db,answer(410));assert.equal((await list())[0].enabled,false)
 await call(owner,'change_webhook($1,$2,$3)',[w,hook.id,'remove']);assert.deepEqual(await list(),[])
 await assert.rejects(call(owner,'change_webhook($1,$2,$3)',[w,hook.id,'on']),{code:'P0001'})
 }finally{await db.close()}
})
