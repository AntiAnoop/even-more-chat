import {demoDatabase,showcase,people} from '../server/demo.ts'
import {runAutomations,tidy} from '../server/automation.ts'
const N=Number(process.argv[2]??5000)
const d=await demoDatabase(),{db,ids,call,workspace:w}=d;await showcase(d)
const phone=(await db.query('select phone from crm_fake.numbers')).rows[0].phone
let t=performance.now()
await db.exec("set session_replication_role=replica")
await db.exec(`insert into public.leads(tenant_id,id,assigned,name,stage,phone,source,tags,created_at) select '${w}',md5('l'||n)::uuid,case when n%4=0 then null else '${ids[people.agent]}'::uuid end,'Person '||n,(array['New','Contacted','Qualified','Closed'])[1+n%4],'+9197'||lpad((n%${Math.floor(N*.98)})::text,8,'0'),'Website',array['t'||n%20],now()-n*interval '5 minutes' from generate_series(1,${N}) n;
insert into crm_fake.threads(tenant_id,id,phone,contact,last_inbound,opted_out,lead_id) select '${w}',md5('t'||n)::uuid,'${phone}',md5('c'||n)::uuid,now()-n*interval '3 minutes',false,md5('l'||n)::uuid from generate_series(1,${N}) n;
insert into crm_fake.inbound(tenant_id,id,phone,external_id,contact,kind,body,occurred_at,received_at) select '${w}',md5('i'||n||'-'||k)::uuid,'${phone}',gen_random_uuid(),md5('c'||n)::uuid,'text','Message '||k||' about fees and campus visit',now()-n*interval '3 minutes'-k*interval '1 minute',now()-n*interval '3 minutes'-k*interval '1 minute' from generate_series(1,${N}) n,generate_series(0,9) k;
insert into crm_fake.messages select '${w}',md5('t'||n)::uuid,md5('i'||n||'-'||k)::uuid from generate_series(1,${N}) n,generate_series(0,9) k;
insert into crm_fake.outbound_intents(tenant_id,id,thread_id,resource,body,created_at,state,attempt,started_at) select '${w}',md5('o'||n||'-'||k)::uuid,md5('t'||n)::uuid,'outbound','Reply '||k,now()-n*interval '3 minutes'-k*interval '70 seconds','sent',gen_random_uuid(),now() from generate_series(1,${N}) n,generate_series(1,4) k;
insert into public.lead_activity(tenant_id,lead_id,at,kind,body) select '${w}',md5('l'||n)::uuid,now()-n*interval '5 minutes',(array['note','stage'])[1+k%2],'Something '||k from generate_series(1,${N}) n,generate_series(1,5) k;
insert into public.tasks(tenant_id,id,lead_id,title,due_at,created_by) select '${w}',md5('k'||n)::uuid,md5('l'||n)::uuid,'Call back',now()+(n-${N}/2)*interval '1 hour','${ids[people.agent]}' from generate_series(1,${N}) n;
insert into public.deals(tenant_id,id,lead_id,title,amount,state,created_by) select '${w}',md5('d'||n)::uuid,md5('l'||n)::uuid,'Deal',1000,'open','${ids[people.owner]}' from generate_series(1,${N}/2) n;
insert into public.consent_events(tenant_id,id,lead_id,phone,action,evidence,actor) select '${w}',md5('e'||n)::uuid,md5('l'||n)::uuid,l.phone,'granted','Form','${ids[people.owner]}' from generate_series(1,${N}) n join public.leads l on l.id=md5('l'||n)::uuid;`)
await db.exec('set session_replication_role=origin');await db.exec('analyze')
console.log('loaded',N,((performance.now()-t)/1000).toFixed(1)+'s')
const th=(await db.query("select md5('t7')::uuid id")).rows[0].id,ld=(await db.query("select md5('l7')::uuid id")).rows[0].id
const J=s=>`(select count(*) from ${s})`
const cases=[['chat_list',"chat_list($1,'open','',50,null,null)"],['chat_list unread',"chat_list($1,'unread','',50,null,null)"],['chat_list search',"chat_list($1,'open','campus',50,null,null)"],['chat_list search none',"chat_list($1,'open','zzzqq',50,null,null)"],['demo_inbox',J('demo_inbox($1)')],
['demo_thread',`demo_thread($1,'${th}')`],['find_leads',J("find_leads($1,'',null,0)")],['find_leads word',J("find_leads($1,'person 49',null,0)")],['find_leads deep',J("find_leads($1,'',null,4000)")],['lead_board',"lead_board($1,null)"],['lead_detail',`lead_detail($1,'${ld}')`],
['home_overview','home_overview($1)'],['workspace_report','workspace_report($1,90)'],['deal_report','deal_report($1,90)'],['open_tasks',J('open_tasks($1)')],['my_notices','my_notices($1)'],['unassigned_chats','unassigned_chats($1)'],['list_duplicates','list_duplicates($1)'],['list_campaigns','list_campaigns($1)'],['ad_overview','ad_overview($1)'],['usage_overview','usage_overview($1)'],['export_leads',J('export_leads($1,null)')],['export_workspace','export_workspace($1,null)'],['list_unconfirmed','list_unconfirmed($1)']]
for(const [n,sql] of cases){const out=[];for(const who of [people.owner,people.agent]){let ms=[];let err='';for(let i=0;i<2&&!err;i++){const s=performance.now();await call(who,sql,[w]).catch(e=>err=e.code+' '+e.message.slice(0,50));ms.push(performance.now()-s)}out.push(err||Math.min(...ms).toFixed(0)+'ms')}console.log(n.padEnd(24),out.join('  '))}
const template=(await db.query('select id from public.templates')).rows[0].id,c=crypto.randomUUID();
await call(people.owner,"save_campaign($1,$2,null,'Big',$3,null,'t1',$4)",[w,c,template,JSON.stringify({name:{from:'name'},course:{from:'text',text:'MBA'}})]).catch(e=>console.log('campaign',e.message))
for(const [n,f] of [['preview_campaign',()=>call(people.owner,'preview_campaign($1,$2)',[w,c])],['worker round',()=>runAutomations(db)],['worker round 2',()=>runAutomations(db)],['tidy',()=>tidy(db)],
 ['add lead',()=>call(people.owner,"capture_lead($1,gen_random_uuid(),'New one','+919811111111',null,null)",[w])],['erase lead',()=>call(people.owner,"erase_lead($1,$2,0)",[w,ld])]]){const s=performance.now();let e='';await f().catch(x=>e=x.message);console.log(n.padEnd(24),(performance.now()-s).toFixed(0)+'ms',e)}
await db.close()
