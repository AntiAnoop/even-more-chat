import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,showcase,people,applicants} from '../server/demo.ts'

// Every function a signed-in person can call is tried with real IDs from a workspace they must not touch.
// New functions are picked up by themselves. An argument with a new name needs a line in `real` below.
const {owner,manager,agent,analyst}=people,stranger=applicants.sunrise
// These belong to the caller alone, or make a new workspace of the caller's own.
const own=['is_operator','owner_step_up','verified_member','operator_queue','decide_workspace','create_workspace','start_workspace','start_business','create_recovery_codes','recovery_codes_left','use_recovery_code','join_workspace','api_add_lead','api_list_leads']
type Fn={name:string,args:string[],types:string[]}
async function setup(){
 const d=await demoDatabase(),{db,ids,call,workspace:w}=d;await showcase(d)
 const one=async(sql:string)=>(await db.query<{v:string}>(sql)).rows[0]?.v
 const mine=await call(stranger,"create_workspace('Stranger')")
 const lead=await one("select id v from public.leads where name='Mira Example'"),thread=await one(`select id v from crm_fake.threads where lead_id='${lead}'`)
 const template=await one('select id v from public.templates'),flow=randomUUID(),campaign=randomUUID(),form=randomUUID(),note=randomUUID()
 await call(owner,"save_workflow($1,$2,null,'Flow',$3)",[w,flow,JSON.stringify({trigger:{type:'inbound'},steps:[{id:'a',type:'message',text:'Hi'}]})]);await call(owner,'publish_workflow($1,$2,0)',[w,flow])
 await call(owner,"save_campaign($1,$2,null,'Offer',$3,null,null,$4)",[w,campaign,template,JSON.stringify({name:{from:'name'},course:{from:'text',text:'MBA'}})])
 await call(owner,"save_ad_form($1,$2,'Form',$3,true,null)",[w,form,ids[agent]]);await call(owner,"create_api_key($1,'Site',array['leads:write'],30)",[w])
 await call(owner,"create_webhook($1,'https://example.com/hook',array['lead.created'])",[w]);await call(agent,"add_conversation_note($1,$2,$3,'Private note')",[w,thread,note])
 await call(agent,"demo_reply($1,$2,gen_random_uuid(),'Queued reply')",[w,thread])
 const entry=randomUUID(),asked=randomUUID(),setup={person:null,cap:50,hours:'any',opens:9,closes:18,notice:null}
 await call(owner,"save_knowledge($1,$2,null,'answer','Private price','Private price: 77 rupees')",[w,entry]);await call(owner,"save_assistant_settings($1,(assistant_page($1)->>'version')::integer,'suggest',$2,null)",[w,JSON.stringify(setup)])
 await call(agent,"ask_assistant($1,$2,$3,'suggest',null,'en',null)",[w,thread,asked])
 const project=randomUUID(),flat="(select id from crm_fake.items where kind='unit' order by position limit 1)"
 await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'properties',shown:true},{key:'payments',shown:true},{key:'offers',shown:true},{key:'courses',shown:true},{key:'applications',shown:true},{key:'people',shown:true},{key:'services',shown:true}])])
 const asked_price=randomUUID(),trip=randomUUID(),tour=randomUUID(),suite=randomUUID(),sleep=randomUUID(),dated=randomUUID(),car=randomUUID(),ride=randomUUID(),gym=randomUUID(),pass=randomUUID();await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'memberships',shown:true},{key:'quotes',shown:true},{key:'jobs',shown:true},{key:'packages',shown:true},{key:'rooms',shown:true},{key:'bookings',shown:true},{key:'vehicles',shown:true},{key:'drives',shown:true},{key:'tables',shown:true},{key:'filings',shown:true},{key:'dealers',shown:true}])]);await call(owner,"save_plan($1,$2,null,'Private plan',100,3,'')",[w,gym]);await call(owner,'start_pass($1,$2,$3,$4,null,$5)',[w,pass,lead,gym,new Date().toISOString().slice(0,10)]);await call(owner,"save_quote($1,$2,null,$3,'Private quote','[{\"name\":\"Work\",\"quantity\":1,\"price\":100}]',0,'','[]',null,100)",[w,asked_price,lead]);await call(owner,"save_job($1,$2,null,$3,'work','Private job',null,'Private road',null,'2026-01-05',null,null,null,'')",[w,trip,lead]);await call(owner,"save_package($1,$2,null,'Private package',100,'{\"per\":\"person\"}','[]')",[w,tour]);await call(owner,"save_room($1,$2,null,'Private room',2,2,100,'','[]')",[w,suite]);await call(owner,"save_stay($1,$2,null,$3,$4,'2099-01-01','2099-01-02',1,1,null,100,'')",[w,sleep,lead,suite]);await call(owner,"save_booking($1,$2,null,$3,'Private booking','Private place','2099-01-01','2099-01-02',2,null,null,'')",[w,dated,lead]);await call(owner,"save_vehicle($1,$2,null,'Private car','{}','[{\"name\":\"Price\",\"quantity\":1,\"price\":100}]',1)",[w,car]);await call(owner,"save_drive($1,$2,null,$3,'drive',$4,null,null,'2099-01-01','10:00','11:00',false,null,'')",[w,ride,lead,car]);const seat=randomUUID(),party_of=randomUUID();await call(owner,"save_table_kind($1,$2,null,'Private table',4,2)",[w,seat]);await call(owner,"save_table_booking($1,$2,null,$3,$4,1,2,'2099-01-01','19:00','20:00','Private guests')",[w,party_of,lead,seat]);const file=randomUUID(),firm=randomUUID();await call(owner,"save_filing($1,$2,null,$3,'Private loan',100,'[\"Private paper\"]','')",[w,file,lead]);await call(owner,"save_try($1,$2,0,$3,'Private bank',null,'sent',null)",[w,file,firm]);const trader=randomUUID();await call(owner,"save_dealer($1,$2,null,'Private traders','Private area','')",[w,trader]);await call(owner,"link_dealer($1,$2,$3,'owner')",[w,lead,trader])
 const specialist=randomUUID(),service=randomUUID();await call(owner,"save_service($1,$2,null,'Private service',100,'{}')",[w,service]);await call(owner,"save_person($1,$2,null,'Private doctor','{}','[]','[]',$3)",[w,specialist,[service]])
 await call(owner,"save_project($1,$2,null,'Private project','Private area',null,null,'https://example.com/private.pdf',null)",[w,project]);await call(owner,"add_units($1,$2,'A',1,2,'[{\"type\":\"2 BHK\",\"price\":100}]',0)",[w,project])
 const unit=await one('select '+flat+' v');await call(agent,"mark_unit($1,$2,0,'hold',$3,5)",[w,unit,lead])
 const section=randomUUID(),record=randomUUID();await call(owner,"save_own_section($1,$2,null,'Private section','note','[]','[]',false)",[w,section]);await call(owner,"save_record($1,$2,$3,null,$4,'Private entry',null,'{}')",[w,section,record,lead])
 const owed=randomUUID(),got=randomUUID();await call(owner,"save_pay_setup($1,null,'Private payee','private@practice',true)",[w]);await call(owner,'add_dues($1,$2,null,$3)',[w,lead,JSON.stringify([{id:owed,title:'Private due',amount:100000,due_on:'2099-01-05'}])])
 await call(owner,"record_payment($1,$2,$3,50000,'upi','PRIVATEREF','2026-01-05',false)",[w,got,owed]);const {id:asking}=await call<{id:string}>(owner,'ask_payment($1,$2)',[w,owed])
 const deal=randomUUID();await call(owner,"save_offer($1,$2,null,'Private offer','Private terms','2026-01-01','2099-01-05',$3)",[w,deal,project])
 const course=randomUUID(),batch=randomUUID();await call(owner,"save_course($1,$2,null,'Private course',100,'{\"papers\":[\"Private paper\"]}')",[w,course]);await call(owner,"save_batch($1,$2,$3,null,'Private batch','{}')",[w,course,batch])
 const application=randomUUID();await call(owner,"save_application($1,$2,null,$3,$4,$5,'Private student','Private parent','+919811199999')",[w,application,lead,course,batch])
 const card=randomUUID(),giftUse=randomUUID(),target=randomUUID(),link=randomUUID();await call(owner,"add_gift_card($1,$2,5000,'Private name','2099-01-05',null)",[w,card]);await call(owner,"use_gift_card($1,$2,$3,1000,'Private bill')",[w,card,giftUse]);await call(owner,"save_scheme($1,$2,null,'Private scheme',100000,'Private prize','2026-01-01','2099-01-05')",[w,target]);await call(owner,"add_chat_link($1,$2,'Private place','Private words')",[w,link])
 const klass=randomUUID();await call(owner,"save_class($1,$2,null,'Private class','Private teacher','{1,2,3,4,5,6,7}',420,60,9)",[w,klass]);
 const shelf=randomUUID();await call(owner,"save_collection($1,$2,null,'Private shelf','{}')",[w,shelf]);
 const office=randomUUID();await call(owner,"save_branch($1,$2,null,'Private branch','Private road','{Private area}','{}')",[w,office]);await call(owner,'set_lead_branch($1,$2,$3)',[w,lead,office])
 const real:Record<string,unknown>={branch:office,branch_name:'Taken over',branch_address:'x',branch_areas:[],branch_people:[],credit_limit:100,add_ons:[{name:'Taken over',price:1}],collection:shelf,picks:[],waits:true,finished:true,video:'https://example.com/taken',class_id:klass,on_day:'2027-06-01',weekdays:[1],opens:420,seats:5,teacher:'Taken over',closed_day:true,came_in:true,here:true,late_minutes:30,card,gift_use:giftUse,scheme:target,goal:100,prize:'Taken over',chat_link:link,link_name:'Taken over',link_words:'Taken over',points:-1,friend_code:'0000000',dealer:trader,dealer_name:'Taken over',contact_part:'buyer',part_id:randomUUID(),carrier:'Taken over',left_on:new Date().toISOString().slice(0,10),trade:null,filing:file,filing_tab:'sent',filing_amount:100,filing_state:'closed',filing_company:'Taken over',purpose:'Taken over',needs:['Taken over'],company_try:firm,plan_name:null,try_state:'approved',about_papers:true,extras:{company:'Taken over',papers:[]},sold_price:100,policy_number:'TAKEN',table_kind:seat,table_booking:party_of,kind_name:'Taken over',kind_seats:4,kind_total:2,table_day:'2099-01-05',table_tab:'coming',table_state:'cancelled',table_count:1,party:2,food:'veg',quote:asked_price,job:trip,package:tour,vehicle:car,drive:ride,model:'Taken over',price_parts:[{name:'Taken over',quantity:1,price:100}],test_cars:1,drive_tab:'coming',drive_day:'2099-01-05',drive_kind:'drive',car_name:null,drive_state:'cancelled',pickup:false,booking:dated,booking_tab:'coming',booking_place:'Taken over',booking_state:'cancelled',first_day:'2099-01-05',last_day:'2099-01-05',people_count:5,month_of:'2099-01-01',per_day:1,quote_place:'Taken over',room:suite,stay:sleep,arrives:'2099-01-05',leaves:'2099-01-06',room_total:1,room_guests:1,night_price:100,seasons:[],room_count:1,guest_count:1,stay_tab:'today',stay_state:'booked',job_kind:'work',job_area:null,job_address:'Taken over',worker:null,job_day:'2099-01-05',from_time:null,till_time:null,for_quote:null,job_tab:'today',only_mine:false,job_state:'on_way',quote_tab:'open',quote_lines:[{name:'Taken over',quantity:1,price:100}],day_plan:[],valid_until:null,decision:'sent',due_parts:[{id:randomUUID(),title:'Taken over',amount:100,due_on:'2099-01-05'}],plan_id:gym,pass_tab:'running',pass,after_pass:null,begins:'2026-12-01',months:3,days_after:30,again:false,specialist,service,called:'Taken over',hours:[],away:[],does:[],back:randomUUID(),outcome:'refund',goods:[{line:randomUUID(),quantity:1}],pickup_on:'2099-01-05',application,paper:'Private paper',got:true,in_state:null,student:'Taken over',parent:null,parent_phone:null,to_state:'offered',course,batch,fee:100,offer:deal,details:'Taken over',starts_on:'2026-01-01',ends_on:'2099-01-05',payee:'Taken over',vpa:'taken@practice',method:'upi',reference:'TAKEN1',received_on:'2026-01-05',extra:false,claimed:true,which:'open',due_on:'2099-01-05',refund:randomUUID(),ask:asking,picture:'iVBORw0KGgo=',project,unit,item:project,what:'brochure',project_name:'Taken over',area:'x',map:null,brochure:null,prices:null,tower_name:'B',first_floor:1,last_floor:2,plan:[{type:'x'}],rise:0,unit_name:'9',facts:{},next_state:'booked',hold_hours:null,unit_type:'',budget:null,entry,topic:'answer',mode:'suggest',setup,brand:{name:'Taken over',about:'',tone:'short',languages:['en'],always:[],never:[]},instead:null,lead,lead_id:lead,keep:lead,thread,chosen:thread,template,campaign,workflow:flow,form,note,
  message:await one('select id v from crm_fake.chat_files'),reply:await one('select id v from public.saved_replies'),deal:await one('select id v from public.deals'),task:await one('select id v from public.tasks'),
  webhook:await one('select id v from crm_fake.webhooks'),key_id:await one('select id v from public.api_keys'),stage:await one('select id v from public.pipeline_stages order by position offset 1'),in_stage:'New',next_stage:'Qualified',
  assignee:ids[agent],agent:ids[agent],target:ids[agent],person:ids[agent],expected:0,search:'',words:'',show:'open',skip:0,amount:50,days:30,typed:'Demo Academy',lead_name:'Taken over',title:'Taken over',label:'Taken over',
  task_title:'Taken over',due:new Date().toISOString(),upto:new Date().toISOString(),seen:'x',done:true,active:false,allowed:true,enabled:false,given:true,proof:'Taken over',tag:'taken',put:true,recipient:'thief@demo.test',
  new_role:'owner',team_name:'taken',pending:false,zone:'Asia/Dubai',result:'won',rupees:1,command:'cancel',change:'pause',meter:'outbound',reason:'Taken over',units:1,was_sent:true,kind:'reply',lead_tags:['taken'],lead_details:{},mapping:{},variables:{name:{from:'name'},course:{from:'text',text:'MBA'}},
  allow:['leads:read'],valid_days:30,address:'https://thief.example.com/x',wanted:['lead.created'],items:[{name:'Taken over',phone:'+919811111111'}],apply:true,graph:{trigger:{type:'inbound'},steps:[{id:'a',type:'message',text:'x'}]},
  versions:{},fields:[],stages:[{name:'Only',outcome:'open'}],data:'iVBORw0KGgo=',caption:'x',template_name:'taken',lang:'en',examples:{},questions:null,permission:{question:'Offers?',answers:['Yes']},said:'yes',message_template:template,text:'x',hour:9,answers:[],tags:[],sample_details:{},ability:'see_all',origin:'Website',
  product:await one('select id v from public.products order by code'),purchase:await one('select id v from public.orders order by number desc'),product_name:'Taken over',code:'TK-1',about:'x',price:100,sale:50,stock:5,link:'https://example.com/x',shown:true,photo:null,clear_photo:false,
  shipping:0,discount:0,agreed:0,courier:'x',tracking:'https://example.com/x',paid:'paid',restock:true,minutes:90,layout:[{key:'ads',shown:false}],business:'d2c',variant:'Taken over'}
 const fns=(await db.query<Fn>(`select p.proname as name,coalesce(p.proargnames[1:p.pronargs],'{}') args,array(select format_type(t,null) from unnest(p.proargtypes) with ordinality u(t,n) order by n) types
  from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind='f' and p.prorettype<>'trigger'::regtype and has_function_privilege('authenticated',p.oid,'execute') order by 1`)).rows.filter(f=>!own.includes(f.name))
 // The same argument name means something else in these.
 const special:Record<string,unknown>={
  ...Object.fromEntries(['save_own_section','show_own_section','delete_own_section','own_records','save_record'].map(f=>[f+'.section',section])),...Object.fromEntries(['save_record','delete_record'].map(f=>[f+'.record',record])),
  'save_table_booking.from_time':'10:00','save_table_booking.till_time':'11:00','free_tables.from_time':'10:00','free_tables.till_time':'11:00','save_drive.from_time':'10:00','save_drive.till_time':'11:00','save_drive.address':null,'save_own_section.icon':'note','save_own_section.steps':[],'save_own_section.private':false,'save_record.details':{},'save_record.title':'Taken over','own_records.skip':0,
  ...Object.fromEntries(['change_due','cancel_due','record_payment','add_refund','ask_payment','claim_payment'].map(f=>[f+'.due',owed])),'record_payment.entry':randomUUID(),'undo_payment.entry':got,'record_payment.amount':100,'add_refund.amount':100,'change_due.amount':100000,
  'add_dues.deal':null,'add_dues.plan':[{id:randomUUID(),title:'Taken over',amount:100,due_on:'2099-01-05'}],
  'save_calendar.days':[1,2,3,4,5],'save_calendar.opens':540,'save_calendar.closes':1020,'save_calendar.minutes':60,'save_calendar.remind_hours':2,'save_calendar.usual_place':'Campus','book_meeting.meeting':'visit',
  'save_visit_setup.days':[1,2,3,4,5],'save_visit_setup.opens':540,'save_visit_setup.closes':1020,'save_visit_setup.minutes':60,'save_visit_setup.remind_hours':2,
  'ask_assistant.kind':'suggest','save_knowledge.words':'Taken over','send_property.item':project,'mark_unit.expected':1,'assistant_result.request':asked,'use_suggestion.request':asked,'settle_question.request':asked,'save_assistant_settings.expected':Number(await one(`select version v from crm_fake.assistant_settings where tenant_id='${w}'`)),
  'save_assistant_brand.expected':Number(await one(`select brand_version v from crm_fake.assistant_settings where tenant_id='${w}'`))}
 const versions:Record<string,number>={}
 for(const [t,k] of [['leads','lead'],['templates','template'],['campaigns','campaign'],['workflows','workflow'],['saved_replies','reply'],['deals','deal'],['tasks','task'],['products','product'],['orders','purchase']])versions[k]=Number(await one(`select version v from public.${t} where id='${real[k]}'`))
 versions.config=Number(await one(`select crm_version v from public.tenants where id='${w}'`));versions.form=Number(await one(`select version v from crm_fake.ad_forms where id='${form}'`))
 const subject=['purchase','product','deal','task','reply','campaign','workflow','template','form','lead','lead_id'],config=['save_pipeline','save_fields']
 const run=(who:string,f:Fn,where:string)=>{
  const key=subject.find(k=>f.args.includes(k)),version=config.includes(f.name)?versions.config:key?versions[key==='lead_id'?'lead':key]:0
  const values=f.args.map((a,i)=>{const v=a==='workspace'||a==='w'?where:f.name+'.'+a in special?special[f.name+'.'+a]:a==='expected'?version:a==='request'?randomUUID():a==='seen'&&f.types[i].startsWith('timestamp')?new Date().toISOString():a in real?real[a]:null;return f.types[i]==='jsonb'&&v!==null?JSON.stringify(v):v})
  return d.as(ids[who],tx=>tx.query<Record<string,unknown>>(`select * from public.${f.name}(${f.types.map((t,i)=>`$${i+1}::${t}`).join(',')})`,values)).then(r=>r.rows,(e:{code:string})=>e.code)
 }
 const tables=(await db.query<{t:string}>("select table_schema||'.'||table_name t from information_schema.columns where column_name='tenant_id' and table_schema in ('public','crm_fake') order by 1")).rows.map(r=>r.t)
 // Fingerprint of everything one workspace holds, table by table.
 const print=async(skip:string[]=[])=>Object.fromEntries((await db.query<{t:string,v:string}>(tables.filter(t=>!skip.includes(t)).map(t=>`select '${t}' t,md5(coalesce(string_agg(x::text,'|' order by x::text),'')) v from ${t} x where tenant_id='${w}'`).join(' union all ')+` union all select 'tenant',md5(x::text) from public.tenants x where id='${w}'`)).rows.map(r=>[r.t,r.v]))
 return {...d,w,mine,fns,run,print,real,special}
}
const empty=(r:unknown)=>Array.isArray(r)?r.every(x=>Object.values(x as object).every(v=>v===null||v===false||JSON.stringify(v)==='[]')):r==='42501'

