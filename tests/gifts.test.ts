import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {dispatchReplies} from '../server/fake-provider.ts'
import {addDays,dayIn} from '../shared/visit.ts'

const {owner,manager,agent,analyst}=people,stranger=applicants.sunrise,denied={code:'42501'},stale={code:'P0001'},bad={code:'22023'},today=dayIn('Asia/Kolkata'),far='2099-01-05'
type Card={id:string,code:string,left:number,state:string,for_name:string,buyer:string|null,uses:{id:string,amount:number,undone:boolean}[]}
type Scheme={id:string,version:number,title:string,dealers:{id:string,name:string,sold:number,given:boolean}[]}
const using=async(work:(d:Awaited<ReturnType<typeof demoDatabase>>&{w:string,lead:string,thread:string})=>Promise<unknown>)=>{const x=await demoDatabase(),{db,call,workspace:w}=x;try{
 await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify(['offers','dealers','products','orders'].map(key=>({key,shown:true})))])
 const c=(await db.query<{id:string,lead:string}>("select t.id,l.id lead from crm_fake.threads t join public.leads l on l.id=t.lead_id where t.tenant_id=$1 and l.name='Mira Example'",[w])).rows[0];await work({...x,w,lead:c.lead,thread:c.id})}finally{await x.db.close()}}

