import {createHmac,timingSafeEqual} from 'node:crypto'
import type {IncomingMessage,ServerResponse} from 'node:http'
import {z} from 'zod'

// The real WhatsApp and Lead Ads formats, from Meta's documentation read on 23 December 2026. See docs/meta-connection.md.
// SWITCHED OFF: nothing imports this file, and a test keeps it so. It has never talked to Meta. Turning it on needs P0 and the owner's approval.
export const version='v27.0',maxBytes=3*1024*1024
const same=(a:string,b:string)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y)}
// Meta calls once with a question, and the right answer proves the address is ours.
export function challenge(query:URLSearchParams,token:string){
 const answer=query.get('hub.challenge')
 return token.length>=16&&query.get('hub.mode')==='subscribe'&&same(query.get('hub.verify_token')??'',token)&&answer&&/^[\w-]{1,200}$/.test(answer)?answer:null
}
export const signed=(raw:Buffer,header:unknown,secret:string)=>secret.length>=16&&typeof header==='string'&&same(header,'sha256='+createHmac('sha256',secret).update(raw).digest('hex'))

export type Origin={ad_id?:string,ad?:string}
export type Event=
 |{type:'message',line:string,id:string,from:string|null,name:string|null,at:Date,kind:'text'|'opt_out',body:string,origin:Origin|null}
 |{type:'status',line:string,id:string,at:Date,status:'sent'|'delivered'|'read'|'failed',code:number|null}
 |{type:'lead',id:string,form:string,page:string,ad:string|null,at:Date}
 |{type:'unsupported',what:string}
const id=z.string().min(1).max(500),seconds=z.union([z.string().regex(/^\d{9,11}$/),z.number().int().positive()]).transform(s=>new Date(Number(s)*1000))
const envelope=z.object({object:z.string(),entry:z.array(z.object({id,changes:z.array(z.object({field:z.string(),value:z.unknown()})).default([])}))})
const batch=z.object({metadata:z.object({phone_number_id:id}),contacts:z.array(z.object({wa_id:z.string().optional(),profile:z.object({name:z.string().optional()}).optional()})).default([]),messages:z.array(z.unknown()).default([]),statuses:z.array(z.unknown()).default([])})
const message=z.object({id,from:z.string().regex(/^\d{8,15}$/).optional(),timestamp:seconds,type:z.string(),text:z.object({body:z.string()}).optional(),button:z.object({text:z.string(),payload:z.string().optional()}).optional(),
 interactive:z.object({button_reply:z.object({title:z.string()}).optional(),list_reply:z.object({title:z.string()}).optional()}).optional(),
 referral:z.object({source_type:z.string().optional(),source_id:z.string().optional(),headline:z.string().optional()}).optional()})
const status=z.object({id,status:z.string(),timestamp:seconds,errors:z.array(z.object({code:z.number()})).optional()})
const lead=z.object({leadgen_id:id,form_id:id,page_id:id,ad_id:id.optional(),created_time:seconds})
const stop=/^\s*(stop|unsubscribe|stop promotions|opt ?out)\s*[.!]*\s*$/i
// One call can carry many events for many numbers. Each is judged alone, so one odd item never hides the rest.
export function read(payload:unknown):Event[]{
 const {object,entry}=envelope.parse(payload),events:Event[]=[]
 const odd=(what:string)=>events.push({type:'unsupported',what})
 for(const {field,value} of entry.flatMap(e=>e.changes)){
   if(object==='page'&&field==='leadgen'){
     const l=lead.safeParse(value)
     if(l.success)events.push({type:'lead',id:l.data.leadgen_id,form:l.data.form_id,page:l.data.page_id,ad:l.data.ad_id??null,at:l.data.created_time});else odd('leadgen')
     continue
   }
   const b=batch.safeParse(value)
   if(object!=='whatsapp_business_account'||field!=='messages'||!b.success){odd(field);continue}
   const line=b.data.metadata.phone_number_id
   for(const item of b.data.messages){
     const m=message.safeParse(item)
     if(!m.success){odd('message');continue}
     const d=m.data,body=d.text?.body??d.button?.text??d.interactive?.button_reply?.title??d.interactive?.list_reply?.title
     // Pictures, voice notes and the like are shown as arrived, never dropped.
     events.push({type:'message',line,id:d.id,from:d.from?'+'+d.from:null,name:b.data.contacts.find(c=>c.wa_id===d.from)?.profile?.name??null,at:d.timestamp,
       kind:body!==undefined&&stop.test(body)?'opt_out':'text',body:body?.trim()?body.slice(0,4096):`[${d.type} message, not shown here]`,
       origin:d.referral?.source_type==='ad'?{ad_id:d.referral.source_id,ad:d.referral.headline}:null})
   }
   for(const item of b.data.statuses){
     const s=status.safeParse(item),known=z.enum(['sent','delivered','read','failed','played']).safeParse(s.data?.status)
     if(!s.success||!known.success){odd('status');continue}
     events.push({type:'status',line,id:s.data.id,at:s.data.timestamp,status:known.data==='played'?'read':known.data,code:s.data.errors?.[0]?.code??null})
   }
 }
 return events
}
// Answers success only after `store` has saved the events, because Meta forgets them after a success and repeats them otherwise.
export function metaHook({secret,token,store}:{secret:string,token:string,store:(events:Event[])=>Promise<void>}){
 return async(req:IncomingMessage,res:ServerResponse)=>{
   const end=(code:number,text='')=>{if(code>=400)res.setHeader('Connection','close');res.writeHead(code,{'content-type':'text/plain','cache-control':'no-store'}).end(text)}
   try{
     if(req.method==='GET'){const answer=challenge(new URL(req.url??'/','http://localhost').searchParams,token);return answer?end(200,answer):end(403)}
     if(req.method!=='POST')return end(405)
     const chunks:Buffer[]=[];let size=0
     for await(const chunk of req.iterator({destroyOnReturn:false})){size+=chunk.length;if(size>maxBytes)return end(413);chunks.push(chunk)}
     const raw=Buffer.concat(chunks)
     if(!signed(raw,req.headers['x-hub-signature-256'],secret))return end(401)
     let events:Event[]
     try{events=read(JSON.parse(raw.toString('utf8')))}catch{return end(400)}
     await store(events);end(200)
   }catch{end(503)}
 }
}

