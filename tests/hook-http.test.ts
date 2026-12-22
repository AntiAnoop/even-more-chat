import test from 'node:test'
import assert from 'node:assert/strict'
import {createHmac,randomBytes,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {request} from 'node:http'
import {hookServer} from '../server/hook-http.ts'
import {maxBytes} from '../server/fake-hook.ts'

test('loopback ingress rejects invalid requests before commit and fails closed on storage errors',async()=>{
 const key=randomBytes(32)
 const body=JSON.stringify({phone:randomUUID(),event:randomUUID(),contact:randomUUID(),kind:'text',body:'Synthetic ✓',occurredAt:new Date().toISOString()})
 let calls=0
 const server=hookServer(key,async()=>{if(++calls===1)throw Error('synthetic outage');return 'created'})
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 try{
   const location=server.address()
   assert.ok(location&&typeof location!=='string')
   const port=location.port
   function send(payload:string,extra:Record<string,string>={},chunked=false){
     const headers={'content-type':'application/json','x-fake-signature':'sha256='+createHmac('sha256',key).update(payload).digest('hex'),...extra}
     return new Promise<number|undefined>((resolve,reject)=>{
       const req=request({host:'127.0.0.1',port,path:'/v1/fake/inbound',method:'POST',headers},res=>{
         res.resume()
         res.once('end',()=>resolve(res.statusCode))
       })
       req.once('error',reject)
       if(chunked){req.write(payload.slice(0,100));req.end(payload.slice(100))}
       else req.end(payload)
     })
   }
   assert.equal(await send(body,{origin:'http://localhost'}),403)
   assert.equal(await send(body,{host:'example.invalid'}),403)
   assert.equal(await send(body,{'content-type':'text/plain'}),415)
   assert.equal(await send(body,{'x-fake-signature':'sha256='+'0'.repeat(64)}),401)
   assert.equal(await send('{'),422)
   assert.equal(await send('a'.repeat(maxBytes+1)),413)
   assert.equal(await send('a'.repeat(maxBytes+1),{},true),413)
   assert.equal(calls,0)
   assert.equal(await send(body),503)
   assert.equal(await send(body,{},true),200)
   assert.equal(calls,2)
 }finally{
   server.close()
   await once(server,'close')
 }
})