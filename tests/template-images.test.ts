import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {tidy} from '../server/automation.ts'
import {picture,templates,type Header} from '../shared/marketing.ts'

const {owner,manager,agent,analyst}=people,MB=1024*1024
const png=(size=100,fill=1)=>{const b=Buffer.alloc(size,fill);Buffer.from('89504e470d0a1a0a','hex').copy(b);return b}
const jpeg=()=>{const b=Buffer.alloc(100,7);Buffer.from('ffd8ff','hex').copy(b);return b}
const refused={code:'42501'},invalid={code:'22023'},stale={code:'P0001'}
async function setup(){
 const demo=await demoDatabase(),{db,call,workspace:w}=demo
 const add=(data:Buffer|string|null,who:string=owner,request=randomUUID(),place=w)=>call<string>(who,'save_image($1,$2,$3)',[place,request,Buffer.isBuffer(data)?data.toString('base64'):data])
 const see=(image:string,who:string=owner,place=w)=>call(who,'read_image($1,$2)',[place,image])
 const save=(id:string,version:number|null,header:unknown,footer:string|null,place=w)=>call(owner,"save_template($1,$2,$3,'offer','en','marketing','Hello','{}','[]',$4,$5)",[place,id,version,header===null?null:JSON.stringify(header),footer])
 const read=async(id:string)=>templates.parse(await call(owner,'list_templates($1)',[w])).find(t=>t.id===id)!
 const images=async()=>(await db.query<{n:number}>('select count(*)::int n from crm_fake.images')).rows[0].n
 const age=()=>db.exec("update crm_fake.images set used_at=now()-interval '25 hours'")
 return {...demo,add,see,save,read,images,age}
}
const image=(id:string):Header=>({type:'image',image:id}),none:Header={type:'none'}

