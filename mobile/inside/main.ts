import {PGlite} from '@electric-sql/pglite'
import wasm from '../../node_modules/@electric-sql/pglite/dist/pglite.wasm?inline'
import data from '../../node_modules/@electric-sql/pglite/dist/pglite.data?inline'
import {showCafe} from '../../server/show-cafe.ts'
import {buildDemo,keepWorking,operatorDemo,responder,samples,showcase,type Asked} from '../../server/demo-core.ts'

// The whole practice demo in a hidden page inside the test app: the real migrations on an embedded database.
// It has no network access. The app sends its requests here as messages instead of to a server.
// It runs as a background worker: older phones refuse to load parts of the database on a page's main thread.
const thread=self as unknown as {postMessage(text:string):void,onmessage:((e:{data:string})=>void)|null}
const tell=(value:object)=>thread.postMessage(JSON.stringify(value))
const bytes=(uri:string)=>Uint8Array.from(atob(uri.slice(uri.indexOf(',')+1)),c=>c.charCodeAt(0))
const migrations=Object.entries(import.meta.glob<string>('../../supabase/migrations/*.sql',{query:'?raw',import:'default',eager:true})).sort(([a],[b])=>a<b?-1:1).map(([,sql])=>sql)
async function start(){
 const demo=await buildDemo(new PGlite({wasmModule:await WebAssembly.compile(bytes(wasm)),fsBundle:new Blob([bytes(data)])}),migrations)
 await operatorDemo(demo);await showcase(demo);await samples(demo);await showCafe(demo)
 const respond=responder(demo)
 thread.onmessage=({data})=>{
   const {id,...asked}=JSON.parse(data) as Asked&{id:number}
   void respond(asked).then(answer=>tell({id,...answer}))
 }
 keepWorking(demo.db,2500)
 tell({ready:true})
}
start().catch(problem=>tell({failed:String(problem).slice(0,300)}))
