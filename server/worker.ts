import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import pg from 'pg'
import type {Db} from './fake-provider.ts'
import {RestoreHold,simulatorRound,tidy} from './automation.ts'
import {chooseProvider} from './assistant.ts'

// The background worker for a real server. It still uses the practice provider: nothing is sent to WhatsApp.
export type Settings={url:string,ca?:string,port:number,pause:number,backupHours:number}
const own=new Set(['localhost','127.0.0.1','host.docker.internal'])
// Refuses to start on anything unclear, and never repeats a value in the error.
export function settings(env:Record<string,string|undefined>,read=(file:string)=>readFileSync(file,'utf8').trim()):Settings{
 if((env.PROVIDER_MODE??'fake')!=='fake'||env.ENABLE_REAL_META==='true')throw Error('Only the practice provider exists. Set PROVIDER_MODE=fake.')
 chooseProvider(env.ASSISTANT_PROVIDER||'practice')
 const url=env.DATABASE_URL_FILE?read(env.DATABASE_URL_FILE):env.DATABASE_URL
 if(!url)throw Error('DATABASE_URL_FILE is missing')
 let host='',user=''
 try{const u=new URL(url);host=u.hostname;user=decodeURIComponent(u.username);if(!/^postgres(ql)?:$/.test(u.protocol))host=''}catch{/* Reported below */}
 if(!host||!user)throw Error('The database address is not valid')
 if(!own.has(host)&&!/^crm_worker(\.|$)/.test(user))throw Error('Use the crm_worker database account, never the administrator')
 const ca=env.DATABASE_CA_FILE?read(env.DATABASE_CA_FILE):undefined
 if(!own.has(host)&&!ca)throw Error('DATABASE_CA_FILE is missing. The connection must be checked.')
 const number=(name:string,standard:number,low:number,high:number)=>{const v=Number(env[name]||standard);if(!Number.isInteger(v)||v<low||v>high)throw Error(name+' is not valid');return v}
 return {url,ca,port:number('HEALTH_PORT',8080,1024,65535),pause:number('WORKER_PAUSE_MS',2000,200,60000),backupHours:number('BACKUP_ALERT_HOURS',13,0,200)}
}
export type State={waiting:number|null,failed:number,backup:number|null,limits:boolean}
// What is wrong, in one word each. Nothing about customers. Empty means healthy.
export function troubles(state:State|null,sinceRound:number,backupHours:number){
 const found:string[]=[]
 if(!state||sinceRound>60)found.push('worker')
 if(state&&(state.waiting??0)>60)found.push('queue')
 if(state&&state.failed>0)found.push('failed-jobs')
 if(state&&!state.limits)found.push('limits')
 if(state&&backupHours&&(state.backup===null||state.backup>backupHours*3600))found.push('backup')
 return found
}
const reason=(error:unknown)=>error instanceof Object&&'code' in error?String(error.code):error instanceof Error?error.name:'unknown'
export function startWorker(set:Settings,log=(line:object)=>console.log(JSON.stringify({at:new Date().toISOString(),...line}))){
 let held=false,running=true,wake=()=>{},last=0,state:State|null=null
 const rest=(ms:number)=>new Promise<void>(done=>{const timer=setTimeout(done,ms);wake=()=>{clearTimeout(timer);done()}})
 const health=createServer((req,res)=>{
   if(req.method!=='GET'||req.url!=='/healthz'){res.writeHead(404).end();return}
   const wrong=held?['restore-hold']:troubles(state,(Date.now()-last)/1000,set.backupHours)
   res.writeHead(wrong.length?503:200,{'content-type':'text/plain','cache-control':'no-store'}).end(wrong.join(' ')||'ok')
 }).listen(set.port)
 async function work(){
   // The address may carry its own TLS wishes. They must not replace the check here.
   const u=new URL(set.url);u.search=''
   const client=new pg.Client({connectionString:u.href,ssl:set.ca?{ca:set.ca,rejectUnauthorized:true}:false,application_name:'crm-worker',connectionTimeoutMillis:10000,statement_timeout:30000,query_timeout:40000,keepAlive:true})
   let lost:unknown
   client.on('error',error=>{lost=error})
   try{
     await client.connect()
     const db:Db={async query<T>(sql:string,args?:unknown[]){return {rows:(await client.query(sql,args)).rows as T[]}}}
     log({event:'connected'})
     while(running){
       await simulatorRound(db);held=false;const {deleted}=await tidy(db)
       if(deleted)log({event:'closed workspace deleted'})
       await db.query("select crm_fake.report_service('worker')")
       state=(await db.query<{v:State}>('select crm_fake.service_state() v')).rows[0].v;last=Date.now()
       if(running)await rest(set.pause)
       if(lost)throw lost
     }
   }finally{await client.end().catch(()=>{})}
 }
 const finished=(async()=>{
   for(let tries=0;running;){
     const from=Date.now()
     try{await work()}catch(error){
       if(error instanceof RestoreHold){held=true;state=null;log({event:'restore-hold'})}
       if(Date.now()-from>60000)tries=0
       const wait=Math.min(30000,1000*2**tries++)
       log({event:'lost',reason:reason(error),again_in_ms:wait}) // Codes only: a database message can quote customer data.
       if(running)await rest(wait)
     }
   }
   await new Promise(done=>{health.close(done);health.closeAllConnections()})
   log({event:'stopped'})
 })()
 return {stop:()=>{running=false;wake();return finished},health}
}
if(import.meta.main||process.env.CRM_WORKER==='1'){
 try{
   const worker=startWorker(settings(process.env))
   for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>void worker.stop())
 }catch(error){console.error(error instanceof Error?error.message:'Could not start');process.exitCode=1}
}
