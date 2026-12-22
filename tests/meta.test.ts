import test from 'node:test'
import assert from 'node:assert/strict'
import {createHmac} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {readFileSync,readdirSync} from 'node:fs'
import type {AddressInfo} from 'node:net'
import {challenge,compose,fetchLead,metaHook,read,send,signed,type Event} from '../server/meta.ts'

const secret='made-up-app-secret-for-tests',token='made-up-verify-token'
const change=(value:object,field='messages',object='whatsapp_business_account')=>({object,entry:[{id:'1',changes:[{field,value}]}]})
const inbox=(value:object)=>change({messaging_product:'whatsapp',metadata:{display_phone_number:'15550001111',phone_number_id:'100200300'},...value})
const base={from:'919811110001',timestamp:'1766500000'}
test('the Meta connection stays switched off',()=>{
 for(const dir of ['server','shared','web','mobile'])for(const file of readdirSync(dir,{recursive:true}).map(String).filter(f=>/\.(tsx?|mjs)$/.test(f)&&f!=='meta.ts'))
   assert.doesNotMatch(readFileSync(dir+'/'+file,'utf8'),/from\s+['"][^'"]*\/meta(\.ts)?['"]|import\(['"][^'"]*\/meta|graph\.facebook\.com/,file)
})
test('Meta calls are checked before they are read',()=>{
 const ask=(t:string,mode='subscribe')=>challenge(new URLSearchParams({'hub.mode':mode,'hub.challenge':'12345','hub.verify_token':t}),token)
 assert.equal(ask(token),'12345');assert.equal(ask('wrong'),null);assert.equal(ask(token,'other'),null);assert.equal(challenge(new URLSearchParams(),''),null)
 const raw=Buffer.from('{"a":"ä"}'),good='sha256='+createHmac('sha256',secret).update(raw).digest('hex')
 assert.ok(signed(raw,good,secret));assert.ok(!signed(Buffer.from('{"a":"b"}'),good,secret));assert.ok(!signed(raw,undefined,secret));assert.ok(!signed(raw,good,''))
})
test('messages, taps, STOP, ads and delivery reports are read one by one',()=>{
 const events=read(inbox({contacts:[{wa_id:'919811110001',profile:{name:'Asha Example'}}],messages:[
   {...base,id:'m1',type:'text',text:{body:'Hello'},referral:{source_type:'ad',source_id:'77',headline:'Chat with us'}},{...base,id:'m2',type:'button',button:{text:'Stop promotions',payload:'x'}},
   {...base,id:'m3',type:'interactive',interactive:{type:'button_reply',button_reply:{id:'a',title:'Yes'}}},{...base,id:'m4',type:'image',image:{id:'9'}},{odd:true},{...base,id:'m5',type:'text',text:{body:'Please do not stop the course'}}],
  statuses:[{id:'w1',status:'delivered',timestamp:'1766500001'},{id:'w2',status:'failed',timestamp:'1766500002',errors:[{code:131047}]},{id:'w3',status:'new_kind',timestamp:'1766500002'}]}))
 assert.deepEqual(events.map(e=>e.type==='message'?[e.id,e.kind,e.body]:e.type==='status'?[e.id,e.status,e.code]:e.type),
   [['m1','text','Hello'],['m2','opt_out','Stop promotions'],['m3','text','Yes'],['m4','text','[image message, not shown here]'],'unsupported',['m5','text','Please do not stop the course'],['w1','delivered',null],['w2','failed',131047],'unsupported'])
 const [first]=events;assert.ok(first.type==='message');assert.deepEqual([first.line,first.from,first.name,first.at.toISOString(),first.origin],['100200300','+919811110001','Asha Example','2025-12-23T14:26:40.000Z',{ad_id:'77',ad:'Chat with us'}])
 const [lead]=read(change({leadgen_id:'5',form_id:'6',page_id:'7',ad_id:'8',created_time:1766500000},'leadgen','page'));assert.ok(lead.type==='lead');assert.deepEqual([lead.id,lead.form,lead.ad],['5','6','8'])
 assert.deepEqual(read(change({},'account_update')),[{type:'unsupported',what:'account_update'}]);assert.throws(()=>read({hello:1}))
})
test('success is only answered after the events are saved',async()=>{
 const saved:Event[]=[];let broken=false
 const server=createServer(metaHook({secret,token,store:async e=>{if(broken)throw Error('down');saved.push(...e)}})).listen(0,'127.0.0.1');await once(server,'listening')
 const url=`http://127.0.0.1:${(server.address() as AddressInfo).port}/`
 const post=(body:string,key=secret)=>fetch(url,{method:'POST',body,headers:{'x-hub-signature-256':'sha256='+createHmac('sha256',key).update(body).digest('hex')}}).then(r=>r.status)
 const body=JSON.stringify(inbox({messages:[{...base,id:'m1',type:'text',text:{body:'Hi'}}]}))
 try{
   assert.equal(await (await fetch(url+`?hub.mode=subscribe&hub.challenge=99&hub.verify_token=${token}`)).text(),'99');assert.equal((await fetch(url+'?hub.mode=subscribe&hub.challenge=99&hub.verify_token=no')).status,403)
   assert.equal(await post(body,'another-made-up-secret'),401);assert.equal(saved.length,0)
   assert.equal(await post(body),200);assert.equal(saved.length,1);assert.equal(await post('{}'),400)
   broken=true;assert.equal(await post(body),503)
 }finally{server.closeAllConnections();server.close()}
})
test('a message is sent once, and only a clear refusal counts as not sent',async()=>{
 const calls:{url:string,init:RequestInit}[]=[],account={line:'100200300',token:'made-up-token'}
 const with_=(status:number,body:unknown)=>(async(url:string|URL|Request,init?:RequestInit)=>{calls.push({url:String(url),init:init!});return new Response(typeof body==='string'?body:JSON.stringify(body),{status})}) as typeof fetch
 const text={to:'+919811110001',text:'Hello'}
 assert.deepEqual(await send(account,text,with_(200,{messages:[{id:'wamid.1'}]})),{result:'accepted',id:'wamid.1'})
 assert.equal(calls[0].url,'https://graph.facebook.com/v27.0/100200300/messages');assert.ok(!calls[0].url.includes(account.token));assert.equal((calls[0].init.headers as Record<string,string>).authorization,'Bearer made-up-token')
 for(const [code,reason] of [[131047,'window_closed'],[130429,'busy'],[190,'reconnect'],[132001,'template'],[131042,'payment'],[999999,'other']] as const)assert.deepEqual(await send(account,text,with_(400,{error:{code}})),{result:'rejected',reason,code})
 for(const [status,body] of [[500,{error:{code:131000}}],[200,'not json'],[200,{}],[400,'<html>']] as const)assert.deepEqual(await send(account,text,with_(status,body)),{result:'unknown'})
 let tries=0;assert.deepEqual(await send(account,text,async()=>{tries++;throw Error('lost')}),{result:'unknown'});assert.equal(tries,1)
 await assert.rejects(send({...account,line:'../me'},text,with_(200,{})),RangeError)
 assert.deepEqual(compose({to:'+919811110001',template:'open_day',language:'en',values:['Asha'],image:'55'}),{messaging_product:'whatsapp',recipient_type:'individual',to:'+919811110001',type:'template',
   template:{name:'open_day',language:{code:'en'},components:[{type:'header',parameters:[{type:'image',image:{id:'55'}}]},{type:'body',parameters:[{type:'text',text:'Asha'}]}]}})
 assert.deepEqual(await fetchLead('5','made-up-token',with_(200,{id:'5',field_data:[{name:'full_name',values:['Asha Example']},{name:'phone_number',values:['+919811110001']},{name:'which_course',values:['BBA','MBA']}]})),{name:'Asha Example',phone:'+919811110001',replies:{which_course:'BBA, MBA'}})
 await assert.rejects(fetchLead('5','made-up-token',with_(400,{})))
})
