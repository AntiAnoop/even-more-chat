import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'

const {owner,agent}=people,denied={code:'42501'}
type Report={orders:number,counted:number,sales:number,discount:number,refunds:number,products:{name:string,pieces:number,money:number}[],coupons:{code:string,orders:number,given:number,sales:number}[],reasons:{reason:string,returns:number}[]}
test('sales, products, coupons and returns add up',async()=>{
 const {db,call,workspace:w,ids}=await demoDatabase()
 try{
 const report=(who=owner,days=30)=>call<Report>(who,'sales_report($1,$2)',[w,days]),before=await report(),one=async<T>(sql:string,args:unknown[]=[])=>(await db.query<T>(sql,args)).rows[0]
 assert.equal(before.orders,0)
 await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'offers',shown:true}])])
 const day=(await one<{d:string}>('select crm_fake.today($1)::text d',[w])).d;await call(owner,"save_offer($1,$2,null,'Ten','',$3,$3,null,$4)",[w,randomUUID(),day,JSON.stringify({code:'TEN',percent:10,minimum:0,once:false})])
 const shirt=randomUUID(),cap=randomUUID();await call(owner,"save_product($1,$2,null,'Shirt',null,'',100000,null,null,null,true,null,false)",[w,shirt]);await call(owner,"save_product($1,$2,null,'Cap',null,'',50000,null,null,null,true,null,false)",[w,cap]);await call(owner,'save_choices($1,$2,0,$3)',[w,shirt,JSON.stringify([{size:'S',stock:20},{size:'M',stock:20}])])
 const sizes=(await db.query<{id:string}>('select id from public.products where parent_id=$1 order by place',[shirt])).rows.map(r=>r.id),mira=randomUUID()
 await call(owner,"capture_lead($1,$2,'Nila Shopper','+919811330001',null,null)",[w,mira])
 const version=async(id:string)=>(await one<{version:number}>('select version from public.orders where id=$1',[id])).version,move=async(id:string,to:string)=>call(owner,'move_order($1,$2,$3,$4,true)',[w,id,await version(id),to])
 const buy=async(items:[string,number][],total:number,coupon:string|null=null)=>{const id=randomUUID();await call(owner,"save_order($1,$2,$3,null,$4,0,0,'','',$5,$6)",[w,mira,id,JSON.stringify(items.map(([product,quantity])=>({product,quantity}))),total,coupon]);return id}
 const a=await buy([[sizes[0],2],[cap,1]],225000,'TEN'),b=await buy([[sizes[1],1]],100000),gone=await buy([[cap,4]],200000,null);await move(gone,'cancelled')
 let r=await report();assert.deepEqual([r.orders,r.counted,r.sales,r.discount,r.refunds],[3,2,325000,25000,0]);assert.deepEqual(r.products,[{name:'Shirt',money:300000,pieces:3},{name:'Cap',money:50000,pieces:1}]);assert.deepEqual(r.coupons,[{code:'TEN',given:25000,sales:225000,orders:1}])
 assert.equal((await call<{revenue:number}>(owner,'shop_summary($1,30)',[w])).revenue,r.sales)
 // One shirt comes back for money: fewer pieces, and the refund beside the sales.
 await call(owner,"mark_order_paid($1,$2,$3,'cod')",[w,a,await version(a)]);for(const to of ['confirmed','delivered'])await move(a,to);const line=(await one<{id:string}>('select id from public.order_lines where order_id=$1 and quantity=2',[a])).id,back=randomUUID()
 await call(owner,"ask_return($1,$2,$3,$4,'refund','size','',$5)",[w,a,await version(a),back,JSON.stringify([{line,quantity:1}])]);await call(owner,"move_return($1,$2,0,'approved',null,90000,$3,null,null,null)",[w,back,day]);assert.equal((await report()).refunds,0);await call(owner,"move_return($1,$2,1,'received',null,null,null,true,null,null)",[w,back])
 r=await report();assert.deepEqual([r.sales,r.refunds,r.products[0].pieces],[325000,90000,2]);assert.deepEqual(r.reasons,[{reason:'size',returns:1}])
 // An older order, another person's leads and strangers.
 await db.query("update public.orders set created_at=now()-interval '40 days' where id=$1",[b]);assert.equal((await report()).orders,2);assert.equal((await report(owner,90)).orders,3);await db.query('update public.memberships set sees_all=false where tenant_id=$1 and user_id=$2',[w,ids[agent]]);assert.equal((await report(agent)).orders,0)
 await assert.rejects(report(applicants.sunrise),denied);await assert.rejects(report(owner,8),{code:'22023'})
 }finally{await db.close()}
})