export type Outgoing={to:string}&({text:string}|{template:string,language:string,values:string[],image?:string})
export const compose=(m:Outgoing)=>({messaging_product:'whatsapp',recipient_type:'individual',to:m.to,...'text' in m?{type:'text',text:{preview_url:false,body:m.text}}:
 {type:'template',template:{name:m.template,language:{code:m.language},components:[...m.image?[{type:'header',parameters:[{type:'image',image:{id:m.image}}]}]:[],...m.values.length?[{type:'body',parameters:m.values.map(text=>({type:'text',text}))}]:[]]}}})
export type Reason='busy'|'window_closed'|'blocked'|'not_allowed'|'reconnect'|'template'|'payment'|'account'|'other'
const reasons:[Reason,number[]][]=[['busy',[4,80007,130429,131048,131056]],['window_closed',[131047]],['blocked',[130403,131050]],['not_allowed',[131030]],['reconnect',[0,190,200]],['template',[132000,132001,132007,132012,132015,132016]],['payment',[131042]],['account',[368,131031,131057,131064]]]
export const reasonOf=(code:number):Reason=>reasons.find(([,codes])=>codes.includes(code))?.[0]??'other'
export type Sent={result:'accepted',id:string}|{result:'rejected',reason:Reason,code:number}|{result:'unknown'}
export type Account={line:string,token:string}
const refusal=z.object({error:z.object({code:z.number()})}),accepted=z.object({messages:z.array(z.object({id})).min(1)})
// One attempt, never repeated here. Only a clear refusal counts as not sent. A lost, odd or server-side answer is unknown and must be held.
export async function send({line,token}:Account,m:Outgoing,call:typeof fetch=fetch):Promise<Sent>{
 if(!/^\d{5,30}$/.test(line)||!/^\+[1-9]\d{7,14}$/.test(m.to))throw RangeError('Invalid number')
 try{
   const res=await call(`https://graph.facebook.com/${version}/${line}/messages`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(20_000),headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(compose(m))})
   const body:unknown=await res.json()
   if(res.ok){const a=accepted.safeParse(body);return a.success?{result:'accepted',id:a.data.messages[0].id}:{result:'unknown'}}
   const r=refusal.safeParse(body)
   return r.success&&res.status>=400&&res.status<500?{result:'rejected',reason:reasonOf(r.data.error.code),code:r.data.error.code}:{result:'unknown'}
 }catch{return {result:'unknown'}}
}
const answers=z.object({id,form_id:id.optional(),ad_id:id.optional(),field_data:z.array(z.object({name:z.string(),values:z.array(z.string())}))})
// Reading is safe to repeat. The token goes in a header, never in the address.
export async function fetchLead(leadgen:string,token:string,call:typeof fetch=fetch){
 if(!/^\d{1,40}$/.test(leadgen))throw RangeError('Invalid lead')
 const res=await call(`https://graph.facebook.com/${version}/${leadgen}?fields=id,form_id,ad_id,field_data`,{redirect:'error',signal:AbortSignal.timeout(20_000),headers:{authorization:'Bearer '+token}})
 if(!res.ok)throw Error('lead_unavailable')
 const all=Object.fromEntries(answers.parse(await res.json()).field_data.map(f=>[f.name,f.values.join(', ')]))
 const {full_name,first_name,last_name,phone_number,...replies}=all
 return {name:full_name??[first_name,last_name].filter(Boolean).join(' '),phone:phone_number??'',replies}
}
