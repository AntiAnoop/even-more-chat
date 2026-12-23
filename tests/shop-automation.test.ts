import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations,simulatorRound} from '../server/automation.ts'
import {problems,shopRecipes,workflows,type Graph} from '../shared/automation.ts'
import {placed,reached,tidy} from '../shared/canvas.ts'
import {starters,templates} from '../shared/marketing.ts'
import {money,paiseOf,productRow,typed,wholeOf} from '../shared/shop.ts'

const {owner}=people,invalid={code:'22023'}
async function setup(){
 const demo=await demoDatabase(),{db,call,workspace:w}=demo
 const one=async<T>(sql:string,args:unknown[]=[])=>(await db.query<T>(sql,args)).rows[0]
 const count=async(sql:string,args:unknown[]=[])=>(await one<{n:number}>('select count(*)::int n from '+sql,args)).n
 const template=async(body:string,samples:Record<string,string>,language='en')=>{const id=randomUUID();await call(owner,'save_template($1,$2,null,$3,$4,$5,$6,$7)',[w,id,'shop_note',language,'utility',body,JSON.stringify(samples)]);await call(owner,'submit_template($1,$2,0)',[w,id]);await db.query('select crm_fake.review_templates()');return id}
 const flow=async(graph:object)=>{const id=randomUUID();await call(owner,'save_workflow($1,$2,null,$3,$4)',[w,id,'Shop',JSON.stringify(graph)]);await call(owner,'publish_workflow($1,$2,0)',[w,id]);return id}
 const start=Date.now(),cart=async(id:string,ago:number,{phone='+919811330001',person='Nila Shopper',items=[{name:'Hoodie',quantity:2,price:99900}] as object[],link='https://shop.example.com/c/1' as string|null}={})=>
   (await one<{v:string}>("select crm_fake.receive_cart($1,$2,$3,$4,$5,$6,$7,true,'Ticked the box') v",[w,id,person,phone,new Date(start-ago*60000).toISOString(),JSON.stringify(items),link])).v
 const order=async(id:string,from:string|null,phone='+919811330001')=>(await one<{v:string}>("select crm_fake.receive_order($1,$2,'Nila Shopper',$3,clock_timestamp(),$4,'{}',$5,true,'Ticked the box') v",[w,id,phone,JSON.stringify([{name:'Hoodie',quantity:2,price:99900}]),from])).v
 const events=async()=>(await one<{n:number}>('select crm_fake.cart_events() n')).n
 const runs=async(id:string)=>(await db.query<{state:string,reason:string|null}>('select state,reason from crm_fake.runs where workflow_id=$1 order by started_at,id',[id])).rows
 const sent=async()=>(await db.query<{body:string,state:string}>('select body,state from crm_fake.outbound_intents where run_id is not null order by created_at,id')).rows
 return {...demo,w,one,count,template,flow,cart,order,events,runs,sent}
}
test('a cart counts as left once, in its own time, and buying ends the reminder',async()=>{
 const {db,call,w,count,template,flow,cart,order,events,runs,sent}=await setup()
 try{
 const t=await template('Hello {{name}}, {{items}} for {{total}}: {{link}}',{name:'Mira',items:'Kit',total:'₹1',link:'https://example.com'}),part=(p:string)=>({from:'order',part:p})
 const step={id:'t',type:'template',template:t,mapping:{name:{from:'name'},items:part('items'),total:part('total'),link:part('link')}}
 const id=await flow({trigger:{type:'cart'},steps:[step,{id:'w',type:'wait',minutes:60},{id:'k',type:'task',title:'Ask about the cart',days:0}]})
 // Too young, too old, emptied and bought carts raise nothing.
 await cart('young',59);await cart('old',7*1440+1,{phone:'+919811330002'});await cart('empty',200,{phone:'+919811330003'});await cart('empty',100,{phone:'+919811330003',items:[]});await cart('bought',200,{phone:'+919811330004'});await order('b1','bought','+919811330004')
 assert.equal(await events(),0);assert.equal(await count("crm_fake.automation_events where kind='cart'"),0)
 await cart('left',61,{phone:'+919811330005',person:'Omar Shopper'});assert.equal(await events(),1);assert.equal(await events(),0)
 await runAutomations(db);assert.deepEqual(await runs(id),[{state:'waiting',reason:null}]);assert.deepEqual((await sent()).map(x=>x.body),['Hello Omar Shopper, Hoodie x 2 for ₹1,998: https://shop.example.com/c/1'])
 // New contents after that start nothing again.
 await cart('left',30,{phone:'+919811330005'});assert.equal(await events(),0)
 for(let i=0;i<3;i++)await simulatorRound(db);assert.equal((await sent())[0].state,'sent')
 assert.equal(await order('o1','left','+919811330005'),'matched');assert.deepEqual(await runs(id),[{state:'stopped',reason:'bought'}])
 await db.query("update crm_fake.runs set run_at=now()-interval '1 hour'");await runAutomations(db);assert.equal(await count("public.tasks where title='Ask about the cart'"),0)
 assert.deepEqual(await call(owner,'shop_summary($1,7)',[w]),{orders:2,revenue:399600,left:1,won:1})
 // Bought between the reminder being written and being sent: it does not go out, and its place in the limit comes back.
 await call(owner,'save_shop_settings($1,15)',[w]);await cart('quick',16,{phone:'+919811330006'});assert.equal(await events(),2) // 'young' is old enough now too.
 await runAutomations(db);const waiting=(await sent()).filter(x=>x.state==='queued').length;assert.equal(waiting,2)
 const reserved=async()=>Number((await db.query<{r:string}>("select sum(reserved)::text r from crm_fake.quota_windows where resource='outbound' and tenant_id=$1",[w])).rows[0].r),before=await reserved()
 await order('o2','quick','+919811330006');assert.equal((await sent()).filter(x=>x.state==='cancelled').length,1);assert.equal(before-await reserved(),1);assert.equal(await count("crm_fake.run_log where detail='Message not sent: the customer already bought'"),1)
 // Emptied after it was left: the reminder ends as well.
 await cart('young',1,{items:[]});assert.deepEqual((await runs(id)).map(r=>r.reason).sort(),['bought','bought','cart_emptied'])
 // Raised, but bought before any automation ran.
 await cart('race',20,{phone:'+919811330007'});assert.equal(await events(),1);await order('o3','race','+919811330007');await runAutomations(db);assert.equal((await runs(id)).length,3)
 // STOP wins over the cart and over the box that was ticked.
 const contact=randomUUID();await db.query("select crm_fake.ingest(phone,gen_random_uuid(),$1,'opt_out','STOP',now()) from crm_fake.numbers where tenant_id=$2",[contact,w]);await db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()')
 await cart('stopped',20,{phone:'+919811330008'});await db.query("update crm_fake.threads set lead_id=(select id from public.leads where phone='+919811330008') where contact=$1",[contact])
 assert.equal(await events(),1);await runAutomations(db);assert.equal((await runs(id)).length,3);assert.equal(await count("crm_fake.automation_events where kind='cart' and done_at is null"),0)
 await cart('stopped2',20,{phone:'+919811330008'});assert.equal((await db.query<{v:string}>("select public.consent_state($1,(select id from public.leads where phone='+919811330008')) v",[w])).rows[0].v,'stopped')
 // Old carts are cleaned up and do not come back.
 await db.query("update crm_fake.carts set touched_at=now()-interval '91 days' where external='old'");await db.query('select crm_fake.tidy_shop()');assert.equal(await count("crm_fake.carts where external='old'"),0);assert.equal(await cart('old',10,{phone:'+919811330002'}),'exists')
 }finally{await db.close()}
})
test('order updates use the order of their own run, and say nothing when something is missing',async()=>{
 const {db,call,w,one,template,flow,runs,sent}=await setup()
 try{
 const part=(p:string)=>({from:'order',part:p}),body='{{name}}: {{number}} {{state}}, {{items}}, {{total}}',samples={name:'Mira',number:'1',state:'new',items:'Kit',total:'₹1'}
 const t=await template(body,samples),track=await template('Track: {{tracking}}',{tracking:'https://example.com'}),hindi=await template('{{state}}',{state:'नया'},'hi')
 const step=(template:string,mapping:object)=>({id:'t',type:'template',template,mapping}),all={name:{from:'name'},number:part('number'),state:part('state'),items:part('items'),total:part('total')}
 // Only automations that start with an order or cart have these words.
 for(const [trigger,s] of [[{type:'created'},step(t,all)],[{type:'cart'},step(t,all)],[{type:'order'},step(track,{tracking:part('link')})],[{type:'order'},step(track,{tracking:part('address')})],[{type:'order'},step(track,{tracking:{from:'order'}})]] as const)await assert.rejects(flow({trigger,steps:[s]}),invalid)
 const thread=(await one<{id:string}>("select t.id from crm_fake.threads t join public.leads l on l.id=t.lead_id where l.name='Mira Example'")).id
 assert.notEqual((await call<{refused:string|null}>(owner,'preview_chat_template($1,$2,$3,$4)',[w,thread,track,JSON.stringify({tracking:part('tracking')})])).refused,null)
 const trial=await call<{trace:{text:string}[]}>(owner,'simulate_workflow($1,$2,null,$3,10,$4,$5)',[w,JSON.stringify({trigger:{type:'order'},steps:[step(t,all)]}),[],[],'{}']);assert.equal(trial.trace[0].text,'Mira: 1 new, Kit, ₹1')
 const updates=await flow({trigger:{type:'order',status:'shipped'},steps:[step(t,all)]}),reach=await flow({trigger:{type:'order',status:'delivered'},steps:[step(track,{tracking:part('tracking')})]}),again=await flow({trigger:{type:'order',status:'packed'},steps:[step(hindi,{state:part('state')})]})
 const lead=randomUUID();await call(owner,"capture_lead($1,$2,'Nila Shopper','+919811330001',null,null)",[w,lead]);await call(owner,"record_consent($1,$2,$3,true,'Signed form')",[w,lead,randomUUID()])
 const kit=randomUUID();await call(owner,"save_product($1,$2,null,'Kit',null,'',129950,null,null,null,true,null,false)",[w,kit])
 const make=async()=>{const id=randomUUID();await call(owner,"save_order($1,$2,$3,null,$4,0,0,'','',259900)",[w,lead,id,JSON.stringify([{product:kit,quantity:2}])]);return id}
 const version=async(id:string)=>(await one<{version:number}>('select version from public.orders where id=$1',[id])).version
 const move=async(id:string,to:string)=>{await call(owner,'move_order($1,$2,$3,$4,true)',[w,id,await version(id),to]);await runAutomations(db)}
 const [a,b]=[await make(),await make()]
 for(const id of [a,b])for(const to of ['confirmed','shipped'])await move(id,to)
 // Two orders on one day are two different pieces of news.
 assert.deepEqual((await sent()).map(x=>x.body),['Nila Shopper: 1001 shipped, Kit x 2, ₹2,599','Nila Shopper: 1002 shipped, Kit x 2, ₹2,599']);assert.deepEqual((await runs(updates)).map(r=>r.state),['done','done'])
 // No tracking link: nothing is sent, and the reason is written down.
 await move(a,'delivered');assert.deepEqual(await runs(reach),[{state:'stopped',reason:'missing_data'}])
 await call(owner,"save_delivery($1,$2,$3,'','','','https://example.com/t/2')",[w,b,await version(b)]);await move(b,'delivered');assert.equal((await sent()).at(-1)!.body,'Track: https://example.com/t/2')
 const c=await make();await move(c,'confirmed');await move(c,'packed');assert.equal((await sent()).at(-1)!.body,'पैक हुआ');assert.equal((await runs(again)).length,1)
 // Changes that did not happen, and changes that are not a state, start nothing.
 const events=async()=>(await one<{n:number}>("select count(*)::int n from crm_fake.automation_events where kind='order'")).n,before=await events()
 await assert.rejects(move(c,'new'),invalid);await call(owner,"mark_order_paid($1,$2,$3,'paid')",[w,c,await version(c)]);assert.equal(await events(),before)
 // Every automation still reads back.
 assert.equal(workflows.parse(await call(owner,'list_workflows($1)',[w])).length,3)
 }finally{await db.close()}
})
test('the shop examples need a template first, and their words fit it',()=>{
 for(const [name,example] of [['Remind about a left cart','Cart reminder'],['Order updates','Order update']] as const){
   const g:Graph=structuredClone(shopRecipes[name].graph);assert.deepEqual(problems(g),['Step 1: choose an approved template.']);assert.equal(reached(g.steps).size,g.steps.length);assert.ok(placed(tidy(g)))
   const s=starters[example],id=randomUUID(),variables=Object.keys(s.samples),t=templates.parse([{...s,id,language:'en',state:'approved',reason:null,version:0,variables}])
   g.steps[0]={id:'s1',type:'template',template:id,mapping:Object.fromEntries(variables.map(v=>[v,v==='name'?{from:'name' as const}:{from:'order' as const,part:v}]))};assert.deepEqual(problems(g,t),[])
   assert.equal(problems({...g,trigger:{type:'created'}},t).length,1)
 }
})
test('amounts and file rows are read without rounding',()=>{
 for(const [text,paise] of [['',null],['1,299.50',129950],['₹1299',129900],['Rs. 12.5',1250],['0.29',29],['1.999',undefined],['-5',undefined],['abc',undefined],['1e3',undefined]] as const)assert.equal(paiseOf(text),paise,text)
 for(const n of [0,29,1250,129900,129950,12990000])assert.equal(paiseOf(money(n)),n);for(const n of [29,1250,129900])assert.equal(paiseOf(typed(n)),n)
 assert.equal(wholeOf('1,200',5000),1200);assert.equal(wholeOf('1.5',5000),undefined);assert.equal(wholeOf('9999',5000),undefined)
 assert.deepEqual(productRow(['HD','1,299.50','','many','no','x'],['code','price','sale','stock','shown','']),{code:'HD',price:129950,sale:null,stock:'many',shown:false})
})
