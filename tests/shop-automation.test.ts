import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations,simulatorRound} from '../server/automation.ts'
import {problems,shopRecipes,workflows,type Graph} from '../shared/automation.ts'
import {placed,reached,tidy} from '../shared/canvas.ts'
import {starters,templates} from '../shared/marketing.ts'
import {dayIn} from '../shared/visit.ts'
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
test('whoever buys gets no reminder, however the order came in',async()=>{
 const {db,call,w,one,count,template,flow,cart,order,events,runs,sent}=await setup()
 try{
 const t=await template('You left {{items}}',{items:'Kit'}),id=await flow({trigger:{type:'cart'},steps:[{id:'w',type:'wait',minutes:60},{id:'t',type:'template',template:t,mapping:{items:{from:'order',part:'items'}}}]})
 const kit=randomUUID();await call(owner,"save_product($1,$2,null,'Kit',null,'',1000,null,null,null,true,null,false)",[w,kit]);const state=async(external:string)=>(await one<{state:string}>('select state from crm_fake.carts where external=$1',[external])).state
 const buy=async(phone:string,name='',order=randomUUID())=>{const lead=(await one<{id:string}>("select id from public.leads where phone=$1 and ($2='' or name=$2)",[phone,name])).id;await call(owner,"save_order($1,$2,$3,null,$4,0,0,'','',1000)",[w,lead,order,JSON.stringify([{product:kit,quantity:1}])]);return {lead,order}}
 for(const [external,n] of [['hand',1],['outside',2],['shared',3],['other',4],['waiting',5]] as const)await cart(external,90,{phone:'+91981133002'+n})
 // Bought before it counted as left, by hand and through the shop without the ID of the cart.
 await buy('+919811330021');assert.equal(await order('x1',null,'+919811330022'),'matched');assert.deepEqual([await state('hand'),await state('outside')],['ordered','ordered'])
 // Somebody added the same person a second time. The order belongs to that lead, the cart to the first.
 await call(owner,"capture_lead($1,$2,'Second','+919811330023',null,null)",[w,randomUUID()]);await buy('+919811330023','Second');assert.equal(await state('shared'),'ordered')
 assert.equal(await events(),2);await runAutomations(db);assert.deepEqual((await runs(id)).map(r=>r.state),['waiting','waiting'])
 // A reminder that is already running ends, and its log says why. Nobody else's does.
 const {lead,order:made}=await buy('+919811330025');assert.deepEqual((await runs(id)).map(r=>r.reason).sort(),['bought',null]);assert.equal(await count("crm_fake.run_log where detail='The customer already bought'"),1);assert.equal(await state('other'),'open')
 // A cart from after the order is a new one. Sending the old order again does not end it.
 await cart('later',-1,{phone:'+919811330025'});await call(owner,"save_order($1,$2,$3,null,$4,0,0,'','',1000)",[w,lead,made,JSON.stringify([{product:kit,quantity:1}])]);assert.equal(await state('later'),'open')
 await db.query("update crm_fake.runs set run_at=now()-interval '1 minute' where state='waiting'");for(let i=0;i<3;i++)await simulatorRound(db);assert.deepEqual((await sent()).length,1)
 assert.equal((await call<{won:number}>(owner,'shop_summary($1,7)',[w])).won,0)
 }finally{await db.close()}
})
test('an order update speaks of its own state, and stops when the order was cancelled or returned',async()=>{
 const {db,call,w,one,template,flow,runs,sent}=await setup()
 try{
 const t=await template('Order is {{state}}',{state:'new'}),step={id:'t',type:'template',template:t,mapping:{state:{from:'order',part:'state'}}},late={id:'w',type:'wait',minutes:60}
 const confirmed=await flow({trigger:{type:'order',status:'confirmed'},steps:[late,step]}),direct=await flow({trigger:{type:'order',status:'packed'},steps:[step]}),cancelled=await flow({trigger:{type:'order',status:'cancelled'},steps:[step]}),returned=await flow({trigger:{type:'order',status:'returned'},steps:[step]})
 const lead=randomUUID();await call(owner,"capture_lead($1,$2,'Nila Shopper','+919811330001',null,null)",[w,lead]);await call(owner,"record_consent($1,$2,$3,true,'Signed form')",[w,lead,randomUUID()]);const kit=randomUUID();await call(owner,"save_product($1,$2,null,'Kit',null,'',1000,null,null,null,true,null,false)",[w,kit])
 const make=async()=>{const id=randomUUID();await call(owner,"save_order($1,$2,$3,null,$4,0,0,'','',1000)",[w,lead,id,JSON.stringify([{product:kit,quantity:1}])]);return id}
 const move=async(id:string,...states:string[])=>{for(const to of states){await call(owner,'move_order($1,$2,$3,$4,true)',[w,id,(await one<{version:number}>('select version from public.orders where id=$1',[id])).version,to]);await runAutomations(db)}}
 const due=async()=>{await db.query("update crm_fake.runs set run_at=now()-interval '1 minute' where state='waiting'");await runAutomations(db)},bodies=async()=>(await sent()).filter(x=>x.state!=='cancelled').map(x=>x.body),log=async()=>(await db.query<{detail:string}>("select detail from crm_fake.run_log where detail ~ 'the order was|The order was' order by at")).rows.map(r=>r.detail)
 // The order moved on while this waited: the news is still about the state that started it.
 const a=await make();await move(a,'confirmed','shipped');await due();assert.deepEqual(await bodies(),['Order is confirmed']);await db.query("update crm_fake.outbound_intents set created_at=now()-interval '2 days'")
 // Returned: waiting news about it stops, the news of the return goes out.
 const b=await make();await move(b,'confirmed','shipped','returned');assert.deepEqual((await runs(confirmed)).map(r=>[r.state,r.reason]),[['done',null],['stopped','order_returned']]);assert.deepEqual(await log(),['The order was returned']);assert.equal((await runs(returned))[0].state,'done')
 // Cancelled while its message waits to leave: it does not, and its place in the limit comes back.
 const c=await make();await move(c,'confirmed');await call(owner,'move_order($1,$2,1,$3,true)',[w,c,'packed']);await runAutomations(db);await move(c,'cancelled');assert.ok((await log()).includes('Message not sent: the order was cancelled'));assert.equal((await runs(cancelled))[0].state,'done')
 assert.deepEqual(await bodies(),['Order is confirmed','Order is returned','Order is cancelled']);assert.equal((await runs(direct)).length,1)
 // The last look before a message is written, should the order change without ending the run.
 const e=await make();await move(e,'confirmed');await db.query("update public.orders set state='cancelled' where id=$1",[e]);await due();assert.equal((await runs(confirmed)).at(-1)!.reason,'order_cancelled');assert.ok((await log()).includes('Template not sent: the order was cancelled'));assert.equal((await bodies()).length,3)
 }finally{await db.close()}
})
test('a shipped message names the courier, and is not sent without one',async()=>{
 const {db,call,w,one,template,flow,runs,sent}=await setup()
 try{
 const t=await template('{{courier}}: {{tracking}}',{courier:'Fast',tracking:'https://example.com'}),part=(p:string)=>({from:'order',part:p}),id=await flow({trigger:{type:'order',status:'shipped'},steps:[{id:'t',type:'template',template:t,mapping:{courier:part('courier'),tracking:part('tracking')}}]})
 const lead=randomUUID(),kit=randomUUID();await call(owner,"capture_lead($1,$2,'Nila Shopper','+919811330001',null,null)",[w,lead]);await call(owner,"record_consent($1,$2,$3,true,'Signed form')",[w,lead,randomUUID()]);await call(owner,"save_product($1,$2,null,'Kit',null,'',10000,null,null,null,true,null,false)",[w,kit])
 for(const by of ['','Fast Courier']){const o=randomUUID(),version=async()=>(await one<{version:number}>('select version from public.orders where id=$1',[o])).version;await call(owner,"save_order($1,$2,$3,null,$4,0,0,'','',10000)",[w,lead,o,JSON.stringify([{product:kit,quantity:1}])]);await call(owner,"save_delivery($1,$2,0,'','',$3,'https://example.com/t')",[w,o,by]);for(const to of ['confirmed','shipped'])await call(owner,'move_order($1,$2,$3,$4,true)',[w,o,await version(),to]);await runAutomations(db)}
 assert.deepEqual((await sent()).map(x=>x.body),['Fast Courier: https://example.com/t']);assert.deepEqual((await runs(id)).map(r=>r.reason).sort(),['missing_data',null].sort())
 }finally{await db.close()}
})
test('a cart reminder carries a coupon only while it works for that cart and customer',async()=>{
 const {db,call,w,template,flow,cart,order,events,runs,sent}=await setup()
 try{
 await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'offers',shown:true}])]);
 const day=dayIn('Asia/Kolkata'),make=async(code:string,terms:object={})=>{const id=randomUUID();await call(owner,"save_offer($1,$2,null,$3,'',$4,$4,null,$5)",[w,id,code,day,JSON.stringify({code,percent:10,minimum:0,once:true,...terms})]);return id}
 const good=await make('TEN',{most:50000}),big=await make('BIG',{minimum:500000}),plain=randomUUID();await call(owner,"save_offer($1,$2,null,'No code','',$3,$3,null)",[w,plain,day])
 const t=await template('{{coupon}}',{coupon:'TEN'}),hindi=await template('{{coupon}}',{coupon:'TEN'},'hi'),step=(id:string,use=t)=>({id:'t',type:'template',template:use,mapping:{coupon:{from:'order',part:'coupon:'+id}}})
 for(const [trigger,id] of [['cart',randomUUID()],['cart',plain],['cart','x'],['created',good],['order',good]])await assert.rejects(flow({trigger:{type:trigger},steps:[step(id)]}),invalid)
 const id=await flow({trigger:{type:'cart'},steps:[step(good),{...step(good,hindi),id:'h'}]}),go=async(name:string,phone:string)=>{await cart(name,61,{phone});await events();await runAutomations(db)}
 await go('one','+919811330005');const [english,other]=(await sent()).map(x=>x.body);assert.match(english,/^TEN \(10% off, up to ₹500, until \d+ \w+ \d{4}\)$/);assert.match(other,/^TEN \(10% की छूट, ₹500 तक, .+ तक\)$/)
 await call(owner,'set_workflow($1,$2,false)',[w,id]).catch(()=>db.query('update public.workflows set enabled=false where id=$1',[id]))
 const small=await flow({trigger:{type:'cart'},steps:[step(big)]});await go('two','+919811330006');assert.deepEqual(await runs(small),[{state:'stopped',reason:'coupon_over'}]);await db.query('update public.workflows set enabled=false where id=$1',[small])
 const late=await flow({trigger:{type:'cart'},steps:[step(good)]});await db.query('update crm_fake.offers set stopped_at=now() where id=$1',[good]);await go('three','+919811330007');assert.deepEqual(await runs(late),[{state:'stopped',reason:'coupon_over'}]);assert.equal((await sent()).length,2);void order
 }finally{await db.close()}
})
test('the shop examples need a template first, and their words fit it',()=>{
 for(const [name,example] of [['Remind about a left cart','Cart reminder'],['Order updates','Order update'],['Confirm each order','Order confirmed'],['Send the tracking link','Order shipped'],['Ask after delivery','Order delivered'],['Tell about an approved return','Return approved'],['Tell the refund date','Refund on its way'],['Tell when the refund is sent','Refund sent'],['Remind about a left cart','Cart reminder with a coupon']] as const){
   const g:Graph=structuredClone(shopRecipes[name].graph);assert.deepEqual(problems(g),['Step 1: choose an approved template.']);assert.equal(reached(g.steps).size,g.steps.length);assert.ok(placed(tidy(g)))
   const s=starters[example],id=randomUUID(),variables=Object.keys(s.samples),t=templates.parse([{...s,id,language:'en',state:'approved',reason:null,version:0,variables}])
   g.steps[0]={id:'s1',type:'template',template:id,mapping:Object.fromEntries(variables.map(v=>[v,v==='name'?{from:'name' as const}:{from:'order' as const,part:v==='coupon'?'coupon:'+randomUUID():v}]))};assert.deepEqual(problems(g,t),[])
   assert.equal(problems({...g,trigger:{type:'created'}},t).length,1)
 }
})
test('amounts and file rows are read without rounding',()=>{
 for(const [text,paise] of [['',null],['1,299.50',129950],['₹1299',129900],['Rs. 12.5',1250],['0.29',29],['1.999',undefined],['-5',undefined],['abc',undefined],['1e3',undefined]] as const)assert.equal(paiseOf(text),paise,text)
 for(const n of [0,29,1250,129900,129950,12990000])assert.equal(paiseOf(money(n)),n);for(const n of [29,1250,129900])assert.equal(paiseOf(typed(n)),n)
 assert.equal(wholeOf('1,200',5000),1200);assert.equal(wholeOf('1.5',5000),undefined);assert.equal(wholeOf('9999',5000),undefined)
 assert.deepEqual(productRow(['HD','1,299.50','','many','no','x'],['code','price','sale','stock','shown','']),{code:'HD',price:129950,sale:null,stock:'many',shown:false})
})

