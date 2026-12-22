import pg from 'pg'
import {dispatchReplies,type Db} from './fake-provider.ts'

// Simulator for the local Supabase stack. The address is fixed to loopback and
// uses the public default password of that disposable stack. Never add a URL option.
export async function connectLocal(){
 const client=new pg.Client({host:'127.0.0.1',port:54322,user:'postgres',password:'postgres',database:'postgres',connectionTimeoutMillis:5000})
 await client.connect()
 const db:Db={async query<T>(sql:string,args?:unknown[]){
   const {rows}=await client.query(sql,args)
   return {rows:rows as T[]}
 }}
 return {db,close:()=>client.end()}
}

if(import.meta.main){
 const {db,close}=await connectLocal()
 let running=true
 for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>{running=false})
 console.log('Simulating replies for the local stack. Nothing is sent to WhatsApp. Ctrl+C stops.')
 try{
   while(running){
     const {reconciled,outcomes}=await dispatchReplies(db)
     if(reconciled||Object.keys(outcomes).length)console.log({reconciled,outcomes})
     await new Promise(resolve=>setTimeout(resolve,2000))
   }
 }finally{await close()}
}
