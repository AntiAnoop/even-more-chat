import {createHmac} from 'node:crypto'
import {lookup} from 'node:dns/promises'
import {request} from 'node:https'
import {BlockList,isIP} from 'node:net'
import type {Db} from './fake-provider.ts'

export type Outgoing={url:string,headers:Record<string,string>,body:string}
export type Send=(message:Outgoing)=>Promise<number|null>

// Header names and signing follow the Standard Webhooks layout: id.timestamp.body with HMAC-SHA256.
export function sign(secret:string,id:string,timestamp:number,body:string){
 return 'v1,'+createHmac('sha256',Uint8Array.from(atob(secret.replace(/^whsec_/,'')),c=>c.charCodeAt(0))).update(`${id}.${timestamp}.${body}`).digest('base64')
}
const blocked=new BlockList(),global6=new BlockList()
for(const [net,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],
 ['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]] as const)blocked.addSubnet(net,bits,'ipv4')
// Special-use and tunnel ranges that can wrap a private IPv4 address.
for(const [net,bits] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]] as const)blocked.addSubnet(net,bits,'ipv6')
global6.addSubnet('2000::',3,'ipv6')
export function publicAddress(ip:string){
 const kind=isIP(ip)
 return kind===4?!blocked.check(ip,'ipv4'):kind===6?global6.check(ip,'ipv6')&&!blocked.check(ip,'ipv6'):false
}
type Resolve=(host:string)=>Promise<{address:string,family:number}[]>
// Returns the exact address to connect to, so a second DNS answer cannot redirect the request.
export async function safeTarget(url:string,resolve:Resolve=host=>lookup(host,{all:true})){
 const u=new URL(url)
 if(u.protocol!=='https:'||u.port||u.username||u.password||isIP(u.hostname.replace(/^\[|\]$/g,'')))throw Error('Address not allowed')
 const found=await resolve(u.hostname)
 if(!found.length||found.some(a=>!publicAddress(a.address)))throw Error('Address not allowed')
 return {url:u,...found[0]}
}
// The real sender. Nothing calls it yet: turning it on is a hosting decision for the owner.
export const sendHttps:Send=async({url,headers,body})=>{
 const target=await safeTarget(url)
 return await new Promise((done,fail)=>{
   // Redirects are not followed and the answer's body is ignored.
   const req=request(target.url,{method:'POST',agent:false,signal:AbortSignal.timeout(10_000),headers:{...headers,'content-length':Buffer.byteLength(body)},
     lookup:(_host,options,reply)=>options.all?reply(null,[{address:target.address,family:target.family}]):reply(null,target.address,target.family)},
     res=>{done(res.statusCode??null);res.destroy()})
   req.on('error',fail);req.end(body)
 })
}
// Practice mode makes no network request. Hosts starting with "fail." answer 500.
export const simulated:Send=async({url})=>new URL(url).hostname.startsWith('fail.')?500:200

export async function deliverWebhooks(db:Db,send:Send=simulated,limit=20){
 if(!Number.isInteger(limit)||limit<1||limit>100)throw RangeError('Invalid batch size')
 const results={delivered:0,failed:0}
 for(let i=0;i<limit;i++){
   const job=(await db.query<{workspace:string,id:string,token:string,url:string,payload:object,secrets:string[]}>('select * from crm_fake.claim_webhook()')).rows[0]
   if(!job)break
   const body=JSON.stringify(job.payload),timestamp=Math.floor(Date.now()/1000)
   const status=await send({url:job.url,body,headers:{'content-type':'application/json','webhook-id':job.id,'webhook-timestamp':String(timestamp),
     'webhook-signature':job.secrets.map(s=>sign(s,job.id,timestamp,body)).join(' ')}}).catch(()=>null)
   await db.query('select crm_fake.finish_webhook($1,$2,$3,$4)',[job.workspace,job.id,job.token,status])
   results[status!==null&&status>=200&&status<300?'delivered':'failed']++
 }
 return results
}
