import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {amountOf,goodDate} from '../shared/deal.ts'

type Deal={id:string,title:string,amount:number|null,state:string,expected:string|null,version:number}
async function setup(){
 const d=await demoDatabase(),{call,workspace:w,db}=d
 const lead=async(name:string)=>(await db.query<{id:string,version:number}>('select id,version from public.leads where name=$1',[name])).rows[0]
 const list=(who:string,id:string)=>call<Deal[]>(who,'lead_deals($1,$2)',[w,id])
 const save=(who:string,id:string,deal:string,title:string,amount:number|null=null,due:string|null=null,expected:number|null=null)=>call(who,'save_deal($1,$2,$3,$4,$5,$6,$7)',[w,id,deal,expected,title,amount,due])
 const close=(who:string,id:string,deal:string,expected:number,result:string)=>call(who,'close_deal($1,$2,$3,$4,$5)',[w,id,deal,expected,result])
 return {...d,...people,w,lead,list,save,close}
}
test('one person has several deals, each closed on its own, within the scope of the lead',async()=>{
 const {db,call,w,lead,list,save,close,owner,agent,analyst}=await setup(),denied={code:'42501'},bad={code:'22023'},stale={code:'P0001'}
 try{
 const mira=await lead('Mira Example'),arjun=await lead('Arjun Example'),bba=randomUUID(),room=randomUUID()
 await save(agent,mira.id,bba,' BBA ',85000,'2027-06-01');await save(agent,mira.id,bba,'BBA',85000,'2027-06-01');await save(owner,mira.id,room,'Hostel')
 assert.deepEqual((await list(agent,mira.id)).map(d=>[d.title,d.amount,d.expected]),[['BBA',85000,'2027-06-01'],['Hostel',null,null]])
 await assert.rejects(save(agent,mira.id,bba,'Other'),bad)
 await close(agent,mira.id,bba,0,'won');await assert.rejects(close(agent,mira.id,bba,0,'lost'),stale);await assert.rejects(close(agent,mira.id,bba,1,'won'),stale)
 await save(agent,mira.id,room,'Hostel room',40000,null,0);await assert.rejects(save(agent,mira.id,room,'Old',1,null,0),stale)
 // A deal belongs to its own lead.
 await assert.rejects(save(owner,arjun.id,room,'Moved',1,null,1),denied);await assert.rejects(close(owner,arjun.id,room,1,'won'),denied)
 assert.deepEqual(await call(owner,'deal_report($1,30)',[w]),{open:1,open_amount:40000,won:1,won_amount:85000,lost:0})
 for(const [title,amount,due] of [['',1,null],['x'.repeat(101),1,null],['a\nb',1,null],['a',-1,null],['a',1000000001,null],['a',1,'1999-01-01']] as [string,number,string|null][])await assert.rejects(save(owner,mira.id,randomUUID(),title,amount,due),bad)
 await assert.rejects(save(analyst,mira.id,randomUUID(),'x'),denied);assert.deepEqual(await list(people.operator,mira.id),[])
 // Without the lead there is no access to its deals or their totals.
 await call(owner,'assign_lead($1,$2,$3,null)',[w,mira.id,mira.version])
 assert.deepEqual(await list(agent,mira.id),[]);assert.equal((await call<{open:number}>(agent,'deal_report($1,30)',[w])).open,0);await assert.rejects(save(agent,mira.id,randomUUID(),'x'),denied)
 assert.equal((await db.query("select from public.lead_activity where kind='deal' and lead_id=$1",[mira.id])).rows.length,4)
 }finally{await db.close()}
})
test('deals follow merging, export, erasing and the limit',async()=>{
 const {db,call,w,lead,list,save,owner}=await setup()
 try{
 const [a,b]=[await lead('Mira Example'),await lead('Arjun Example')];await db.query("update public.leads set phone='+919800000088' where id=any($1)",[[a.id,b.id]])
 await save(owner,a.id,randomUUID(),'One');await save(owner,b.id,randomUUID(),'Two')
 await call(owner,'merge_leads($1,$2,$3)',[w,a.id,JSON.stringify({[a.id]:a.version,[b.id]:b.version})]);assert.equal((await list(owner,a.id)).length,2)
 assert.deepEqual((await call<{deals:{title:string}[]}>(owner,'export_lead($1,$2)',[w,a.id])).deals.map(d=>d.title).sort(),['One','Two'])
 for(let i=0;i<48;i++)await save(owner,a.id,randomUUID(),'Deal '+i)
 await assert.rejects(save(owner,a.id,randomUUID(),'Too many'),{code:'54000'})
 await call(owner,'erase_lead($1,$2,$3)',[w,a.id,(await lead('Mira Example')).version]);assert.equal((await db.query('select from public.deals')).rows.length,0)
 }finally{await db.close()}
})
test('amounts and dates are read as people type them',()=>{
 assert.deepEqual(['45,000','₹ 45000','','1.5','-3','abc','2000000000'].map(amountOf),[45000,45000,null,undefined,undefined,undefined,undefined])
 assert.deepEqual(['2027-01-15','2027-02-30','15-01-2027'].map(goodDate),[true,false,false])
})