test('pictures are checked, stored once and private to the workspace',async()=>{
 const {db,call,workspace:w,add,see,images}=await setup()
 try{
 const id=await add(png());assert.equal(await add(png()),id);assert.equal(await add(png(),manager),id);assert.equal(await images(),1)
 assert.deepEqual(picture.parse(await see(id,manager)),{type:'image/png',data:png().toString('base64')})
 assert.equal(picture.parse(await see(await add(jpeg())))!.type,'image/jpeg')
 // A repeated request returns the same picture. The same request cannot carry another one.
 const request=randomUUID();assert.equal(await add(png(50),owner,request),request);assert.equal(await add(png(50),owner,request),request);await assert.rejects(add(png(51),owner,request),stale)
 const good=png().toString('base64')
 for(const bad of [null,'','abc','=AAA','iVBORw0KGgo=\n','iVBO Rw0KGgo',png(99).toString('base64')+'    ',good.slice(0,-1)+'!','data:image/png;base64,'+good,Buffer.from('GIF89a......'),Buffer.from('<svg xmlns="x"/>'),Buffer.from('ffd8','hex'),png(MB+1),png(MB*2)])await assert.rejects(add(bad),invalid)
 for(const who of [agent,analyst]){await assert.rejects(add(png(),who),refused);await assert.rejects(see(id,who),refused)}
 const second=await call<string>(owner,"create_workspace('Second School')")
 await assert.rejects(add(png(),manager,randomUUID(),second),refused);await assert.rejects(see(id,manager,second),refused);assert.equal(await see(id,owner,second),null)
 assert.notEqual(await add(png(),owner,randomUUID(),second),id)
 await assert.rejects(call(owner,'(select count(*) from crm_fake.images)'),refused)
 await call(owner,"close_workspace($1,'Demo Academy')",[w]);await assert.rejects(add(png(60)),{code:'55000'})
 }finally{await db.close()}
})
test('a full workspace gets its own clear answer',async()=>{
 const {db,call,add}=await setup()
 try{
 for(let i=1;i<10;i++)await add(png(MB,i))
 const last=await add(png(MB-100,10));await assert.rejects(add(png(101)),{code:'54000',message:'picture_space_full'})
 assert.equal(await add(png(MB-100,10)),last);await add(png(100))
 const second=await call<string>(owner,"create_workspace('Second School')");await add(png(101),owner,randomUUID(),second)
 }finally{await db.close()}
})
test('header and footer are checked, kept by older apps and frozen after submission',async()=>{
 const {db,call,workspace:w,add,save,read}=await setup(),id=randomUUID(),text=(t:unknown)=>({type:'text',text:t})
 try{
 const second=await call<string>(owner,"create_workspace('Second School')"),foreign=await add(png(),owner,randomUUID(),second),own=await add(png())
 for(const bad of [[],'none',{},{type:'video'},{...none,text:'x'},text(''),text(' a'),text('x'.repeat(61)),text('Hi {{name}}'),text('a\nb'),text(5),{...text('a'),image:own},{type:'image'},image('x'),image(foreign),image(randomUUID())])
   await assert.rejects(save(randomUUID(),null,bad,null),invalid,JSON.stringify(bad))
 for(const bad of ['x'.repeat(61),'Hi {{name}}','a\nb'])await assert.rejects(save(randomUUID(),null,null,bad),invalid)
 await save(id,null,image(own),'Demo Academy');await save(id,null,image(own),'Demo Academy')
 await assert.rejects(save(id,null,none,'Demo Academy'),stale);await assert.rejects(save(id,null,image(own),'Other'),stale)
 const seen=async()=>{const t=await read(id);return [t.header,t.footer]}
 assert.deepEqual(await seen(),[image(own),'Demo Academy'])
 // An installed app that knows neither must not remove them.
 await call(owner,"save_template($1,$2,0,'offer','en','marketing','Hello','{}')",[w,id]);assert.deepEqual(await seen(),[image(own),'Demo Academy'])
 await save(id,1,text('x'.repeat(60)),'');assert.deepEqual(await seen(),[text('x'.repeat(60)),''])
 await assert.rejects(save(id,1,none,''),stale);await save(id,2,none,'Bye');assert.deepEqual(await seen(),[none,'Bye'])
 await save(id,3,image(own),null);await call(owner,'submit_template($1,$2,4)',[w,id])
 await assert.rejects(save(id,5,none,''),stale);await db.query('select crm_fake.review_templates()');await assert.rejects(save(id,6,none,''),stale);assert.deepEqual(await seen(),[image(own),'Bye'])
 // An app that sends neither still creates a plain template.
 const plain=randomUUID();await call(owner,"save_template($1,$2,null,'plain','en','marketing','Hello','{}')",[w,plain]);const t=await read(plain);assert.deepEqual([t.header,t.footer],[none,''])
 }finally{await db.close()}
})
test('clean-up removes only pictures nothing has used for a day, and deletion removes all',async()=>{
 const {db,call,workspace:w,add,save,images,age}=await setup(),id=randomUUID()
 try{
 const used=await add(png());await add(jpeg());await save(id,null,image(used),null)
 await tidy(db as never);assert.equal(await images(),2)
 // Pictures in use never take up the places in a small batch.
 await age();await db.query("update crm_fake.images set used_at=now()-interval '9 days' where id=$1",[used]);await db.query('select crm_fake.clean_up(1)');assert.equal(await images(),1)
 await assert.rejects(db.query('delete from crm_fake.images where id=$1',[used]),{code:'23503'})
 // Taken off the draft: it stays one more day. Choosing the same file again also starts a new day.
 await save(id,0,none,null);await tidy(db as never);assert.equal(await images(),1)
 await age();await add(png());await tidy(db as never);assert.equal(await images(),1)
 await age();await tidy(db as never);assert.equal(await images(),0)
 const second=await call<string>(owner,"create_workspace('Second School')");await add(png(),owner,randomUUID(),second)
 await add(png(70));await save(id,1,image(await add(png())),null)
 await call(owner,"close_workspace($1,'Demo Academy')",[w]);await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w])
 assert.equal((await tidy(db as never)).deleted,w);assert.deepEqual((await db.query('select tenant_id from crm_fake.images')).rows,[{tenant_id:second}])
 }finally{await db.close()}
})
test('exports name the header and footer without picture bytes, and erasing a lead keeps the template',async()=>{
 const {db,call,workspace:w,add,save,read,images,age}=await setup(),id=randomUUID(),campaign=randomUUID()
 try{
 const shown=await add(png(5000));await save(id,null,image(shown),'Demo Academy');await call(owner,'submit_template($1,$2,0)',[w,id]);await db.query('select crm_fake.review_templates()')
 const lead=await call<string>(owner,"capture_lead($1,$2,'Tara Example','+919812345678',null,null)",[w,randomUUID()])
 await call(owner,"record_consent($1,$2,$3,true,'Asked at the desk')",[w,lead,randomUUID()])
 await call(owner,"save_campaign($1,$2,null,'January',$3,null,null,'{}')",[w,campaign,id])
 const p=await call<{ready:number,version:number,digest:string}>(owner,'preview_campaign($1,$2)',[w,campaign]);assert.equal(p.ready,1)
 await call(owner,'confirm_campaign($1,$2,$3,$4,null)',[w,campaign,p.version,p.digest])
 await age();await tidy(db as never);assert.equal(await images(),1)
 type File={campaigns:{header:Header,text:string,footer:string|null}[]}
 const file=await call<File>(owner,'export_lead($1,$2)',[w,lead]);assert.equal(file.campaigns.length,1)
 const {header,text,footer}=file.campaigns[0];assert.deepEqual([header,text,footer],[image(shown),'Hello','Demo Academy'])
 const all=JSON.stringify(await call(owner,'export_workspace($1,null)',[w]));assert.ok(all.includes(shown)&&all.includes('Demo Academy')&&!all.includes('iVBORw0KGgo'))
 await call(owner,"control_campaign($1,$2,$3,'cancel')",[w,campaign,p.version+1])
 await call(owner,'erase_lead($1,$2,(select version from leads where id=$2))',[w,lead]);assert.deepEqual((await read(id)).header,image(shown));assert.equal(await images(),1)
 }finally{await db.close()}
})
