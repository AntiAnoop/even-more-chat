import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,people} from '../server/demo.ts'
import {dayIn} from '../shared/visit.ts'
import {setup} from './dues-setup.ts'

const {owner,manager,agent,analyst}=people,stranger=applicants.sunrise,denied={code:'42501'},stale={code:'P0001'},bad={code:'22023'},today=dayIn('Asia/Kolkata')
type Wallet={on:boolean,points:number,code:string,by:{name:string|null,done:boolean}|null,brought:number,fresh:boolean,entries:{kind:string,points:number}[]}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>&{wallet:(who?:string,id?:string)=>Promise<Wallet>,points:(id?:string)=>Promise<number>,other:string,on:(friend?:number,expected?:number)=>Promise<unknown>})=>Promise<unknown>)=>{
 const d=await setup(),{db,call,w,lead}=d
 try{
  const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w]);await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'payments',shown:true},{key:'offers',shown:true}])])
  const other=(await db.query<{id:string}>('select id from public.leads where tenant_id=$1 and id<>$2 order by name limit 1',[w,lead])).rows[0].id
  const wallet=(who=owner,id=lead)=>call<Wallet>(who,'lead_rewards($1,$2)',[w,id]),points=async(id=lead)=>(await wallet(owner,id)).points
  // ₹100 for a point, a point is worth ₹1, from 50 points.
  await work({...d,wallet,points,other,on:(friend=0,expected=0)=>call(owner,'save_reward_setup($1,$2,true,10000,100,50,$3)',[w,expected,friend])})
 }finally{await d.db.close()}
}
test('points follow the money: earned, taken back and refunded',()=>using(async({call,w,add,pay,points,wallet,on})=>{
 const due=randomUUID(),first=randomUUID(),second=randomUUID();await add(owner,due);await pay(owner,due,1000000,'UTR0001',{entry:first});assert.equal(await points(),0)
 for(const who of [agent,analyst,stranger])await assert.rejects(call(who,'save_reward_setup($1,0,true,10000,100,50,0)',[w]),denied)
 for(const [spend,worth] of [[99,1],[10000,0],[10000,10001]])await assert.rejects(call(owner,'save_reward_setup($1,0,true,$2,$3,0,0)',[w,spend,worth]),bad)
 await on();await assert.rejects(on(),stale)
 // Money from before counts for nothing; part of ₹100 gives no point.
 assert.equal(await points(),0);await pay(owner,due,1009999,'UTR0002',{entry:second});assert.equal(await points(),100);await pay(owner,due,1009999,'UTR0002',{entry:second});assert.equal(await points(),100)
 await call(owner,'undo_payment($1,$2)',[w,second]);await call(owner,'undo_payment($1,$2)',[w,second]);assert.equal(await points(),0);await call(owner,'undo_payment($1,$2)',[w,first]);assert.equal(await points(),0)
 // Half refunded takes half, all refunded takes all, and a refund taken back gives them again.
 await pay(owner,due,2000000,'UTR0003');assert.equal(await points(),200);const back=randomUUID(),sent=randomUUID();await call(owner,'add_refund($1,$2,$3,$4,$5)',[w,back,due,1000000,today]);assert.equal(await points(),200);await pay(owner,back,1000000,'UTR0004',{entry:sent});assert.equal(await points(),100)
 const rest=randomUUID();await call(owner,'add_refund($1,$2,$3,$4,$5)',[w,rest,due,1000000,today]);await pay(owner,rest,1000000,'UTR0005');assert.equal(await points(),0);await call(owner,'undo_payment($1,$2)',[w,sent]);assert.equal(await points(),100)
 // Switched off: nothing is earned, but what an entry gave still goes with it.
 const third=randomUUID();await add(owner,third,3000000,'2027-01-05','More');const last=randomUUID();await pay(owner,third,500000,'UTR0006',{entry:last});assert.equal(await points(),150)
 await call(owner,'save_reward_setup($1,1,false,10000,100,50,0)',[w]);await pay(owner,third,500000,'UTR0007');assert.equal(await points(),150);await call(owner,'undo_payment($1,$2)',[w,last]);assert.equal(await points(),100);assert.equal((await wallet()).on,false)
}))
test('points are used once, within the balance, and given by hand only by managers',()=>using(async({db,call,w,lead,on,points,wallet,thread})=>{
 await on();const change=(who:string,n:number,id=randomUUID() as string,why='Order 12')=>call(who,'change_points($1,$2,$3,$4,$5)',[w,lead,id,n,why]),gift=randomUUID(),use=randomUUID()
 const agentLead=(await db.query<{v:string|null}>('select assigned v from public.leads where id=$1',[lead])).rows[0].v;assert.ok(agentLead)
 for(const who of [agent,analyst,stranger])await assert.rejects(change(who,100),denied);for(const who of [analyst,stranger])await assert.rejects(change(who,-60),denied);await assert.rejects(change(owner,0),bad)
 for(let i=0;i<2;i++)await change(owner,120,gift,'Welcome');await assert.rejects(change(owner,130,gift,'Welcome'),stale);assert.equal(await points(),120)
 await assert.rejects(change(agent,-49),stale);await assert.rejects(change(agent,-121),stale);for(let i=0;i<2;i++)await change(agent,-60,use);await assert.rejects(change(agent,-61),stale);assert.equal(await points(),60)
 // The message is written once, with the balance of that moment.
 const request=randomUUID();for(let i=0;i<2;i++)assert.equal(await call(agent,'send_points($1,$2,$3)',[w,thread,request]),'queued');const said=(await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[request])).rows[0].body
 assert.equal(said,'Your points: 60, worth ₹60\nYou can use them from 50 points.\nYou get 1 point for every ₹100 you pay.');for(const who of [analyst,stranger])await assert.rejects(call(who,'send_points($1,$2,$3)',[w,thread,randomUUID()]),denied)
 await assert.rejects(wallet(stranger),denied);assert.equal((await call<{rewards:{points:number}}>(owner,'export_lead($1,$2)',[w,lead])).rewards.points,60)
 const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w]);await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'offers',shown:false}])]);await assert.rejects(change(owner,10),stale);assert.equal((await wallet()).on,false)
 for(const t of ['reward_settings','reward_entries','friends'])assert.equal((await db.query<{ok:boolean}>("select has_table_privilege('authenticated',$1,'select') ok",['crm_fake.'+t])).rows[0].ok,false)
}))
test('a friend brings points to both, once, after the first payment',()=>using(async({db,call,w,lead,other,on,points,wallet,add,pay})=>{
 const bring=(who:string,id:string,code:string)=>call<string>(who,'set_friend($1,$2,$3)',[w,id,code]);await on(200);const code=(await wallet(owner,other)).code,mine=(await wallet()).code;assert.match(code,/^[0-9A-F]{7}$/)
 for(const who of [analyst,stranger])await assert.rejects(bring(who,lead,code),denied);assert.equal(await bring(owner,lead,mine),'same');assert.equal(await bring(owner,lead,'0000000'),'unknown');assert.equal(await bring(owner,lead,'x'),'unknown')
 for(let i=0;i<2;i++)assert.equal(await bring(owner,lead,' '+code.toLowerCase()),'saved');assert.equal(await bring(owner,other,mine),'same');const third=(await db.query<{id:string}>('select id from public.leads where tenant_id=$1 and id not in ($2,$3) limit 1',[w,lead,other])).rows[0].id;assert.equal(await bring(owner,lead,(await wallet(owner,third)).code),'already')
 await call(owner,'remove_friend($1,$2)',[w,lead]);assert.equal((await wallet()).by,null);await bring(owner,lead,code);assert.equal(await points(),0)
 const due=randomUUID(),a=randomUUID();await add(owner,due);await pay(owner,due,10000,'UTR0001',{entry:a});assert.deepEqual([await points(),await points(other)],[201,200]);await pay(owner,due,10000,'UTR0002');assert.deepEqual([await points(),await points(other)],[202,200])
 // A wrong entry takes the bonus from both, and the next payment brings it again.
 await call(owner,'undo_payment($1,$2)',[w,a]);assert.deepEqual([await points(),await points(other)],[1,0]);await pay(owner,due,10000,'UTR0003');assert.deepEqual([await points(),await points(other)],[202,200])
 await call(owner,'remove_friend($1,$2)',[w,lead]);assert.equal((await wallet()).by!.done,true);assert.equal((await wallet(owner,other)).brought,1);assert.equal(await bring(owner,lead,code),'saved')
 // Somebody who has paid before is not new.
 const old=randomUUID();await call(owner,'add_dues($1,$2,null,$3)',[w,third,JSON.stringify([{id:old,title:'Fee',amount:50000,due_on:'2099-01-05'}])]);await pay(owner,old,10000,'UTR0009');assert.equal(await bring(owner,third,code),'old')
 // An agent does not learn the name of a customer who is not theirs.
 const l=(await db.query<{version:number,assigned:string|null}>('select version,assigned from public.leads where id=$1',[other])).rows[0];if(l.assigned)await call(owner,'assign_lead($1,$2,$3,null)',[w,other,l.version]);assert.deepEqual((await wallet(agent)).by,{name:null,done:true})
 // Joining both people leaves one balance and no friend; erasing leaves nothing.
 const v=async(id:string)=>(await db.query<{version:number}>('select version from public.leads where id=$1',[id])).rows[0].version;await db.query("update public.leads set phone='+919811112222' where id=any($1)",[[lead,other]]);await call(owner,'merge_leads($1,$2,$3)',[w,other,JSON.stringify({[other]:await v(other),[lead]:await v(lead)})]);assert.equal(await points(other),402);assert.equal((await db.query('select from crm_fake.friends')).rows.length,0)
 await call(owner,'erase_lead($1,$2,$3)',[w,other,await v(other)]);assert.equal((await db.query('select from crm_fake.reward_entries where lead_id=$1',[other])).rows.length,0)
 await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w]);await db.query('select crm_fake.delete_closed()');for(const t of ['reward_settings','reward_entries','friends'])assert.equal((await db.query('select from crm_fake.'+t)).rows.length,0,t)
}))
