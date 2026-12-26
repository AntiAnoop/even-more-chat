import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {addDays,dayIn} from '../shared/visit.ts'

const {owner,agent,analyst}=people,stale={code:'P0001'},denied={code:'42501'},bad={code:'22023'},full={code:'RM001'},today=dayIn('Asia/Kolkata'),d=(n:number)=>addDays(today,n)
type Stay={id:string,version:number,number:number,state:string,total:number,hold_over:boolean,can_ask:boolean,dues:{amount:number}[]}
type Over={from?:number,to?:number,count?:number,guests?:number,hold?:number|null,agreed?:number}
async function setup(){
 const x=await demoDatabase(),{db,call,workspace:w}=x,show=async(shown:boolean)=>call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify(['rooms','payments'].map(key=>({key,shown})))]);await show(true)
 const {id:thread,lead_id:lead}=(await db.query<{id:string,lead_id:string}>("select h.id,h.lead_id from crm_fake.threads h join public.leads l on l.id=h.lead_id where h.tenant_id=$1 and l.name='Mira Example'",[w])).rows[0],room=randomUUID()
 const kind=async(id=room,expected:number|null=null,total=2,seasons:unknown=[{name:'Peak',from:d(10),to:d(12),price:900000}],by=owner,title='Sea view')=>{await call(by,"save_room($1,$2,$3,$4,$5,3,500000,'Balcony',$6)",[w,id,expected,title,total,JSON.stringify(seasons)]);return id};await kind()
 const rows=()=>call<Stay[]>(owner,'lead_stays($1,$2)',[w,lead]),row=async(id:string)=>(await rows()).find(s=>s.id===id)!
 const save=async(o:Over={},id:string=randomUUID(),expected:number|null=null,by=owner)=>{const from=o.from??1,to=o.to??3,count=o.count??1;await call(by,"save_stay($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'Late arrival')",[w,id,expected,lead,room,d(from),d(to),count,o.guests??2,o.hold??null,o.agreed??(to-from)*count*500000]);return id}
 const move=(id:string,expected:number,to:string,by=owner)=>call(by,'move_stay($1,$2,$3,$4)',[w,id,expected,to]),free=async(from:number,to:number)=>(await call<{free:number,price:number}[]>(owner,'free_rooms($1,$2,$3,null)',[w,d(from),d(to)]))[0]
 return {...x,w,lead,thread,room,kind,row,rows,save,move,free,show}
}
const using=async(work:(x:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const x=await setup();try{await work(x)}finally{await x.db.close()}}
test('a night costs what its season says, and seasons never overlap',()=>using(async({call,w,room,kind,free,save})=>{
 assert.equal((await free(8,14)).price,3*500000+3*900000);assert.equal((await free(12,13)).price,900000);await assert.rejects(save({from:9,to:11}),stale);await save({from:9,to:11,agreed:1400000})
 for(const s of [[{name:'A',from:d(1),to:d(5),price:1},{name:'B',from:d(5),to:d(6),price:1}],[{name:'A',from:d(5),to:d(1),price:1}],[{name:'',from:d(1),to:d(1),price:1}],[{name:'A',from:'2027-02-31',to:'2027-03-01',price:1}],[{name:'A',from:d(1),to:d(2),price:-1}],{},[1]])await assert.rejects(kind(randomUUID(),null,2,s,owner,'Other'),bad,JSON.stringify(s))
 for(const by of [agent,analyst,applicants.sunrise])await assert.rejects(kind(randomUUID(),null,2,[],by,'Other'),denied);await assert.rejects(kind(randomUUID(),null,2,[],owner,'SEA view'),{code:'23505'});await kind();await kind(room,0,3);await assert.rejects(kind(room,0,3),stale);await assert.rejects(call(owner,'remove_room($1,$2,1)',[w,room]),{code:'RM002'})
}))
test('no night takes more rooms than there are, and a hold ends by itself',()=>using(async({db,call,w,room,save,move,free,row})=>{
 const a=await save(),b=await save({from:2,to:5,hold:24});await save({},a);assert.equal((await free(1,2)).free,1);assert.equal((await free(1,3)).free,0);assert.equal((await free(3,6)).free,1);await assert.rejects(save(),full);await save({from:5,to:6,count:2});await assert.rejects(save({from:4,to:6}),full)
 // The day somebody leaves is free for the next guest.
 await save({from:3,to:4});await db.query("update crm_fake.stays set held_until=now()-interval '1 minute' where id=$1",[b]);assert.equal((await row(b)).hold_over,true);const c=await save({from:2,to:3});await assert.rejects(move(b,0,'booked'),full);await move(c,0,'cancelled');await move(b,0,'booked');assert.equal((await row(b)).state,'booked');await assert.rejects(move(c,1,'booked'),full)
 // A change of days does not compete with itself.
 await assert.rejects(save({from:1,to:3},a,5),stale);await save({from:0,to:3},a,0);assert.equal((await row(a)).total,1500000);await assert.rejects(call(owner,'remove_room($1,$2,0)',[w,room]),{code:'RM002'})
}))
test('odd stays are refused',()=>using(async({save,move,show,free})=>{
 for(const o of [{from:3,to:3},{from:0,to:61},{count:0},{guests:0},{hold:5},{from:-1,to:1}] as Over[])await assert.rejects(save(o),bad,JSON.stringify(o));await assert.rejects(save({guests:4}),{code:'RM003'});await assert.rejects(save({agreed:1}),stale);for(const by of [analyst,applicants.sunrise])await assert.rejects(save({},randomUUID(),null,by),denied);await assert.rejects(free(5,5),bad)
 const id=await save({from:0,to:2});await assert.rejects(move(id,0,'left'),bad);await move(id,0,'arrived');await assert.rejects(move(id,1,'cancelled'),bad);await move(id,1,'left');await move(id,2,'arrived');await assert.rejects(move(await save({from:20,to:22}),0,'arrived'),bad);await show(false);await assert.rejects(save({from:20,to:22}),{code:'SC001'});await assert.rejects(save({},id,3),stale)
}))
test('a stay is sent once and paid in parts that add up',()=>using(async({db,call,w,lead,room,thread,save,move,row})=>{
 const id=await save({hold:48}),request=randomUUID(),send=(key=request,expected=0,by=owner)=>call(by,'send_stay($1,$2,$3,$4,$5)',[w,thread,key,id,expected]);assert.equal(await send(),'queued');assert.equal(await send(),'queued');assert.match((await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[request])).rows[0].body,/^Stay #1: Sea view\nArrive: .*\nLeave: .* \(2 nights\)\nGuests: 2\nTotal: ₹10,000\nWe are holding this for you until /);await assert.rejects(send(randomUUID(),4),stale);await assert.rejects(send(randomUUID(),0,analyst),denied)
 await move(id,0,'booked');await call(owner,"save_pay_setup($1,null,'Hotel','hotel@practice',true)",[w]);assert.equal((await row(id)).can_ask,true);const part=(amount:number)=>[{id:randomUUID(),title:'Room',amount,due_on:today}],ask=(p:unknown)=>call(owner,'stay_dues($1,$2,1,$3)',[w,id,JSON.stringify(p)]),good=part(1000000);await assert.rejects(ask(part(5)),bad);await ask(good);await ask(good);assert.deepEqual((await row(id)).dues.map(x=>x.amount),[1000000]);await assert.rejects(ask(part(1000000)),stale);for(const p of [move(id,1,'cancelled'),save({},id,1)])await assert.rejects(p,{code:'PY003'})
 const list=await call<{counts:object}>(owner,"list_stays($1,'coming',0)",[w]);assert.deepEqual(list.counts,{today:0,coming:1,here:0,past:0});await assert.rejects(call(owner,"list_stays($1,'x',0)",[w]),bad);assert.ok(lead&&room)
}))
