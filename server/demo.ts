import {createServer as http,type IncomingMessage,type ServerResponse} from 'node:http'
import {createReadStream,readFileSync,readdirSync} from 'node:fs'
import {stat} from 'node:fs/promises'
import {networkInterfaces} from 'node:os'
import {PGlite} from '@electric-sql/pglite'
import {z} from 'zod'
import {buildDemo,keepWorking,operatorDemo,people,responder,samples,showcase,type DemoDb} from './demo-core.ts'
export {applicants,operatorDemo,people,samples,showcase} from './demo-core.ts'
import {showCafe} from './show-cafe.ts'
import {address} from '../mobile/address.ts'

const root=new URL('../supabase/migrations/',import.meta.url)
// A test may pass a connection to a real PostgreSQL server instead of the embedded one.
export const demoDatabase=(db:DemoDb=new PGlite())=>buildDemo(db,readdirSync(root).filter(f=>f.endsWith('.sql')).sort().map(f=>readFileSync(new URL(f,root),'utf8')))

// How an Android emulator reaches the computer it runs on.
const emulator='10.0.2.2'
// The addresses this computer has on a home network.
export const home=()=>Object.values(networkInterfaces()).flatMap(list=>list??[]).filter(a=>a.family==='IPv4'&&!a.internal&&address(a.address)).map(a=>a.address)
// The test app itself, so a phone can download it from this computer.
async function handOut(res:ServerResponse){
 const file=new URL('../local-data/crm-test.apk',import.meta.url),size=await stat(file).then(s=>s.size,()=>0)
 if(!size){res.writeHead(404,{'content-type':'text/plain'}).end('The app file is not on this computer yet.');return}
 res.writeHead(200,{'content-type':'application/vnd.android.package-archive','content-length':size,'content-disposition':'attachment; filename="crm-test.apk"'})
 createReadStream(file).on('error',()=>res.destroy()).pipe(res)
}

async function read(req:IncomingMessage){
 let raw=''
 req.setEncoding('utf8')
 for await(const chunk of req){raw+=chunk;if(raw.length>2_000_000)throw Error('Too large')}
 return raw?z.record(z.string(),z.unknown()).parse(JSON.parse(raw)):{}
}
// `phone` also answers on this computer's home-network address, for the Android test app.
export async function startDemo({port=54321,origin='http://127.0.0.1:5173',every=2500,phone=[] as string[]}={}){
 const demo=await demoDatabase()
 await operatorDemo(demo)
 const respond=responder(demo)
 const hosts=['127.0.0.1',...phone,...phone.length?[emulator]:[]].map(h=>h+':'+port)
 const answer=async(req:IncomingMessage,res:ServerResponse)=>{
   const headers={'access-control-allow-origin':origin,'access-control-allow-headers':'authorization,apikey,content-type,prefer,accept-profile,content-profile,x-client-info,x-supabase-api-version','access-control-allow-methods':'GET,POST','cache-control':'no-store','content-type':'application/json'}
   const send=(status:number,value:unknown)=>{res.writeHead(status,headers).end(JSON.stringify(value??null))}
   if(!hosts.includes(req.headers.host??'')||(req.headers.origin&&req.headers.origin!==origin)){res.writeHead(403).end();return}
   if(phone.length&&req.method==='GET'&&req.url==='/demo')return send(200,{demo:true})
   if(phone.length&&req.method==='GET'&&req.url==='/app')return handOut(res)
   if(req.method==='OPTIONS'){res.writeHead(204,headers).end();return}
   const body=await read(req).catch(()=>null)
   if(!body)return send(400,{code:'DEMO',message:'Not a valid request'})
   const {status,value}=await respond({method:req.method??'GET',url:req.url??'/',token:(req.headers.authorization??'').replace('Bearer ',''),body});send(status,value)
 }
 const servers=['127.0.0.1',...phone].map(host=>({host,server:http((req,res)=>void answer(req,res))}))
 for(const {host,server} of servers)await new Promise<void>((resolve,reject)=>{server.once('error',reject).listen(port,host,()=>resolve())})
 const stop=keepWorking(demo.db,every)
 return {...demo,close:async()=>{stop();for(const {server} of servers){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}await demo.db.close()}}
}

if(import.meta.main){
 process.env.VITE_SUPABASE_PUBLISHABLE_KEY='local-demo-only'
 const phone=process.argv.includes('--phone')?home():[]
 const demo=await startDemo({phone});await showcase(demo);await samples(demo);await showCafe(demo)
 const {createServer}=await import('vite')
 const web=await createServer({root:'web',server:{host:'127.0.0.1',port:5173,strictPort:true}})
 await web.listen()
 if(phone.length)console.log(`\nPhone test: anyone on this Wi-Fi can open the demo while it runs. In the test app, type ${phone.join(' or ')}.\nDownload the app on the phone from http://${phone[0]}:54321/app`)
 else if(process.argv.includes('--phone'))console.log('\nNo home network found, so phones cannot connect.')
 console.log(`\nOpen http://127.0.0.1:5173\nSign in as ${Object.values(people).join(', ')}. Type anything as the password.\nMade-up data only. Everything resets when you stop with Ctrl+C.\n`)
}