test('every table is protected and only two functions work without signing in',async()=>{
 const {db}=await demoDatabase()
 try{
 const list=async(sql:string)=>(await db.query<{v:string}>(sql)).rows.map(r=>r.v),ours="('public','crm_fake','crm')"
 assert.deepEqual(await list(`select oid::regclass::text v from pg_class where relkind='r' and relnamespace::regnamespace::text in ${ours} and not relrowsecurity`),[])
 assert.deepEqual(await list(`select oid::regprocedure::text v from pg_proc where prosecdef and pronamespace::regnamespace::text in ${ours} and not coalesce(proconfig::text,'') like '%search_path=%'`),[])
 assert.deepEqual(await list("select proname::text v from pg_proc where pronamespace='public'::regnamespace and has_function_privilege('anon',oid,'execute') order by 1"),['api_add_lead','api_list_leads'])
 assert.deepEqual(await list("select oid::regprocedure::text v from pg_proc where pronamespace::regnamespace::text in ('crm_fake','crm') and (has_function_privilege('authenticated',oid,'execute') or has_function_privilege('anon',oid,'execute'))"),[])
 assert.deepEqual(await list(`select distinct table_name||' '||privilege_type v from information_schema.role_table_grants where grantee in ('authenticated','anon','PUBLIC') and table_schema in ${ours} and (privilege_type<>'SELECT' or grantee<>'authenticated' or table_schema<>'public')`),[])
 }finally{await db.close()}
})
test('another customer cannot read or change a workspace, even with its real IDs',async()=>{
 const {db,w,mine,fns,run,print}=await setup()
 try{
 const before=await print();assert.ok(fns.length>90)
 for(const f of fns.filter(f=>f.args.includes('workspace')||f.args.includes('w')))assert.ok(empty(await run(stranger,f,w)),f.name+' as a stranger')
 assert.deepEqual(await print(),before)
 // Their own workspace, but IDs that belong to someone else.
 for(const f of fns.filter(f=>!['close_workspace','request_activation'].includes(f.name))){
  const text=JSON.stringify(await run(stranger,f,mine));for(const secret of ['Mira','BBA','9800000001','Private note','agent@demo.test','manager@demo.test','Office hours','Queued reply','Private price','Private payee','Private due','PRIVATEREF'])assert.ok(!text.includes(secret),f.name+' shows '+secret)
  assert.deepEqual(await print(),before,f.name+' changed another workspace')
 }
 }finally{await db.close()}
})
test('someone who was removed is refused by every function',async()=>{
 const {db,ids,call,w,fns,run,print}=await setup()
 try{
 await call(owner,'remove_agent($1,$2,false)',[w,ids[agent]]);const before=await print()
 for(const f of fns.filter(f=>f.args.includes('workspace')||f.args.includes('w')))assert.ok(empty(await run(agent,f,w)),f.name+' after removal')
 assert.deepEqual(await print(),before)
 }finally{await db.close()}
})
test('the quick check on lead lists agrees with the careful one, for everyone',async()=>{
 const {db,ids,as,call,w}=await setup()
 try{
 const second=await call(owner,"create_workspace('Second')");await call(owner,"create_lead($1,'Second lead',$2)",[second,ids[owner]]).catch(()=>null)
 await call(owner,"capture_lead($1,gen_random_uuid(),'No agent',null,null,null)",[w])
 const check=async(when:string)=>{for(const who of [owner,manager,agent,analyst,stranger]){
  const slow=(await as(ids[who],async tx=>{const id=ids[who];await tx.exec('reset role');await tx.query("select set_config('app.uid',$1,true)",[id]);return tx.query<{id:string}>('select id from public.leads where public.visible_lead(tenant_id,assigned) order by id')})).rows
  const quick=(await as(ids[who],tx=>tx.query<{id:string}>('select id from public.leads order by id'))).rows
  assert.deepEqual(quick,slow,who+' '+when)
 }return (await as(ids[manager],tx=>tx.query('select id from public.leads'))).rows.length}
 const team=await check('at first');assert.ok(team>0)
 await call(owner,"set_access($1,$2,'agent','south')",[w,ids[agent]]);assert.equal(await check('after the agent changed team'),0)
 await call(owner,"set_access($1,$2,'agent','north')",[w,ids[agent]]);assert.equal(await check('after the agent came back'),team)
 await call(owner,'remove_agent($1,$2,false)',[w,ids[agent]]);await check('after the agent left')
 for(const who of [manager,analyst])await call(owner,"set_right($1,$2,'see_all',true)",[w,ids[who]])
 assert.equal(await check('when a manager and an analyst see every lead'),(await db.query('select from public.leads where tenant_id=$1',[w])).rows.length)
 await call(owner,"set_right($1,$2,'see_all',false)",[w,ids[manager]]);await check('after the manager lost it')
 await db.query('update auth.users set email_confirmed_at=null where id=$1',[ids[owner]]);await check('with an unconfirmed e-mail')
 }finally{await db.close()}
})
test('an analyst can look but never change anything',async()=>{
 const {db,call,ids,w,fns,run,print}=await setup()
 await call(owner,"set_right($1,$2,'see_all',true)",[w,ids[analyst]])
 // Only their own "already seen" marks.
 const marks=['crm_fake.thread_reads','crm_fake.notice_reads'],before=await print(marks)
 try{
 for(const f of fns){await run(analyst,f,w);assert.deepEqual(await print(marks),before,f.name+' let an analyst change something')}
 }finally{await db.close()}
})
test('the same calls do change things for the owner, so the refusals above mean something',async()=>{
 const {db,w,fns,run}=await setup()
 try{
 // Closing and removing come last, so that the rest can work.
 const late=['close_workspace','erase_lead','set_access','remove_agent'],worked:string[]=[],failed:Record<string,unknown>={}
 for(const f of [...fns.filter(f=>!late.includes(f.name)),...fns.filter(f=>late.includes(f.name))]){const r=await run(owner,f,w);if(Array.isArray(r))worked.push(f.name);else failed[f.name]=r}
 if(process.env.SHOW)console.log(worked.length,failed)
 assert.ok(worked.length>60,JSON.stringify(failed))
 }finally{await db.close()}
})
test('broken and hostile input is refused in a clean way',async()=>{
 const {db,ids,as,w,fns,real,special,print}=await setup()
 // Refusals a person can get. 23514 is a rule on the table itself. Anything else is a mistake inside a function.
 const clean=['42501','22023','23514','P0001','55000','55006','IT001','RM001','BK001','DR001','DR002','TB001','TB002','TB003','BK002','BK003','RM002','RM003','PY001','PY002','PY003','CS001','CS002','AP001','AP002','AP003','AP004'],odd:Record<string,unknown[]>={
  text:[null,'',' ',"' or 1=1; select 1; --",'%_\\','x'.repeat(20000),'\u202e\u0007','{{name}} {{other}}'],uuid:[null,randomUUID()],integer:[null,-1,0,2147483647],bigint:[null,-1,'9223372036854775807'],boolean:[null],
  jsonb:[null,'null','[]','{}','"text"','7','[null]','[[]]','[7]','{"a":null}','{"trigger":null,"steps":{}}','{"steps":[null]}','{"name":7}','{"name":{"from":7}}','[{"label":null,"text":{}}]','[{"name":{},"phone":[]}]'],
  'integer[]':[null,[],[null],[0],[8],[1,1],[-1,2147483647],[[1],[2]]],
  'uuid[]':[null,[],[null],[randomUUID()],Array(300).fill(randomUUID())],
  'text[]':[null,[],[null],['x'.repeat(500)],Array(200).fill('a')],'timestamp with time zone':[null,'infinity','-infinity','0001-01-01','294276-12-31'],date:[null,'infinity','0001-01-01'],'time without time zone':[null,'00:00','24:00']}
 try{
 const before=await print(),found:string[]=[];let tried=0
 for(const f of fns.filter(f=>f.name!=='lead_matches'))for(const [i,type] of f.types.entries()){
  assert.ok(odd[type],'No odd values for '+type)
  for(const value of odd[type]){
   const args=f.args.map((a,j)=>{const v=j===i?value:a==='workspace'||a==='w'?w:f.name+'.'+a in special?special[f.name+'.'+a]:a==='expected'?0:a==='request'?randomUUID():a==='seen'&&f.types[j].startsWith('timestamp')?new Date().toISOString():real[a]??null;return j!==i&&f.types[j]==='jsonb'&&v!==null?JSON.stringify(v):v});tried++
   // Always undone, so each attempt meets the same data.
   await as(ids[owner],async tx=>{await tx.query(`select * from public.${f.name}(${f.types.map((t,j)=>`$${j+1}::${t}`).join(',')})`,args);throw Object.assign(Error('undo'),{code:'undo'})})
    .catch((e:{code:string,message:string})=>{if(e.code!=='undo'&&!clean.includes(e.code))found.push(`${f.name}(${f.args[i]}=${String(JSON.stringify(value)).slice(0,40)}) ${e.code} ${e.message.slice(0,90)}`)})
  }
 }
 assert.ok(tried>1000,String(tried));assert.deepEqual(found,[]);assert.deepEqual(await print(),before)
 }finally{await db.close()}
})
void manager