test('a gift card is used in parts, never beyond its balance, and a wrong use comes back',()=>using(async({db,call,w,lead,thread,ids})=>{
 const add=(who:string,id:string,amount:number|null=100000,ends:string|null=far,name='Riya',buyer:string|null=lead)=>call(who,'add_gift_card($1,$2,$3,$4,$5,$6)',[w,id,amount,name,ends,buyer]),list=(who=owner,search='')=>call<{owed:number|null,may_use:boolean,cards:Card[]}>(who,'list_gift_cards($1,$2)',[w,search])
 const use=(who:string,card:string,amount:number,id:string=randomUUID(),why='Bill 4')=>call(who,'use_gift_card($1,$2,$3,$4,$5)',[w,card,id,amount,why]),a=randomUUID(),one=randomUUID()
 for(const who of [agent,analyst,stranger])await assert.rejects(add(who,a),denied);for(const [amount,ends] of [[null,far],[100000,null],[100000,addDays(today,-1)]] as const)await assert.rejects(add(owner,a,amount,ends),bad);await assert.rejects(add(owner,a,99))
 for(let i=0;i<2;i++)await add(owner,a);await assert.rejects(add(owner,a,200000),stale);const card=(await list()).cards[0];assert.match(card.code,/^[0-9A-F]{12}$/);assert.deepEqual([card.left,card.state,card.buyer],[100000,'live','Mira Example']);assert.equal((await list()).owed,100000)
 // An agent finds a card only by its whole code, written in any way.
 assert.deepEqual((await list(agent)).cards,[]);assert.deepEqual((await list(agent,'Riya')).cards,[]);assert.deepEqual((await list(agent,card.code.slice(0,8))).cards,[]);assert.equal((await list(agent)).owed,null)
 assert.equal((await list(agent,card.code.toLowerCase().replace(/(.{4})/g,'$1 '))).cards.length,1);for(const s of ['riya','mira',card.code.slice(2,8)])assert.equal((await list(manager,s)).cards.length,1,s);for(const who of [analyst,stranger])await assert.rejects(list(who),denied)
 // Recording money is a right of its own.
 await assert.rejects(use(agent,a,100),denied);await call(owner,"set_right($1,$2,'payments',true)",[w,ids[agent]]);for(let i=0;i<2;i++)await use(agent,a,60000,one);await assert.rejects(use(agent,a,50000,one),stale);await assert.rejects(use(agent,a,40001),stale);await assert.rejects(use(agent,a,0),bad)
 await use(owner,a,40000);assert.equal((await list()).cards[0].state,'used');await assert.rejects(use(owner,a,1),stale);for(let i=0;i<2;i++)await call(agent,'undo_gift_use($1,$2)',[w,one]);assert.deepEqual([(await list()).cards[0].left,(await list()).cards[0].uses.map(u=>u.undone).sort()],[60000,[false,true]])
 const undo=(await db.query<{id:string}>('select id from crm_fake.gift_uses where undoes=$1',[one])).rows[0].id;await assert.rejects(call(owner,'undo_gift_use($1,$2)',[w,undo]),bad)
 // Sent once, only to the person who bought it.
 const request=randomUUID();for(let i=0;i<2;i++)assert.equal(await call(owner,'send_gift($1,$2,$3,$4)',[w,thread,request,a]),'queued');const body=(await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[request])).rows[0].body;assert.ok(body.startsWith('Gift card: ₹600\nFor: Riya\nCode: '+card.code.slice(0,4)+'-'+card.code.slice(4,8)+'-'+card.code.slice(8)+'\nLast date: 5 January 2099'),body)
 const other=(await db.query<{id:string}>('select id from crm_fake.threads where tenant_id=$1 and id<>$2 limit 1',[w,thread])).rows[0].id;await assert.rejects(call(owner,'send_gift($1,$2,$3,$4)',[w,other,randomUUID(),a]),stale);assert.equal((await call<Card[]>(owner,'chat_gifts($1,$2)',[w,thread])).length,1);assert.equal((await call<Card[]>(owner,'chat_gifts($1,$2)',[w,other])).length,0)
 // Its last day still counts; the day after does not. A stopped card is over for good.
 const b=randomUUID();await add(owner,b,5000,today,'',null);await use(owner,b,1000);await db.query('update crm_fake.gift_cards set ends_on=$2 where id=$1',[b,addDays(today,-1)]);await assert.rejects(use(owner,b,1000),stale)
 await assert.rejects(call(agent,'stop_gift_card($1,$2)',[w,a]),denied);await call(manager,'stop_gift_card($1,$2)',[w,a]);await assert.rejects(use(owner,a,100),stale);await assert.rejects(call(owner,'send_gift($1,$2,$3,$4)',[w,thread,randomUUID(),a]),stale)
 // Erasing the buyer leaves the money and takes the names.
 await dispatchReplies(db);assert.equal((await call<{gift_cards:unknown[]}>(owner,'export_lead($1,$2)',[w,lead])).gift_cards.length,1);await call(owner,'erase_lead($1,$2,$3)',[w,lead,(await db.query<{v:number}>('select version v from public.leads where id=$1',[lead])).rows[0].v]);assert.deepEqual((await db.query("select buyer,for_name from crm_fake.gift_cards where id=$1",[a])).rows,[{buyer:null,for_name:''}]);assert.equal((await db.query("select from crm_fake.gift_uses where card_id=$1 and note<>''",[a])).rows.length,0)
 const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w]);await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'offers',shown:false}])]);await assert.rejects(add(owner,randomUUID(),5000,far,'',null))
 await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w]);await db.query('select crm_fake.delete_closed()');for(const t of ['gift_cards','gift_uses','schemes','scheme_given']){assert.equal((await db.query('select from crm_fake.'+t)).rows.length,0,t);assert.equal((await db.query<{ok:boolean}>("select has_table_privilege('authenticated',$1,'select') ok",['crm_fake.'+t])).rows[0].ok,false)}
}))
test('a dealer scheme adds the orders of its days and remembers who got the reward',()=>using(async({db,call,w,lead,ids})=>{
 const dealer=randomUUID(),empty=randomUUID(),product=randomUUID(),s=randomUUID(),schemes=async(who=owner)=>(await call<{schemes:Scheme[]}>(who,'list_schemes($1)',[w])).schemes,save=(who:string,expected:number|null,target=100000,from=addDays(today,-5),to=addDays(today,5))=>call(who,'save_scheme($1,$2,$3,$4,$5,$6,$7,$8)',[w,s,expected,'Diwali target',target,'Trip to Goa',from,to])
 for(const [id,name] of [[dealer,'Example Traders'],[empty,'Quiet Traders']])await call(owner,"save_dealer($1,$2,null,$3,'Pune','')",[w,id,name]);await call(owner,"link_dealer($1,$2,$3,'buyer')",[w,lead,dealer]);await call(owner,"save_product($1,$2,null,'Rod',null,'',10000,null,null,null,true,null,false)",[w,product])
 const order=async(quantity:number,at:string|null=null)=>{const id=randomUUID();await call(owner,"save_order($1,$2,$3,null,$4,0,0,'','',$5)",[w,lead,id,JSON.stringify([{product,quantity}]),quantity*10000]);if(at)await db.query('update public.orders set created_at=$2 where id=$1',[id,at]);return id}
 for(const who of [agent,analyst,stranger])await assert.rejects(save(who,null),denied);await assert.rejects(save(owner,null,100000,today,addDays(today,-1)),bad);for(let i=0;i<2;i++)await save(manager,null);await assert.rejects(save(owner,null,200000),stale);await assert.rejects(save(owner,3),stale);await save(owner,0,300000)
 // Midnight in India: the first minute of the first day counts, the minute before does not.
 const first=addDays(today,-5),after=addDays(today,6),gone=await order(7);await order(3);await order(4,first+'T00:00:00+05:30');await order(5,addDays(first,-1)+'T23:59:59+05:30');await order(6,after+'T00:00:00+05:30');assert.equal((await schemes())[0].dealers[0].sold,140000)
 await call(owner,"move_order($1,$2,0,'cancelled',false)",[w,gone]);const [now]=await schemes();assert.deepEqual(now.dealers.map(d=>[d.name,d.sold,d.given]),[['Example Traders',70000,false]])
 for(const who of [agent,analyst,stranger])await assert.rejects(call(who,'mark_scheme($1,$2,$3,true)',[w,s,dealer]),denied);for(let i=0;i<2;i++)await call(owner,'mark_scheme($1,$2,$3,true)',[w,s,dealer]);assert.equal((await schemes())[0].dealers[0].given,true);await call(owner,'mark_scheme($1,$2,$3,false)',[w,s,dealer]);assert.equal((await schemes())[0].dealers[0].given,false)
 // An agent without this customer does not see the company.
 const l=(await db.query<{version:number,assigned:string|null}>('select version,assigned from public.leads where id=$1',[lead])).rows[0];assert.equal(l.assigned,ids[agent]);assert.equal((await schemes(agent))[0].dealers.length,1);await call(owner,'assign_lead($1,$2,$3,null)',[w,lead,l.version]);assert.equal((await schemes(agent))[0].dealers.length,0);for(const who of [analyst,stranger])await assert.rejects(schemes(who),denied)
 await assert.rejects(call(owner,'remove_scheme($1,$2,0)',[w,s]),stale);for(let i=0;i<2;i++)await call(owner,'remove_scheme($1,$2,1)',[w,s]);assert.deepEqual(await schemes(),[])
}))
