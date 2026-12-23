import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people,showcase} from '../server/demo.ts'

test('a closed workspace sells nothing, and deleting it leaves nothing of the shop',async()=>{
 const d=await demoDatabase(),{db,call,workspace:w}=d,{owner,agent}=people
 try{
  await showcase(d);const one=async(sql:string)=>(await db.query<{v:string}>(sql)).rows[0]?.v
  const product=await one("select id v from public.products where shown and coalesce(stock,9)>1 order by code"),lead=await one("select id v from public.leads where name='Mira Example'"),thread=await one(`select id v from crm_fake.threads where lead_id='${lead}'`),order=await one('select id v from public.orders where number=1003')
  await call(agent,'send_product($1,$2,$3,$4,$5)',[w,thread,randomUUID(),product,''])
  const outside=(what:string)=>db.query(`select crm_fake.receive_${what}($1,'late','Late','+919811119999',now(),$2)`,[w,JSON.stringify([{name:'Bag',quantity:1,price:100}])]),state=()=>one('select count(*)||coalesce(sum(version)::text,\'\') v from public.orders')
  await call(owner,"close_workspace($1,'Demo Academy')",[w]);const before=await state()
  for(const [sql,args] of [["save_product($1,$2,null,'Late',null,'',100,null,null,null,true,null,false)",[w,randomUUID()]],[`save_order($1,$2,$3,null,$4,0,0,'','',${await one(`select coalesce(sale,price) v from public.products where id='${product}'`)})`,[w,lead,randomUUID(),JSON.stringify([{product,quantity:1}])]],[`move_order($1,$2,${await one('select version v from public.orders where number=1003')},'confirmed',true)`,[w,order]],['send_product($1,$2,$3,$4,$5)',[w,thread,randomUUID(),product,'']],['practice_cart($1,$2)',[w,randomUUID()]]] as [string,unknown[]][])assert.equal(await call(owner,sql,args).then(()=>'accepted',(e:{code:string,message:string})=>e.code+' '+e.message),'55000 workspace_closed',sql)
  for(const what of ['cart','order'])await outside(what).catch(()=>{})
  await db.query('select crm_fake.cart_events()');assert.equal(await state(),before);assert.equal(await one("select count(*)::int v from crm_fake.carts where external='late'"),0)
  await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w]);await db.query('select crm_fake.delete_closed()')
  for(const t of ['public.products','public.orders','public.order_lines','public.order_events','crm_fake.product_photos','crm_fake.sent_products','crm_fake.shop_settings','crm_fake.shop_seen','crm_fake.carts'])assert.equal(await one(`select count(*)::int v from ${t}`),0,t)
 }finally{await db.close()}
})