test('moving a visit cancels the queued confirmation with the old time',async()=>{
 const {db,call,w,ids,flow,template,sent}=await setup()
 try{
   const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w])
   await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'visits',shown:true}])])
   const lead=(await db.query<{id:string}>("select id from public.leads where name='Mira Example'")).rows[0].id
   await db.query("update public.leads set phone='+919811112223' where id=$1",[lead])
   await call(owner,"record_consent($1,$2,$3,true,'Practice form')",[w,lead,randomUUID()])
   const t=await template('Visit {{place}} at {{time}}.',{place:'Office',time:'10 am'})
   await flow({trigger:{type:'visit',status:'booked'},steps:[{id:'t',type:'template',template:t,mapping:{place:{from:'order',part:'place'},time:{from:'order',part:'time'}}}]})
   const id=randomUUID(),host=ids[people.agent]
   await call(owner,"book_visit($1,$2,$3,null,'Green Park',$4,date_trunc('hour',now())+interval '2 days',60,'')",[w,id,lead,host])
   await runAutomations(db)
   assert.deepEqual((await sent()).map(m=>m.state),['queued'])
   assert.match((await sent())[0].body,/Visit Green Park at /)
   await call(owner,"move_visit($1,$2,0,$3,date_trunc('hour',now())+interval '3 days',60)",[w,id,host])
   await runAutomations(db)
   assert.deepEqual((await sent()).map(m=>m.state),['cancelled'])
 }finally{await db.close()}
})
