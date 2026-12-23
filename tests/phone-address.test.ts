import test from 'node:test'
import assert from 'node:assert/strict'
import {request} from 'node:http'
import {address} from '../mobile/address.ts'
import {home,startDemo} from '../server/demo.ts'

test('the test app talks to home networks only',()=>{
 for(const [typed,host] of [['192.168.0.105','192.168.0.105'],[' http://10.0.2.2:54321/ ','10.0.2.2'],['172.16.4.1','172.16.4.1']] as const)assert.equal(address(typed),host)
 for(const bad of ['','8.8.8.8','172.32.0.1','127.0.0.1','192.168.1','192.168.1.256','192.168.1.05','192.168.1.5.evil.com','example.com','192.168.1.5@evil.com','https://192.168.1.5'])assert.equal(address(bad),null,bad)
})
const ask=(port:number,path:string,host='127.0.0.1:'+port,origin?:string)=>new Promise<number>((resolve,reject)=>request({host:'127.0.0.1',port,path,headers:{host,...origin?{origin}:{}}},res=>{res.resume();resolve(res.statusCode??0)}).once('error',reject).end())
test('the demo answers phones only when asked to',async t=>{
 const port=40000+Math.floor(Math.random()*20000)
 const closed=await startDemo({port})
 try{assert.equal(await ask(port,'/demo'),401);assert.equal(await ask(port,'/demo','10.0.2.2:'+port),403);assert.equal(await ask(port,'/demo','192.168.0.9:'+port),403)}finally{await closed.close()}
 const mine=home()[0];if(!mine)return t.diagnostic('no home network here')
 const open=await startDemo({port,phone:[mine]})
 try{
   for(const host of ['127.0.0.1',mine,'10.0.2.2'])assert.equal(await ask(port,'/demo',host+':'+port),200)
   // Not another name for this computer, and not a web page from somewhere else.
   assert.equal(await ask(port,'/demo','evil.example:'+port),403);assert.equal(await ask(port,'/demo',undefined,'http://evil.example'),403)
   assert.equal(await ask(port,'/rest/v1/tenants'),401);assert.equal((await fetch(`http://${mine}:${port}/demo`)).status,200)
 }finally{await open.close()}
})
