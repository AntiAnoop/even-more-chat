import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {answerQuestions} from '../server/assistant.ts'

// Where ad forms, the shop and the assistant meet.
const {owner,agent}=people
async function setup(){
 const d=await demoDatabase(),w=d.workspace,one=async<T=string>(sql:string,args:unknown[]=[])=>(await d.db.query<{v:T}>(sql,args)).rows[0]?.v
 return {...d,w,one}
}
test('the assistant quotes a product as it is now, and never one that is hidden',async()=>{
 const {db,call,w,one,ids}=await setup()
 try{
  const kit=randomUUID(),secret=randomUUID(),other=randomUUID()
  const save=(id:string,version:number|null,name:string,price:number,sale:number|null,stock:number|null,shown=true)=>call(owner,'save_product($1,$2,$3,$4,null,$5,$6,$7,$8,null,$9,null,false)',[w,id,version,name,'Fits everybody.',price,sale,stock,shown])
  await save(kit,null,'Quantum lantern',259900,199900,3);await save(secret,null,'Zebra lamp',100,null,3,false)
  // The same words in another workspace.
  await db.query("insert into public.tenants(id,name) values($1,'Elsewhere')",[other]);await db.query("insert into public.products(id,tenant_id,name,description,price,shown,created_by) values(gen_random_uuid(),$1,'Quantum lantern','Not ours',500,true,$2)",[other,ids[owner]])
  await call(owner,"save_assistant_settings($1,coalesce((assistant_page($1)->>'version')::integer,0),'suggest',$2,null)",[w,JSON.stringify({person:null,cap:50,hours:'any',opens:9,closes:18,notice:null})])
  const ask=async(words:string)=>{const id=randomUUID();await call(owner,"ask_assistant($1,null,$2,'test',$3,'en',null)",[w,id,words]);await answerQuestions(db);return call<{state:string,answer:string|null}>(owner,'assistant_result($1,$2)',[w,id])}
  const first=await ask('What is the price of the quantum lantern?')
  assert.equal(first.answer,'Hello! Quantum lantern: ₹1,999 (was ₹2,599). Available. Fits everybody.')
  await save(kit,0,'Quantum lantern',259900,null,0)
  assert.equal((await ask('What is the price of the quantum lantern?')).answer,'Hello! Quantum lantern: ₹2,599. Out of stock right now. Fits everybody.')
  assert.doesNotMatch((await ask('What is the price of the zebra lamp?')).answer??'',/zebra/i)
 }finally{await db.close()}
})
test('the latest decision counts, whether an ad form, a shop or a person passed it on',async()=>{
 const {db,call,w,one}=await setup()
 try{
  const form=randomUUID();await call(owner,"save_ad_form($1,$2,'Form',null,true,null,null,$3)",[w,form,JSON.stringify({question:'Offers?',answers:['Yes']})])
  const state=async(phone:string)=>one("select public.consent_state($1,(select id from public.leads where phone=$2 order by created_at limit 1)) v",[w,phone])
  const ad=(phone:string,said:string,ago:number)=>one("select crm_fake.receive_ad_lead($1,$2,$3,'Meeting Person',$4,clock_timestamp()-make_interval(mins=>$5),'{}',$6) v",[w,form,randomUUID(),phone,ago,JSON.stringify({'Offers?':said})])
  const cart=(phone:string,ago:number)=>one("select crm_fake.receive_cart($1,$2,'Meeting Person',$3,clock_timestamp()-make_interval(mins=>$4),$5,null,true,'Ticked the box') v",[w,randomUUID(),phone,ago,JSON.stringify([{name:'Bag',quantity:1,price:100}])])
  const [a,b,c,e]=['+919877700001','+919877700002','+919877700003','+919877700004']
  await cart(a,60);assert.equal(await state(a),'granted')
  assert.deepEqual((await db.query("select source,actor,said_at<at-interval '59 minutes' as earlier from public.consent_events where phone=$1",[a])).rows,[{source:'shop',actor:null,earlier:true}])
  await ad(a,'No',30);assert.equal(await state(a),'withdrawn')
  await cart(a,45);assert.equal(await state(a),'withdrawn','an older yes from the shop')
  await cart(a,10);assert.equal(await state(a),'granted','a newer yes from the shop')
  // A no on a form counts although there was nothing to take away yet.
  await ad(b,'No',30);await cart(b,45);assert.notEqual(await state(b),'granted');await cart(b,10);assert.equal(await state(b),'granted')
  // An older answer on a form changes nothing after a newer one from the shop.
  await cart(c,10);await ad(c,'No',30);assert.equal(await state(c),'granted')
  // A person's word, just now.
  await ad(e,'Yes',60);const lead=await one('select id v from public.leads where phone=$1',[e]);await call(owner,"record_consent($1,$2,$3,false,'By phone')",[w,lead,randomUUID()]);await cart(e,5);await ad(e,'Yes',4);assert.equal(await state(e),'withdrawn')
 }finally{await db.close()}
})
test('a welcome for an ad form cannot use the words of an order',async()=>{
 const {db,call,w}=await setup()
 try{
  const form=randomUUID(),tpl=randomUUID();await call(owner,"save_ad_form($1,$2,'Form',null,true,null,null,$3)",[w,form,JSON.stringify({question:'Offers?',answers:['Yes']})])
  await call(owner,"save_template($1,$2,null,'joined_order','en','marketing','Order {{number}}',$3)",[w,tpl,JSON.stringify({number:'1001'})]);await call(owner,'submit_template($1,$2,0)',[w,tpl]);await db.query('select crm_fake.review_templates()')
  await assert.rejects(call(owner,'start_ad_welcome($1,$2,$3,0,$4,$5)',[w,form,randomUUID(),tpl,JSON.stringify({number:{from:'order',part:'number'}})]),{code:'22023'})
  await assert.rejects(call(agent,'start_ad_welcome($1,$2,$3,0,$4,$5)',[w,form,randomUUID(),tpl,JSON.stringify({number:{from:'text',text:'1'}})]),{code:'42501'})
  await call(owner,'start_ad_welcome($1,$2,$3,0,$4,$5)',[w,form,randomUUID(),tpl,JSON.stringify({number:{from:'text',text:'1'}})])
 }finally{await db.close()}
})
