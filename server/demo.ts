import {createServer as http,type IncomingMessage,type ServerResponse} from 'node:http'
import {randomUUID} from 'node:crypto'
import {createReadStream,readFileSync,readdirSync} from 'node:fs'
import {stat} from 'node:fs/promises'
import {networkInterfaces} from 'node:os'
import {PGlite,type Transaction} from '@electric-sql/pglite'
import {z} from 'zod'
import {simulatorRound,tidy} from './automation.ts'
import {address} from '../mobile/address.ts'

// Signed-in demo without Docker. It runs the real migrations in memory and
// imitates only the Supabase calls this app makes. It is NOT an auth server:
// any password works, so it holds made-up data only and answers this computer alone,
// unless it is started with --phone.
export const people={owner:'owner@demo.test',manager:'manager@demo.test',agent:'agent@demo.test',analyst:'analyst@demo.test',operator:'operator@demo.test'}
// Owners of the made-up workspaces that wait for the operator.
export const applicants={sunrise:'sunrise@demo.test',lotus:'lotus@demo.test'}
const ident=/^[a-z_]+$/
const root=new URL('../supabase/migrations/',import.meta.url)

// A test may pass a connection to a real PostgreSQL server instead of the embedded one.
export async function demoDatabase(db:Pick<PGlite,'query'|'exec'|'transaction'|'close'>=new PGlite()){
 const ids=Object.fromEntries([...Object.values(people),...Object.values(applicants)].map(email=>[email,randomUUID()])) as Record<string,string>
 await db.exec(`create role authenticated;create role anon;create schema auth;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
 create function auth.jwt() returns jsonb language sql stable as $$select '{"aal":"aal2"}'::jsonb$$;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
 grant usage on schema auth to authenticated;`)
 for(const [email,id] of Object.entries(ids))await db.query('insert into auth.users values($1,$2,now())',[id,email])
 for(const file of readdirSync(root).filter(f=>f.endsWith('.sql')).sort())await db.exec(readFileSync(new URL(file,root),'utf8'))
 const as=<T>(id:string,work:(tx:Transaction)=>Promise<T>)=>db.transaction(async tx=>{
   await tx.query("select set_config('app.uid',$1,true)",[id])
   await tx.exec('set local role authenticated')
   return work(tx)
 }) as Promise<T>
 const call=<T=string>(who:string,sql:string,args:unknown[]=[])=>as(ids[who],async tx=>{
   const name=/^([a-z_]+)\(/.exec(sql)?.[1]
   if(name)await asPostgrest(tx,name)
   return (await tx.query<{v:T}>('select '+sql+' v',args)).rows[0].v
 })
 const w=await call(people.owner,"create_workspace('Demo Academy')")
 for(const [role,team] of [['manager','north'],['agent','north'],['analyst','north']] as const){
   const code=await call(people.owner,'invite_agent($1,$2)',[w,people[role]])
   await call(people[role],'join_workspace($1)',[code])
   await call(people.owner,'set_access($1,$2,$3,$4)',[w,ids[people[role]],role,team])
 }
 await db.exec("insert into crm_fake.capacity_policy values('outbound',now(),100,50),('automation',now(),200,100)")
 const phone=randomUUID()
 await db.query('insert into crm_fake.numbers(tenant_id,phone) values($1,$2)',[w,phone])
 const samples:[string,string,number][]=[
   ['Mira Example','Hello, are BBA admissions open for this year?',4],['Arjun Example','Can I visit the campus on Saturday?',35],
   ['Sana Example','Please share the MBA fee structure.',90],['Kabir Example','STOP',200],['Riya Example','Thank you, I will send my documents.',60*26]]
 for(const [name,body,minutes] of samples){
   const lead=await call(people.owner,'create_lead($1,$2,$3)',[w,name,ids[people.agent]])
   const contact=randomUUID(),at=new Date(Date.now()-minutes*60000)
   if(body==='STOP')await db.query("select crm_fake.ingest($1,$2,$3,'text','Please do not message me again.',$4)",[phone,randomUUID(),contact,at])
   await db.query('select crm_fake.ingest($1,$2,$3,$4,$5,$6)',[phone,randomUUID(),contact,body==='STOP'?'opt_out':'text',body,at])
   for(;;){const {rows}=await db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()');if(!rows.length)break}
   await db.query('update crm_fake.threads set lead_id=$1 where contact=$2',[lead,contact])
 }
 return {db,ids,as,call,workspace:w}
}

// Kept out of demoDatabase, so other tests see one workspace.
export async function operatorDemo({db,ids,call}:Awaited<ReturnType<typeof demoDatabase>>){
 await db.query('insert into crm_fake.operators(user_id) values($1)',[ids[people.operator]])
 const waiting:string[]=[]
 for(const [who,name,leads] of [[applicants.sunrise,'Sunrise Tuition',['Tara Example','Dev Example']],[applicants.lotus,'Lotus Dental',[]]] as const){
   const w=await call(who,'create_workspace($1)',[name])
   for(const lead of leads)await call(who,'capture_lead($1,$2,$3,null,null,null)',[w,randomUUID(),lead])
   await call(who,'request_activation($1)',[w]);waiting.push(w)
 }
 return waiting
}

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
// Only the filters used by the app: eq, order, offset and limit.
async function table(tx:Transaction,name:string,url:URL){
 if(!ident.test(name))throw Error('Unsupported table')
 if(name==='tenants')return (await tx.query(`select t.id,t.name,t.activation,(select json_agg(json_build_object('role',m.role,'sees_all',m.sees_all,'may_export',m.may_export,'may_campaign',m.may_campaign)) from public.memberships m
   where m.tenant_id=t.id and m.user_id=auth.uid()) memberships from public.tenants t order by t.name`)).rows
 const args:unknown[]=[],where:string[]=[]
 let order='',offset=0,limit=100
 const columns=(url.searchParams.get('select')??'').split(',')
 if(!columns.length||columns.some(c=>!ident.test(c)))throw Error('Unsupported columns')
 for(const [key,value] of url.searchParams){
   if(key==='select')continue
   if(key==='offset')offset=Number(value)
   else if(key==='limit')limit=Math.min(Number(value),100)
   else if(key==='order')order=' order by '+value.split(',').map(part=>{
     const [column,direction]=part.split('.')
     if(!ident.test(column))throw Error('Unsupported order')
     return column+(direction==='desc'?' desc':'')
   }).join(',')
   else if(ident.test(key)&&value.startsWith('eq.')){args.push(value.slice(3));where.push(key+'=$'+args.length)}
   else throw Error('Unsupported filter')
 }
 return (await tx.query(`select ${columns.join(',')} from public.${name}${where.length?' where '+where.join(' and '):''}${order} limit ${limit|0} offset ${offset|0}`,args)).rows
}
// PostgREST runs functions that are not volatile in a read-only transaction. One that locks or writes fails there.
async function asPostgrest(tx:Transaction,name:string){
 const {rows}=await tx.query("select from pg_catalog.pg_proc where pronamespace='public'::regnamespace and proname=$1 and provolatile<>'v'",[name])
 if(rows.length)await tx.exec('set transaction read only')
}
async function rpc(tx:Transaction,name:string,body:Record<string,unknown>){
 await asPostgrest(tx,name)
 const keys=Object.keys(body)
 if(!ident.test(name)||keys.some(k=>!ident.test(k)))throw Error('Unsupported call')
 const kind=(await tx.query<{proretset:boolean,args:string[],types:string[]}>(`select p.proretset,p.proargnames args,
   array(select format_type(t,null) from unnest(p.proargtypes) with ordinality u(t,n) order by n) types
   from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=$1
  -- Like PostgREST: of functions with one name, the one that takes these arguments.
  and coalesce(p.proargnames,'{}')@>$2::text[] order by p.pronargs limit 1`,[name,keys])).rows[0]
 if(!kind)throw Error('Unknown call')
 const list=keys.map((key,i)=>`${key}=>$${i+1}::${kind.types[kind.args.indexOf(key)]}`).join(',')
 const values=keys.map(key=>{
   const value=body[key],type=kind.types[kind.args.indexOf(key)]
   return type?.startsWith('json')&&value!==null?JSON.stringify(value):value
 })
 const {rows}=await tx.query<{v:unknown}>(kind.proretset?`select * from public.${name}(${list})`:`select public.${name}(${list}) v`,values)
 return kind.proretset?rows:rows[0].v
}

// `phone` also answers on this computer's home-network address, for the Android test app.
export async function startDemo({port=54321,origin='http://127.0.0.1:5173',every=2500,phone=[] as string[]}={}){
 const demo=await demoDatabase()
 await operatorDemo(demo)
 const sessions=new Map<string,string>()
 const account=(email:string)=>({id:demo.ids[email],email,email_confirmed_at:new Date().toISOString(),aud:'authenticated',app_metadata:{},user_metadata:{}})
 const hosts=['127.0.0.1',...phone,...phone.length?[emulator]:[]].map(h=>h+':'+port)
 const answer=async(req:IncomingMessage,res:ServerResponse)=>{
   const headers={'access-control-allow-origin':origin,'access-control-allow-headers':'authorization,apikey,content-type,prefer,accept-profile,content-profile,x-client-info,x-supabase-api-version','access-control-allow-methods':'GET,POST','cache-control':'no-store','content-type':'application/json'}
   const send=(status:number,value:unknown)=>{res.writeHead(status,headers).end(JSON.stringify(value??null))}
   if(!hosts.includes(req.headers.host??'')||(req.headers.origin&&req.headers.origin!==origin)){res.writeHead(403).end();return}
   if(phone.length&&req.method==='GET'&&req.url==='/demo')return send(200,{demo:true})
   if(phone.length&&req.method==='GET'&&req.url==='/app')return handOut(res)
   if(req.method==='OPTIONS'){res.writeHead(204,headers).end();return}
   const url=new URL(req.url??'/','http://127.0.0.1'),path=url.pathname
   try{
     const body=await read(req)
     if(path==='/auth/v1/token'){
       const email=String(body.email??'').toLowerCase()
       if(!(email in demo.ids))return send(400,{code:'invalid_credentials',msg:'Unknown demo account'})
       const token=randomUUID();sessions.set(token,email)
       return send(200,{access_token:token,refresh_token:randomUUID(),token_type:'bearer',expires_in:43200,user:account(email)})
     }
     if(['/auth/v1/recover','/auth/v1/verify'].includes(path))return send(422,{code:422,error_code:'demo_only',msg:'Not available in the demo'})
     const token=(req.headers.authorization??'').replace('Bearer ',''),email=sessions.get(token)
     if(path==='/auth/v1/logout'){sessions.delete(token);return send(200,{})}
     if(!email)return send(401,{code:'401',message:'Sign in again'})
     if(path==='/auth/v1/user')return send(200,account(email))
     const name=path.split('/').at(-1)??''
     if(path.startsWith('/rest/v1/'))return send(200,await demo.as(demo.ids[email],tx=>path.startsWith('/rest/v1/rpc/')?rpc(tx,name,body):table(tx,name,url)))
     send(404,{code:'404',message:'Not part of the demo'})
   }catch(error){
     const code=error instanceof Object&&'code' in error?String(error.code):'DEMO'
     send(code==='42501'?403:400,{code,message:error instanceof Error?error.message:'Failed'})
   }
 }
 const servers=['127.0.0.1',...phone].map(host=>({host,server:http((req,res)=>void answer(req,res))}))
 for(const {host,server} of servers)await new Promise<void>((resolve,reject)=>{server.once('error',reject).listen(port,host,()=>resolve())})
 const timer=setInterval(()=>{void simulatorRound(demo.db).then(()=>tidy(demo.db)).catch(()=>console.error('Simulator failed'))},every)
 return {...demo,close:async()=>{clearInterval(timer);for(const {server} of servers){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}await demo.db.close()}}
}

// Only for `npm run demo`: enough made-up data to try every page at once. Tests start from the plain workspace.
export async function showcase({db,call,workspace:w}:Awaited<ReturnType<typeof demoDatabase>>){
 const {owner,manager,agent}=people,lead=(name:string)=>call<{id:string,version:number}>(owner,"(select jsonb_build_object('id',id,'version',version) from leads where name=$1)",[name])
 const details:[string,string,string,string[]][]=[['Mira Example','+919800000001','Contacted',['bba']],['Arjun Example','+919800000002','New',['visit']],['Sana Example','+919800000003','Qualified',['mba']],['Riya Example','+919800000005','Closed',['bba']]]
 const pipeline=await call<{version:number,stages:Record<string,unknown>[]}>(owner,'crm_config($1)',[w])
 await call(owner,'save_pipeline($1,$2,$3,null)',[w,pipeline.version,JSON.stringify(pipeline.stages.map((s,i)=>({...s,color:['blue','teal','purple','green'][i]})))])
 for(const [name,phone,stage,tags] of details){
   let l=await lead(name);await call(owner,'update_lead($1,$2,$3,$4,$5,$6,$7,$8)',[w,l.id,l.version,name,phone,'Website',tags,'{}'])
   if(stage!=='New'){l=await lead(name);await call(owner,'move_lead($1,$2,$3,$4)',[w,l.id,l.version,stage])}
   await call(owner,'record_consent($1,$2,$3,true,$4)',[w,l.id,randomUUID(),'Made-up form for the demo'])
 }
 await call(agent,'add_task($1,$2,$3,$4,$5)',[w,(await lead('Sana Example')).id,randomUUID(),'Send the fee structure',new Date(Date.now()+2*36e5)])
 for(const [title,amount] of [['BBA admission',85000],['Hostel room',40000]])await call(owner,'save_deal($1,$2,$3,null,$4,$5,null)',[w,(await lead('Mira Example')).id,randomUUID(),title,amount])
 const template=randomUUID()
 await call(owner,"save_template($1,$2,null,'admission_reminder','en','marketing',$3,$4)",[w,template,'Hello {{name}}, admissions for {{course}} are open. Shall we call you?',JSON.stringify({name:'Mira',course:'BBA'})])
 await call(owner,'submit_template($1,$2,0)',[w,template]);await db.query('select crm_fake.review_templates()')
 for(const [name,text] of [['Office hours','Hello {{name}}, our office is open from 9 am to 6 pm, Monday to Saturday.'],['Fees','Hello {{name}}, I will share the fee details with you now.']])await call(manager,'save_saved_reply($1,$2,null,$3,$4)',[w,randomUUID(),name,text])
 await db.query("select crm_fake.practice_file($1,t.id,$2,'marksheet.pdf','Here is my marksheet') from crm_fake.threads t join public.leads l on l.tenant_id=t.tenant_id and l.id=t.lead_id where l.name='Mira Example'",[w,samplePdf()])
}
// One page that says it is an example.
function samplePdf(){
 const text='BT /F1 20 Tf 60 720 Td (Example marksheet. Made-up data.) Tj ET',parts=['<</Type/Catalog/Pages 2 0 R>>','<</Type/Pages/Kids[3 0 R]/Count 1>>','<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',`<</Length ${text.length}>>stream\n${text}\nendstream`,'<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
 let out='%PDF-1.4\n';const at=parts.map((p,i)=>{const n=out.length;out+=`${i+1} 0 obj${p}endobj\n`;return n}),end=out.length
 out+=`xref\n0 6\n0000000000 65535 f \n${at.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${end}\n%%EOF`
 return Buffer.from(out).toString('base64')
}

if(import.meta.main){
 process.env.VITE_SUPABASE_PUBLISHABLE_KEY='local-demo-only'
 const phone=process.argv.includes('--phone')?home():[]
 await showcase(await startDemo({phone}))
 const {createServer}=await import('vite')
 const web=await createServer({root:'web',server:{host:'127.0.0.1',port:5173,strictPort:true}})
 await web.listen()
 if(phone.length)console.log(`\nPhone test: anyone on this Wi-Fi can open the demo while it runs. In the test app, type ${phone.join(' or ')}.\nDownload the app on the phone from http://${phone[0]}:54321/app`)
 else if(process.argv.includes('--phone'))console.log('\nNo home network found, so phones cannot connect.')
 console.log(`\nOpen http://127.0.0.1:5173\nSign in as ${Object.values(people).join(', ')}. Type anything as the password.\nMade-up data only. Everything resets when you stop with Ctrl+C.\n`)
}
