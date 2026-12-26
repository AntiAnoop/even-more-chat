import {starter} from '../shared/crm.ts'
import {packOf} from '../shared/packs.ts'
import {addDays,dayIn} from '../shared/visit.ts'
import {randomUUID} from 'node:crypto'
import type {PGlite,Transaction} from '@electric-sql/pglite'
import {simulatorRound,tidy} from './automation.ts'
import {showAds} from './show-ads.ts'
import {showShop} from './show-shop.ts'
import {showAssistant} from './show-assistant.ts'

// Signed-in demo without Docker. It runs the real migrations in memory and
// imitates only the Supabase calls this app makes. It is NOT an auth server:
// any password works, so it holds made-up data only and answers this computer alone,
// unless it is started with --phone.
export const people={owner:'owner@demo.test',manager:'manager@demo.test',agent:'agent@demo.test',analyst:'analyst@demo.test',operator:'operator@demo.test'}
// Owners of the made-up workspaces that wait for the operator.
export const applicants={sunrise:'sunrise@demo.test',lotus:'lotus@demo.test'}
const ident=/^[a-z_]+$/

export type DemoDb=Pick<PGlite,'query'|'exec'|'transaction'|'close'>
export async function buildDemo(db:DemoDb,migrations:string[]){
 const ids=Object.fromEntries([...Object.values(people),...Object.values(applicants)].map(email=>[email,randomUUID()])) as Record<string,string>
 await db.exec(`create role authenticated;create role anon;create schema auth;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
 create function auth.jwt() returns jsonb language sql stable as $$select '{"aal":"aal2"}'::jsonb$$;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
 grant usage on schema auth to authenticated;`)
 for(const [email,id] of Object.entries(ids))await db.query('insert into auth.users values($1,$2,now())',[id,email])
 for(const sql of migrations)await db.exec(sql)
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
export async function operatorDemo({db,ids,call}:Awaited<ReturnType<typeof buildDemo>>){
 await db.query('insert into crm_fake.operators(user_id) values($1)',[ids[people.operator]])
 const waiting:string[]=[]
 for(const [who,name,leads] of [[applicants.sunrise,'Sunrise Tuition',['Tara Example','Dev Example']],[applicants.lotus,'Lotus Dental',[]]] as const){
   const w=await call(who,'create_workspace($1)',[name])
   for(const lead of leads)await call(who,'capture_lead($1,$2,$3,null,null,null)',[w,randomUUID(),lead])
   await call(who,'request_activation($1)',[w]);waiting.push(w)
 }
 return waiting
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

// Answers one request of the app, whatever carried it: a local web server, or a message inside the phone.
export type Asked={method:string,url:string,token:string,body:Record<string,unknown>}
export function responder(demo:Awaited<ReturnType<typeof buildDemo>>){
 const sessions=new Map<string,string>(),resume=new Map<string,string>()
 const account=(email:string)=>({id:demo.ids[email],email,email_confirmed_at:new Date().toISOString(),aud:'authenticated',app_metadata:{},user_metadata:{}})
 return async({url:asked,token,body}:Asked):Promise<{status:number,value:unknown}>=>{
   const send=(status:number,value:unknown)=>({status,value}),url=new URL(asked,'http://127.0.0.1'),path=url.pathname
   try{
     if(path==='/auth/v1/token'){
       const again=url.searchParams.get('grant_type')==='refresh_token',saved=String(body.refresh_token??'')
       const email=again?resume.get(saved)??'':String(body.email??'').toLowerCase()
       // Known only until the demo restarts. The app then asks to sign in again, as with a real server.
       if(again&&!email)return send(400,{code:400,error_code:'refresh_token_not_found',msg:'Sign in again'})
       if(!(email in demo.ids))return send(400,{code:'invalid_credentials',msg:'Unknown demo account'})
       const made=randomUUID(),next=randomUUID();sessions.set(made,email);resume.delete(saved);resume.set(next,email)
       return send(200,{access_token:made,refresh_token:next,token_type:'bearer',expires_in:43200,user:account(email)})
     }
     if(['/auth/v1/recover','/auth/v1/verify'].includes(path))return send(422,{code:422,error_code:'demo_only',msg:'Not available in the demo'})
     const email=sessions.get(token)
     if(path==='/auth/v1/logout'){sessions.delete(token);return send(200,{})}
     if(!email)return send(401,{code:'401',message:'Sign in again'})
     if(path==='/auth/v1/user')return send(200,account(email))
     const name=path.split('/').at(-1)??''
     if(path.startsWith('/rest/v1/'))return send(200,await demo.as(demo.ids[email],tx=>path.startsWith('/rest/v1/rpc/')?rpc(tx,name,body):table(tx,name,url)))
     return send(404,{code:'404',message:'Not part of the demo'})
   }catch(error){
     const code=error instanceof Object&&'code' in error?String(error.code):'DEMO'
     return send(code==='42501'?403:400,{code,message:error instanceof Error?error.message:'Failed'})
   }
 }
}
// Workers of the practice mode: replies, campaigns, automations and clean-up.
export function keepWorking(db:DemoDb,every:number){
 const timer=setInterval(()=>{void simulatorRound(db).then(()=>tidy(db)).catch(()=>console.error('Simulator failed'))},every)
 return ()=>clearInterval(timer)
}

// Only for `npm run demo`: enough made-up data to try every page at once. Tests start from the plain workspace.
export async function showcase(demo:Awaited<ReturnType<typeof buildDemo>>){
 const {db,call,workspace:w}=demo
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
 await showAds(demo);await showShop(demo);await showAssistant(demo)
}
// Also only for `npm run demo` and the phone demo: one more workspace for each kind of business that has a finished pack.
export async function samples(demo:Awaited<ReturnType<typeof buildDemo>>){
 const {call,workspace,db,ids}=demo,{owner}=people
 await call(owner,"save_business($1,0,'education','College')",[workspace])
 await call(owner,'save_sections($1,$2,$3)',[workspace,(await call<{version:number}>(owner,'workspace_setup($1)',[workspace])).version,JSON.stringify([{key:'courses',shown:true},{key:'applications',shown:true},{key:'visits',shown:true},{key:'payments',shown:true}])])
 await call(owner,"save_calendar($1,array[1,2,3,4,5,6],540,1080,30,24,'Main campus')",[workspace])
 await call(owner,"save_pay_setup($1,null,'Demo Academy','demoacademy@practice',true)",[workspace])
 // New leads who ask for BBA or B.Com go to the agent by themselves.
 const setup=()=>call<{version:number,fields:{id:string,label:string}[]}>(owner,'crm_config($1)',[workspace]),now=await setup()
 await call(owner,'save_fields($1,$2,$3)',[workspace,now.version,JSON.stringify([...now.fields,{label:'Course',kind:'text',options:[]}])])
 const course=(await setup()).fields.find(f=>f.label==='Course')!
 await call(owner,"save_lead_giving($1,null,true,'nobody',$2)",[workspace,JSON.stringify([{field:course.id,words:['BBA','B.Com'],people:[ids[people.agent]]}])])
 const from=(n:number)=>addDays(dayIn('Asia/Kolkata'),n)
 for(const [who,meeting,ahead,nth,note] of [['Mira Example','call',1,2,'Asked about hostel and fees'],['Arjun Example','visit',2,6,'Comes with a parent']] as const){
   const lead=await call(owner,'(select id from leads where tenant_id=$1 and name=$2)',[workspace,who]);let times:{at:string,host:string}[]=[]
   for(let day=ahead;!times.length;day++)times=await call(owner,'free_times($1,$2,$3,null)',[workspace,lead,from(day)])
   await call(owner,"book_meeting($1,$2,$3,$4,null,'Main campus',$5,$6,30,$7)",[workspace,randomUUID(),lead,meeting,times[nth].host,times[nth].at,note])
 }
 for(const [title,fee,facts,batches] of [
  ['BBA',18000000,{mode:'class',length:'3 years',who:'12th pass with 50%',about:'Business, accounts and an internship in the last year.',application_fee:50000,papers:['12th marksheet','Photo','Aadhaar copy']},[['Main intake',{starts_on:from(45),timing:'Mon to Fri, 9 am to 2 pm',seats:60,last_on:from(20)}],['Early intake',{starts_on:from(-10),seats:40,last_on:from(-25)}]]],
  ['Spoken English',650000,{mode:'both',length:'3 months',who:'Anyone above 15'},[['Morning',{starts_on:from(7),timing:'Mon, Wed, Fri, 7 to 8 am',seats:25}]]]] as const){
   const course=randomUUID();await call(owner,'save_course($1,$2,null,$3,$4,$5)',[workspace,course,title,fee,JSON.stringify(facts)])
   const ids=batches.map(()=>randomUUID());for(const [i,[name,b]] of batches.entries())await call(owner,'save_batch($1,$2,$3,null,$4,$5)',[workspace,course,ids[i],name,JSON.stringify(b)])
   if(title==='BBA')for(const [who,student,parent,phone,states] of [['Mira Example','Mira Example','Meera Example','+919811100001',['documents']],['Arjun Example','Kabir Example','Arjun Example',null,['documents','offered']]] as const){
     const id=randomUUID(),lead=await call(owner,'(select id from leads where tenant_id=$1 and name=$2)',[workspace,who]);await call(owner,'save_application($1,$2,null,$3,$4,$5,$6,$7,$8)',[workspace,id,lead,course,ids[0],student,parent,phone])
     for(const [n,state] of states.entries())await call(owner,'move_application($1,$2,$3,$4)',[workspace,id,n,state])
     await call(owner,"mark_paper($1,$2,$3,'Photo',true)",[workspace,id,states.length])
     if(who==='Mira Example')await call(owner,'add_fees($1,$2,$3)',[workspace,id,JSON.stringify([['Application fee',100000,0],['Course fee 1 of 2',9000000,30],['Course fee 2 of 2',9000000,60]].map(([title,amount,ahead])=>({id:randomUUID(),title,amount,due_on:from(Number(ahead))})))])
   }
 }
 // The list is in order of names, and Demo Academy stays the first: the tests and new visitors open that one.
 for(const [id,type,name,leads] of [['realestate','Builder','Green Park Homes',[['Arjun Example','Visit planned'],['Neha Example','Negotiation']]],['d2c','Boutique','Kurta House',[['Mira Example','Interested'],['Tara Example','Ordered']]],['general',null,'My small business',[['Dev Example','New']]],['clinic','Clinic','Smile Care Clinic',[['Sana Example','Appointment booked'],['Kabir Example','Enquiry']]],['salon','Gym','Glow Fitness and Spa',[['Riya Example','Member'],['Aman Example','Member'],['Zoya Example','Trial or first visit']]],['travel','Tour operator','Happy Trails Travel',[['Ishan Example','Quote sent'],['Meher Example','Booked']]],['events','Event planner','Shubh Weddings',[['Anita Example','Date held'],['Rohan Example','Booked']]],['auto','Car dealer','Speedway Motors',[['Vikram Example','Quote sent'],['Pooja Example','Enquiry']]],['finance','Loan agent','SafeStep Finance',[['Harish Example','Submitted'],['Leela Example','Documents pending']]],['wholesale','Distributor','Bharat Steel Traders',[['Omkar Example','Ordered'],['Pooja Example','Quote sent'],['Wasim Example','Negotiation']]],['food','Restaurant','Spice Garden Kitchen',[['Farah Example','Ordered'],['Nikhil Example','Enquiry']]],['services','Repair','QuickFix Home Services',[['Ritu Example','Site check'],['Kabir Example','Work started']]]] as const){
   const pack=packOf(id)!,w=await call(owner,'start_business($1,$2,$3,$4,$5,$6,$7)',[name,id,type,JSON.stringify(starter(pack.name)),JSON.stringify(pack.fields),pack.starts,'Asia/Kolkata'])
   for(const [i,[who,stage]] of leads.entries()){
     await call(owner,'capture_lead($1,$2,$3,$4,$5,null)',[w,randomUUID(),who,'+91981110000'+(i+1),'Website'])
     if(stage===pack.stages[0][0])continue
     const lead=await call<{id:string,version:number}>(owner,"(select jsonb_build_object('id',id,'version',version) from leads where tenant_id=$1 and name=$2)",[w,who])
     await call(owner,'move_lead($1,$2,$3,$4)',[w,lead.id,lead.version,stage])
   }
   if(pack.starts.includes('properties')){
     // Two towers, some of it taken, so that every colour of the grid shows.
     const project=randomUUID(),plan=[{type:'2 BHK',size:950,facing:'East',price:650000000},{type:'2 BHK',size:980,facing:'West',price:670000000},{type:'3 BHK',size:1400,facing:'East',price:910000000}]
     await call(owner,'save_project($1,$2,null,$3,$4,$5,$6,$7,null)',[w,project,'Green Park Phase 1','Baner, Pune','12 Sample Road, Baner, Pune','https://example.com/map','https://example.com/green-park.pdf'])
     for(const [tower,last] of [['A',6],['B',4]] as const)await call(owner,'add_units($1,$2,$3,1,$4,$5,5000000)',[w,project,tower,last,JSON.stringify(plan)])
     const homes=(await call<{units:{id:string}[]}>(owner,'get_project($1,$2)',[w,project])).units,who=async(name:string)=>call<string>(owner,'(select id from leads where tenant_id=$1 and name=$2)',[w,name])
     for(const [n,state,name] of [[1,'hold','Arjun Example'],[5,'booked','Neha Example'],[0,'sold',null],[2,'sold',null],[7,'sold',null]] as const)await call(owner,'mark_unit($1,$2,0,$3,$4,$5)',[w,homes[n].id,state,name&&await who(name),state==='hold'?48:null])
     // One plan in every state: paid, part paid and overdue, and still to come.
     if(pack.starts.includes('payments')){
       const lead=await who('Neha Example'),day=(n:number)=>addDays(dayIn('Asia/Kolkata'),n),plan=[['Booking amount',91000000,-30],['Agreement',91000000,-3],['Foundation done',182000000,60]].map(([title,amount,n])=>({id:randomUUID(),title,amount,due_on:day(n as number)}))
       await call(owner,'save_pay_setup($1,null,$2,$3,true)',[w,name,'greenpark@practice']);await call(owner,'add_dues($1,$2,null,$3)',[w,lead,JSON.stringify(plan)])
       for(const [n,amount,ref] of [[0,91000000,'512345678901'],[1,40000000,'512345678902']] as const)await call(owner,"record_payment($1,$2,$3,$4,'upi',$5,$6,false)",[w,randomUUID(),plan[n].id,amount,ref,day(-3)])
     }
     if(pack.starts.includes('offers')){
       const day=(n:number)=>addDays(dayIn('Asia/Kolkata'),n)
       for(const [title,details,from,to,at] of [['New Year offer','No floor rise charge on 2 BHK flats.\nModular kitchen included.',0,14,project],['Launch offer: Phase 2','Special price for the first 20 bookings.',20,50,null]] as const)await call(owner,'save_offer($1,$2,null,$3,$4,$5,$6,$7)',[w,randomUUID(),title,details,day(from),day(to),at])
     }
     // Two past visits, so the report has something to count. Straight into the table: nobody can book a visit in the past.
     if(pack.starts.includes('visits'))for(const [days,name] of [[5,'Arjun Example'],[4,'Neha Example']] as const)
       await db.query("insert into crm_fake.visits(tenant_id,id,lead_id,item_id,place,host,starts,ends,state,created_by) select $1,gen_random_uuid(),$2,$3,'Green Park Phase 1',$4,t,t+interval '1 hour','done',$4 from (select date_trunc('hour',now())-make_interval(days=>$5) t) x",[w,await who(name),project,ids[owner],days])
     // Tomorrow or later, at times that are free.
     if(pack.starts.includes('visits'))for(const [days,n,name,at,place,note] of [[1,2,'Arjun Example',project,null,'Wants to see a 2 BHK'],[2,6,'Neha Example',null,'Our office',''],[4,0,'Arjun Example',null,'Sample flat, Baner','']] as const){
       const lead=await who(name),host=(await call<{id:string}[]>(owner,'visit_hosts($1,$2)',[w,lead]))[0].id,times=await call<(string|Date)[]>(owner,'visit_slots($1,$2,$3,$4,null)',[w,lead,host,addDays(dayIn('Asia/Kolkata'),days)])
       await call(owner,'book_visit($1,$2,$3,$4,$5,$6,$7,60,$8)',[w,randomUUID(),lead,at,place,host,new Date(times[n]).toISOString(),note])
     }
   }
   if(id==='clinic'){
     // Two doctors with their own timings, and an appointment tomorrow or on the next working day.
     const consult=randomUUID(),teeth=randomUUID(),meera=randomUUID(),every=[1,2,3,4,5,6]
     await call(owner,'save_calendar($1,$2,600,1080,30,24,$3)',[w,every,'12 Sample Road, Pune']);await call(owner,"save_map($1,'https://example.com/clinic-map')",[w])
     for(const [service,title,fee,facts] of [[consult,'Consultation',50000,{again_fee:30000,minutes:15,bring:'Old reports'}],[teeth,'Teeth cleaning',150000,{minutes:45}]] as const)await call(owner,'save_service($1,$2,null,$3,$4,$5)',[w,service,title,fee,JSON.stringify(facts)])
     for(const [person,title,facts,hours,does] of [[meera,'Dr. Meera Example',{skill:'Child specialist',languages:'Hindi, English'},[[600,780],[1020,1200]],[consult]],[randomUUID(),'Dr. Rohan Example',{skill:'Dentist',languages:'Hindi, Marathi'},[[660,900]],[consult,teeth]]] as const)
       await call(owner,"save_person($1,$2,null,$3,$4,$5,'[]',$6)",[w,person,title,JSON.stringify(facts),JSON.stringify(every.flatMap(day=>hours.map(([opens,closes])=>({day,opens,closes})))),does])
     const lead=await call<string>(owner,'(select id from leads where tenant_id=$1 and name=$2)',[w,'Sana Example'])
     for(const ahead of [1,2]){const [,,slot]=await call<{at:string}[]>(owner,'free_appointments($1,$2,$3,$4,$5,null)',[w,lead,consult,meera,addDays(dayIn('Asia/Kolkata'),ahead)]);if(slot){await call(owner,"book_appointment($1,$2,$3,$4,$5,$6,false,'')",[w,randomUUID(),lead,consult,meera,slot.at]);break}}
   }
   if(id==='salon'){
     // One membership that ends this week, one that ended, and one that just began.
     const three=randomUUID(),year=randomUUID(),cut=randomUUID(),every=[1,2,3,4,5,6],today=dayIn('Asia/Kolkata')
     for(const [plan,title,price,months] of [[three,'Gym 3 months',450000,3],[year,'Gym yearly',1500000,12]] as const)await call(owner,"save_plan($1,$2,null,$3,$4,$5,'')",[w,plan,title,price,months])
     await call(owner,'save_calendar($1,$2,600,1200,30,24,$3)',[w,every,'8 Sample Road, Pune']);await call(owner,"save_service($1,$2,null,'Haircut',60000,$3)",[w,cut,JSON.stringify({minutes:45})])
     await call(owner,"save_person($1,$2,null,'Priya Example',$3,$4,'[]',$5)",[w,randomUUID(),JSON.stringify({skill:'Hair and spa'}),JSON.stringify(every.map(day=>({day,opens:600,closes:1200}))),[cut]])
     for(const [who,plan,days] of [['Riya Example',three,-87],['Aman Example',three,-100],['Zoya Example',year,0]] as const)await call(owner,'start_pass($1,$2,$3,$4,null,$5)',[w,randomUUID(),await call<string>(owner,'(select id from leads where tenant_id=$1 and name=$2)',[w,who]),plan,addDays(today,days)])
   }
   if(id==='travel'){
     const room=randomUUID(),now=dayIn('Asia/Kolkata');await call(owner,"save_room($1,$2,null,'Sea view double',4,3,450000,'Balcony and breakfast',$3)",[w,room,JSON.stringify([{name:'Holiday season',from:addDays(now,20),to:addDays(now,35),price:720000}])]);await call(owner,"save_room($1,$2,null,'Garden single',6,1,220000,null,'[]')",[w,randomUUID()])
     await call(owner,"save_stay($1,$2,null,(select id from leads where tenant_id=$1 and name='Meher Example'),$3,$4,$5,1,2,null,900000,'Late arrival')",[w,randomUUID(),room,now,addDays(now,2)])
   }
   if(id==='travel')for(const [title,price,facts,plan] of [['Goa long weekend',1450000,{per:'person',days:4,place:'Goa',included:'Hotel with breakfast, airport taxi',excluded:'Flights, lunch and dinner'},['Arrive and rest by the beach','Old Goa and river cruise','Free day','Fly home']],['Manali family trip',5200000,{per:'group',days:5,place:'Manali',included:'Hotel, private car for 4 people'},[]]] as const)
     await call(owner,'save_package($1,$2,null,$3,$4,$5,$6)',[w,randomUUID(),title,price,JSON.stringify(facts),JSON.stringify(plan)])
   if(id==='travel'){
     // One quote that waits for an answer, and one that was accepted.
     for(const [who,title,lines,days,to] of [['Ishan Example','Goa trip, 4 days',[{name:'Hotel, 3 nights',quantity:3,price:400000},{name:'Airport taxi',quantity:2,price:120000}],['Arrive and rest by the beach','Old Goa and river cruise','Free day','Fly home'],'sent'],['Meher Example','Manali family trip',[{name:'Hotel, 4 nights',quantity:4,price:350000},{name:'Private car',quantity:1,price:1200000}],[],'accepted']] as const){
       const quote=randomUUID();await call(owner,"save_quote($1,$2,null,$3,$4,$5,0,'Breakfast included. Flights not included.',$6,$7,$8)",[w,quote,await call<string>(owner,'(select id from leads where tenant_id=$1 and name=$2)',[w,who]),title,JSON.stringify(lines),JSON.stringify(days),addDays(dayIn('Asia/Kolkata'),7),lines.reduce((n,l)=>n+l.quantity*l.price,0)])
       await call(owner,"decide_quote($1,$2,0,'sent',null)",[w,quote]);if(to==='accepted'){
         await call(owner,"decide_quote($1,$2,1,'accepted',null)",[w,quote]);const now=dayIn('Asia/Kolkata')
         await call(owner,"save_booking($1,$2,null,(select id from leads where tenant_id=$1 and name='Meher Example'),$3,'Manali',$4,$5,4,$6,null,'')",[w,randomUUID(),title,addDays(now,12),addDays(now,16),quote])
       }
     }
   }
   if(id==='events'){
     // One date on hold while the family thinks, and one that is booked on an accepted quote.
     const now=dayIn('Asia/Kolkata');await call(owner,"save_package($1,$2,null,'Wedding decor, silver',18000000,'{\"per\":\"group\",\"days\":1,\"included\":\"Stage, flowers, lights\"}','[]')",[w,randomUUID()])
     for(const [who,title,place,price,n,to] of [['Anita Example','Mehta wedding','Jaipur',45000000,20,'sent'],['Rohan Example','Company annual day','Pune',18000000,9,'accepted']] as const){
       const lead=await call<string>(owner,'(select id from leads where tenant_id=$1 and name=$2)',[w,who]),quote=randomUUID();await call(owner,"save_quote($1,$2,null,$3,$4,$5,0,'','[]',$6,$7,$8)",[w,quote,lead,title,JSON.stringify([{name:'Planning and decor',quantity:1,price}]),addDays(now,7),price,place])
       await call(owner,"decide_quote($1,$2,0,'sent',null)",[w,quote]);if(to==='accepted')await call(owner,"decide_quote($1,$2,1,'accepted',null)",[w,quote])
       await call(owner,'save_booking($1,$2,null,$3,$4,$5,$6,$6,$7,$8,$9,null)',[w,randomUUID(),lead,title,place,addDays(now,n),300,quote,to==='accepted'?null:72])
     }
   }
   if(id==='auto'){
     // Two cars, one accepted quote after a test drive, a test drive today and a service tomorrow.
     const now=dayIn('Asia/Kolkata'),who=(name:string)=>call<string>(owner,'(select id from leads where tenant_id=$1 and name=$2)',[w,name]),vikram=await who('Vikram Example'),pooja=await who('Pooja Example'),cars:string[]=[]
     const parts=(show:number,tax:number,cover:number)=>[{name:'Ex-showroom price',quantity:1,price:show},{name:'Road tax',quantity:1,price:tax},{name:'Insurance cover',quantity:1,price:cover}]
     for(const [name,variant,colours,price] of [['City Hatch','VX petrol','Red, white, blue',parts(72000000,7200000,3500000)],['Family SUV','Diesel automatic','Black, silver',parts(145000000,17400000,6200000)]] as const){const car=randomUUID();cars.push(car);await call(owner,'save_vehicle($1,$2,null,$3,$4,$5,1)',[w,car,name,JSON.stringify({variant,colours}),JSON.stringify(price)])}
     for(const [lead,kind,car,day,from,till,address] of [[vikram,'drive',cars[0],now,'11:00','12:00',null],[pooja,'drive',cars[1],now,'16:00','17:00',null],[pooja,'service',null,addDays(now,1),'10:00','12:00','Flat 4, Example Heights']] as const){
       const drive=randomUUID();await call(owner,'save_drive($1,$2,null,$3,$4,$5,$6,(select user_id from memberships where tenant_id=$1 and role=$7 limit 1),$8,$9,$10,$11,$12,null)',[w,drive,lead,kind,car,car?null:'Old hatchback, MH 12 EX 0000','owner',day,from,till,!!address,address]);if(lead===vikram)await call(owner,"move_drive($1,$2,0,'done')",[w,drive])
     }
     const quote=randomUUID();await call(owner,"save_quote($1,$2,null,$3,'City Hatch VX petrol',$4,0,'Delivery in 3 weeks.','[]',$5,82700000)",[w,quote,vikram,JSON.stringify(parts(72000000,7200000,3500000)),addDays(now,7)]);await call(owner,"decide_quote($1,$2,0,'sent',null)",[w,quote]);await call(owner,"decide_quote($1,$2,1,'accepted',null)",[w,quote])
   }
   if(id==='services'){
     // A first look today, work from an accepted quote tomorrow, and one that is late.
     const now=dayIn('Asia/Kolkata'),who=(name:string)=>call<string>(owner,'(select id from leads where tenant_id=$1 and name=$2)',[w,name]),quote=randomUUID(),kabir=await who('Kabir Example'),ritu=await who('Ritu Example')
     await call(owner,"save_quote($1,$2,null,$3,'AC service, 2 units','[{\"name\":\"Deep cleaning\",\"quantity\":2,\"price\":89900},{\"name\":\"Gas refill\",\"quantity\":1,\"price\":250000}]',0,'30 days warranty on the work.','[]',$4,429800)",[w,quote,kabir,addDays(now,7)]);await call(owner,"decide_quote($1,$2,0,'sent',null)",[w,quote]);await call(owner,"decide_quote($1,$2,1,'accepted',null)",[w,quote])
     for(const [lead,kind,title,area,address,day,from,till,own] of [[ritu,'check','See the kitchen leak','Kothrud','Flat 4, Example Heights',now,'16:00','18:00',true],[kabir,'work','AC service, 2 units','Baner','Bungalow 9, Example Lane',addDays(now,1),'10:00','12:00',true],[ritu,'work','Fan repair','Kothrud','Flat 4, Example Heights',addDays(now,-1),'12:00','14:00',false]] as const)
       await call(owner,'save_job($1,$2,null,$3,$4,$5,$6,$7,(select user_id from memberships where tenant_id=$1 and role=$8 and $9::boolean limit 1),$10,$11,$12,$13,null)',[w,randomUUID(),lead,kind,title,area,address,'owner',own,day,from,till,lead===kabir?quote:null])
   }
   if(id==='general'){
     // A section the owner built: one entry on each step.
     const section=randomUUID(),steps=['New','Checking','Solved'].map((name,i)=>({id:randomUUID(),name,done:i===2})),what=randomUUID(),by=randomUUID(),dev=(await call<string>(owner,'(select id from leads where tenant_id=$1 and name=$2)',[w,'Dev Example']))
     await call(owner,"save_own_section($1,$2,null,'Complaints','note',$3,$4,false)",[w,section,JSON.stringify([{id:what,label:'What happened?',kind:'text',options:[]},{id:by,label:'Answer by',kind:'date',options:[]}]),JSON.stringify(steps)])
     for(const [n,title,words,lead] of [[0,'Late delivery','Parcel came 4 days late',dev],[1,'Wrong size sent','Ordered M, got L',null],[2,'Bill copy needed','Sent by email',null]] as const)await call(owner,'save_record($1,$2,$3,null,$4,$5,$6,$7)',[w,section,randomUUID(),lead,title,steps[n].id,JSON.stringify({[what]:words,[by]:addDays(dayIn('Asia/Kolkata'),n+1)})])
   }
   if(id==='finance'){
     // Plans of three made-up companies, one loan at two of them, one that waits for papers, and policies that end soon and later.
     const now=dayIn('Asia/Kolkata'),who=(name:string)=>call<string>(owner,'(select id from leads where tenant_id=$1 and name=$2)',[w,name]),harish=await who('Harish Example'),leela=await who('Leela Example'),plans:string[]=[],slips=['Salary slips, 3 months','Bank statement, 6 months','Address proof']
     for(const [name,company,price,papers] of [['Home loan','Example Bank',0,slips],['Health cover','Sample Insurance',1850000,['Age proof','Health form']],['Car cover','Sample Insurance',920000,['Old policy copy']]] as const){const plan=randomUUID();plans.push(plan);await call(owner,"save_plan($1,$2,null,$3,$4,12,'',$5)",[w,plan,name,price,JSON.stringify({company,papers})])}
     const loan=randomUUID(),cover=randomUUID();await call(owner,"save_filing($1,$2,null,$3,'Home loan',350000000,$4,'')",[w,loan,harish,JSON.stringify(slips)]);for(const [n,paper] of slips.entries())await call(owner,'tick_filing($1,$2,$3,$4,true)',[w,loan,n,paper])
     for(const [n,company,state,ref] of [[3,'Example Bank','approved','HL-1001'],[4,'Practice Housing Finance','sent',null]] as const)await call(owner,"save_try($1,$2,$3,$4,$5,'Home loan',$6,$7)",[w,loan,n,randomUUID(),company,state,ref])
     await call(owner,"save_filing($1,$2,null,$3,'Health cover',50000000,$4,'')",[w,cover,leela,JSON.stringify(['Age proof','Health form'])]);await call(owner,"tick_filing($1,$2,0,'Age proof',true)",[w,cover])
     for(const [lead,plan,back,price,number] of [[harish,plans[2],353,920000,'CAR-0001'],[leela,plans[1],240,1790000,'HLT-0002']] as const)await call(owner,'start_pass($1,$2,$3,$4,null,$5,$6,$7)',[w,randomUUID(),lead,plan,addDays(now,-back),price,number])
   }
   if(id==='wholesale'){
     // Two companies, one with two contacts, prices that fall with the number, an order that left in part and a bill that is late.
     const now=dayIn('Asia/Kolkata'),who=(name:string)=>call<string>(owner,'(select id from leads where tenant_id=$1 and name=$2)',[w,name]),omkar=await who('Omkar Example'),pooja=await who('Pooja Example'),wasim=await who('Wasim Example'),goods:string[]=[]
     for(const [name,code,price,pack,minimum,tiers,stock] of [['Steel bottle, 1 litre','SB-1',24000,'Box of 24',48,[[240,22000],[960,20500]],3000],['Lunch box, 3 parts','LB-3',31000,'Box of 12',24,[[120,29000]],800],['Water jug, 2 litre','WJ-2',42000,'Box of 6',12,[],null]] as const){const id=randomUUID();goods.push(id);await call(owner,"save_product($1,$2,null,$3,$4,'',$5,null,$6,null,true,null,false,'keep',$7)",[w,id,name,code,price,stock,JSON.stringify({pack,minimum,tiers:tiers.map(([from,cost])=>({from,price:cost}))})])}
     const shops=[randomUUID(),randomUUID()];for(const [n,name,area] of [[0,'Omkar Stores','Pune'],[1,'City Home Needs','Nashik']] as const)await call(owner,"save_dealer($1,$2,null,$3,$4,'')",[w,shops[n],name,area])
     for(const [lead,n,part] of [[omkar,0,'owner'],[wasim,0,'accounts'],[pooja,1,'buyer']] as const)await call(owner,'link_dealer($1,$2,$3,$4)',[w,lead,shops[n],part])
     const order=randomUUID();await call(owner,"save_order($1,$2,$3,null,$4,0,0,'Market Road, Pune','',6708000)",[w,omkar,order,JSON.stringify([{product:goods[0],quantity:240},{product:goods[2],quantity:34}])])
     await call(owner,"move_order($1,$2,0,'confirmed',false)",[w,order]);const lines=(await call<{lines:{id:string}[]}>(owner,'get_order($1,$2)',[w,order])).lines
     await call(owner,"send_part($1,$2,1,$3,$4,'Example Transport','LR-1001',$5)",[w,order,randomUUID(),JSON.stringify([{line:lines[0].id,quantity:144}]),addDays(now,-1)])
     const quote=randomUUID();await call(owner,"save_quote($1,$2,null,$3,'Lunch boxes for schools',$4,0,'Delivery in 7 days','[]',$5,3480000)",[w,quote,pooja,JSON.stringify([{name:'Lunch box, 3 parts',quantity:120,price:29000}]),addDays(now,7)]);await call(owner,"decide_quote($1,$2,0,'sent',null)",[w,quote])
   }
   if(id==='food'){
     // A small menu, one delivery being cooked, one pick-up that is done, a table tonight and one tomorrow.
     const now=dayIn('Asia/Kolkata'),who=(name:string)=>call<string>(owner,'(select id from leads where tenant_id=$1 and name=$2)',[w,name]),farah=await who('Farah Example'),nikhil=await who('Nikhil Example'),dishes:string[]=[]
     for(const [name,mark,price,about] of [['Paneer tikka','veg',28000,'Grilled cottage cheese with mint chutney.'],['Veg biryani','veg',24000,'Served with raita.'],['Masala dosa','veg',14000,'With sambar and two chutneys.'],['Egg curry','egg',19000,''],['Butter chicken','nonveg',36000,'Mild and creamy.'],['Mango lassi','veg',9000,'']] as const){const dish=randomUUID();dishes.push(dish);await call(owner,'save_product($1,$2,null,$3,null,$4,$5,null,null,null,true,null,false,$6)',[w,dish,name,about,price,mark])}
     const order=async(lead:string,items:[number,number][],shipping:number,total:number,address:string,pickup:boolean,states:string[])=>{const id=randomUUID();await call(owner,"save_order($1,$2,$3,null,$4,$5,0,$6,'',$7,null,$8)",[w,lead,id,JSON.stringify(items.map(([n,quantity])=>({product:dishes[n],quantity}))),shipping,address,total,pickup]);for(const [n,state] of states.entries())await call(owner,'move_order($1,$2,$3,$4,true)',[w,id,n,state])}
     await order(nikhil,[[2,2],[5,1]],0,37000,'',true,['confirmed','packed','shipped','delivered']);await order(farah,[[0,1],[4,1],[5,2]],4000,86000,'Flat 7, Example Residency',false,['confirmed','packed'])
     const small=randomUUID(),family=randomUUID();for(const [kind,name,seats,total] of [[small,'Table for two',2,4],[family,'Family table',6,2]] as const)await call(owner,'save_table_kind($1,$2,null,$3,$4,$5)',[w,kind,name,seats,total])
     for(const [lead,kind,guests,day,from,till,note] of [[farah,family,5,now,'20:00','21:30','Birthday, small cake'],[nikhil,small,2,addDays(now,1),'13:00','14:00',null]] as const)await call(owner,'save_table_booking($1,$2,null,$3,$4,1,$5,$6,$7,$8,$9)',[w,randomUUID(),lead,kind,guests,day,from,till,note])
   }
   if(id!=='food'&&id!=='wholesale'&&pack.starts.includes('products'))for(const [item,price] of [['Blue cotton kurta',129900],['Festive saree',349900]] as const){
     if(price===129900)await call(owner,'save_offer($1,$2,null,$3,$4,$5,$6,null,$7)',[w,randomUUID(),'Festive offer','On every kurta and saree.',dayIn('Asia/Kolkata'),addDays(dayIn('Asia/Kolkata'),14),JSON.stringify({code:'FESTIVE10',percent:10,most:50000,minimum:99900,uses:100,once:true})])
     const made=randomUUID();await call(owner,"save_product($1,$2,null,$3,null,'',$4,null,8,null,true,null,false)",[w,made,item,price])
     if(price===129900)await call(owner,'save_choices($1,$2,0,$3)',[w,made,JSON.stringify([['S',4],['M',6],['L',0],['XL',3]].map(([size,stock])=>({size,stock})))])
   }
 }
}
// One page that says it is an example.
function samplePdf(){
 const text='BT /F1 20 Tf 60 720 Td (Example marksheet. Made-up data.) Tj ET',parts=['<</Type/Catalog/Pages 2 0 R>>','<</Type/Pages/Kids[3 0 R]/Count 1>>','<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',`<</Length ${text.length}>>stream\n${text}\nendstream`,'<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
 let out='%PDF-1.4\n';const at=parts.map((p,i)=>{const n=out.length;out+=`${i+1} 0 obj${p}endobj\n`;return n}),end=out.length
 out+=`xref\n0 6\n0000000000 65535 f \n${at.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${end}\n%%EOF`
 return btoa(out)
}
