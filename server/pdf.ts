import {Worker} from 'node:worker_threads'
import type {Db} from './fake-provider.ts'
import {pdfText,type Read} from './pdf-text.ts'

type Result=Read|{problem:'slow'}
// A file made to keep a computer busy cannot be stopped from inside, so on a server it is read in a thread that can be ended.
// Inside the phone there are no such threads. The demo there reads it directly, and looks at the clock between pages.
export function readPdf(bytes:Uint8Array,limit=5000):Promise<Result>{
 const until=Date.now()+limit
 if(typeof Worker!=='function')return pdfText(bytes,until)
 return new Promise(done=>{
   const own=import.meta.url,thread=new Worker(new URL('./pdf-thread.'+(own.endsWith('.ts')?'ts':'mjs'),own),{workerData:{bytes,until},env:{},resourceLimits:{maxOldGenerationSizeMb:48,maxYoungGenerationSizeMb:4},stdout:true,stderr:true})
   const end=(result:Result)=>{clearTimeout(timer);void thread.terminate();done(result)},timer=setTimeout(()=>end({problem:'slow'}),limit)
   thread.once('message',end);thread.once('error',(e:Error & {code?:string})=>end({problem:e.code==='ERR_WORKER_OUT_OF_MEMORY'?'large':'damaged'}));thread.once('exit',()=>end({problem:'damaged'}))
 })
}
// One PDF in a round, the longest waiting first, workspaces in turn.
export async function readDocument(db:Db,read:(bytes:Uint8Array)=>Promise<Result>=readPdf){
 const spot=(await db.query<{tenant_id:string,id:string}>(`select tenant_id,id from (select tenant_id,id,created_at,row_number() over(partition by tenant_id order by created_at,id) turn from crm_fake.assistant_entries
   where state='waiting' and (leased_until is null or leased_until<clock_timestamp())) x order by turn,created_at,id limit 1`)).rows[0]
 if(!spot)return null
 const claim=(await db.query<{token:string,data:string}>('select * from crm_fake.claim_document($1,$2)',[spot.tenant_id,spot.id])).rows[0]
 if(!claim)return 'none'
 const result=await read(Uint8Array.from(atob(claim.data),c=>c.charCodeAt(0))).catch(()=>({problem:'damaged' as const}))
 return (await db.query<{v:string}>('select crm_fake.finish_document($1,$2,$3,$4) v',[spot.tenant_id,spot.id,claim.token,JSON.stringify(result)])).rows[0].v
}
