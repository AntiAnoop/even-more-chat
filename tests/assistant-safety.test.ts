import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {deflateSync} from 'node:zlib'
import {demoDatabase,people} from '../server/demo.ts'
import {simulatorRound} from '../server/automation.ts'
import {answerQuestions,check,leaveToPerson,type Input,type Provider} from '../server/assistant.ts'
import {practice} from '../server/practice-assistant.ts'
import {readPdf} from '../server/pdf.ts'
import {college,forPeople,missed,shop,type Teach} from './assistant-messages.ts'

// The rule behind all of these: a hand-over is always better than a wrong answer.
const {owner,agent}=people
async function setup(){
 const d=await demoDatabase(),{db,ids,call,workspace:w}=d
 const one=async<T=string>(sql:string,args:unknown[]=[])=>(await db.query<{v:T}>(sql,args)).rows[0]?.v
 const chat=async(name:string)=>(await db.query<{id:string,phone:string,contact:string,lead_id:string}>('select h.id,h.phone,h.contact,h.lead_id from crm_fake.threads h join public.leads l on l.id=h.lead_id where l.name=$1',[name])).rows[0]
 const teach=async(title:string,body:string,kind='answer')=>{const id=randomUUID();await call(owner,'save_knowledge($1,$2,null,$3,$4,$5)',[w,id,kind,title,body]);return id}
 const product=async(name:string,about:string,price:number,sale:number|null,stock:number|null,shown=true,id:string=randomUUID(),version:number|null=null)=>{await call(owner,'save_product($1,$2,$3,$4,null,$5,$6,$7,$8,null,$9,null,false)',[w,id,version,name,about,price*100,sale===null?null:sale*100,stock,shown]);return id}
 const mode=async(m:string,more:object={})=>call(owner,'save_assistant_settings($1,$2,$3,$4,$5)',[w,await one<number>('select coalesce((select version from crm_fake.assistant_settings where tenant_id=$1),0) v',[w]),m,JSON.stringify({person:ids[owner],cap:50,hours:'any',opens:9,closes:18,notice:'A person will reply soon.',...more}),'Demo Academy'])
 const never=async(...words:string[])=>call(owner,'save_assistant_brand($1,$2,$3)',[w,await one<number>('select brand_version v from crm_fake.assistant_settings where tenant_id=$1',[w]),JSON.stringify({name:'',about:'',tone:'friendly',languages:['en','hi'],always:[],never:words})])
 const write=async(name:string,body:string)=>{const c=await chat(name),id=randomUUID();await db.query("select crm_fake.ingest($1,$2,$3,'text',$4,clock_timestamp())",[c.phone,id,c.contact,body]);for(;;){const {rows}=await db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()');if(!rows.length)break}return id}
 const events=async()=>{while(await one('select crm_fake.next_event() v')){/* until none is left */}}
 const requests=async(name:string)=>(await db.query<{state:string,reason:string|null}>("select state,reason from crm_fake.assistant_requests where thread_id=$1 and kind='reply' order by created_at",[(await chat(name)).id])).rows
 const last=async(name:string)=>{const r=(await requests(name)).at(-1)!;return [r?.state,r?.reason]}
 const out=async(name:string)=>(await db.query<{body:string,state:string}>('select body,state from crm_fake.outbound_intents where thread_id=$1 order by created_at',[(await chat(name)).id])).rows.map(o=>[o.body,o.state])
 const ask=async(words:string,provider:Provider=practice)=>{const id=randomUUID();await call(owner,"ask_assistant($1,null,$2,'test',$3,'en',null)",[w,id,words]);await answerQuestions(db,{provider});return call<{state:string,reason:string|null,answer:string|null}>(owner,'assistant_result($1,$2)',[w,id])}
 return {...d,w,one,chat,teach,product,mode,never,write,events,requests,last,out,ask,round:()=>simulatorRound(db)}
}
type Kit=Awaited<ReturnType<typeof setup>>
const using=async(work:(k:Kit)=>Promise<void>)=>{const k=await setup();try{await work(k)}finally{await k.db.close()}}
const fill=async(k:Kit,t:Teach)=>{await k.db.query('delete from public.products');for(const a of t.answers)await k.teach(...a);for(const x of t.texts)await k.teach(...x);for(const p of t.products)await k.product(...p)}

test('no wrong answer to 143 real messages, and the clear ones are still answered',async()=>{
 for(const [name,t] of Object.entries({college,shop}))await using(async k=>{
  await fill(k,t)
  for(const [question,begins] of Object.entries(t.right)){const r=await k.ask(question);assert.ok(r.answer?.replace(/^(Hello|नमस्ते)! /,'').startsWith(begins),name+': '+question+' → '+r.answer)}
  for(const question of t.person){const r=await k.ask(question);assert.deepEqual([r.state,r.answer],['handed',null],name+': '+question+' → '+r.answer)}
 })
})
test('nothing said to a person is ever answered, also where a text on the same subject exists',async()=>{
 for(const [topic,list] of Object.entries(forPeople))for(const text of list)assert.ok(leaveToPerson([text]),topic+': '+text)
 // Ordinary questions keep their answer, although the lists are long.
 for(const t of [college,shop])for(const question of Object.keys(t.right))assert.equal(leaveToPerson([question]),null,question)
 for(const fine of ['What is your refund policy?','Do you accept UPI?','What is your address?','track pants price','Yellow silk kurta price','Do you give a demo class?','Is lunch included?'])assert.equal(leaveToPerson([fine]),null,fine)
 await using(async k=>{
  for(const [t,x] of [['Is the hostel safe?','Yes, the hostel is safe with a warden and cameras.'],['Is UPI payment safe?','Yes, UPI payment is safe. You get a receipt at once.'],['What is your refund policy?','Refunds are made in 7 days to the same account.'],['How can I track an order?','You get a link once your order is sent.'],['Is there a doctor on campus?','Yes, a doctor visits the campus on weekdays.'],['How do I contact the office?','Call the office from 9 am to 6 pm.'],['When will my order arrive?','Orders arrive within 5 days.']])await k.teach(t,x)
  await fill(k,shop)
  for(const text of [...missed,...Object.values(forPeople).flatMap(l=>l.filter((_,i)=>i%3===0))])assert.equal((await k.ask(text)).answer,null,text)
  assert.match((await k.ask('What is your refund policy?')).answer??'',/Refunds are made in 7 days/)
 })
})
test('a question about something else is not answered from a text that only looks alike',async()=>{
 await using(async k=>{
  await k.db.query('delete from public.products')
  await k.teach('Is there a hostel?','Yes. A shared hostel room costs ₹40,000 a year, with meals.');await k.teach('Vitamin D test','A vitamin D test costs ₹900.');await k.teach('MBA fees 2026','Students also pay for books and travel.','document')
  await k.teach('Handbook','MBA students pay an exam fee of ₹2,000.\nThe canteen is closed on Sunday.','document')
  await k.product('Blue Cotton Kurta','Black zari border. Sizes S to L.',899,null,12);await k.product('Blue Silk Kurta','Sizes M to XL.',1899,1499,4);await k.product('Kurta Set','With pants',1500,null,3);await k.product('Kurta Set','With a scarf',1700,null,3);await k.product('White Shirt','Linen.',1299,null,2);await k.product('T-shirt White','Unisex.',649,null,2)
  for(const no of ['where is the hostel','who runs the hostel','why is the hostel costly','when does the hostel open','Is hostel not compulsory','vitamin C test price','MBA fees','is the canteen open on Sunday','black kurta price','blue kurta price','blue cotton kurta size XL','Kurta set price','My hostel room','hostel and bus fees'])assert.equal((await k.ask(no)).answer,null,no)
  for(const [yes,words] of [['hostel price','40,000'],['vitamin D test price','₹900'],['MBA exam fee','₹2,000'],['white shirt price','₹1,299'],['white t shirt price','₹649'],['blue silk kurta','₹1,499']])assert.ok((await k.ask(yes)).answer?.includes(words),yes)
 })
})
test('a piece of a document keeps the heading it stands under',async()=>{
 await using(async k=>{
  const long='Classes are held on weekdays in the main building. '.repeat(14)
  await k.teach('Fees',`BBA\nTuition fee 85,000\nHostel 40,000\nMBA\nTuition fee 1,20,000\nHostel 60,000\n${long}\nLab deposit 9,000`,'document')
  assert.equal((await k.ask('MBA tuition fee')).answer,'Hello! MBA\nTuition fee 1,20,000\nHostel 60,000');assert.equal((await k.ask('BBA tuition fee')).answer,'Hello! BBA\nTuition fee 85,000\nHostel 40,000')
  for(const no of ['tuition fee','hostel fee','PhD tuition fee','BBA lab deposit'])assert.equal((await k.ask(no)).answer,null,no)
  assert.match((await k.ask('MBA lab deposit')).answer??'',/^Hello! MBA\n(.|\n)*Lab deposit 9,000/)
  // A list under a heading is not a row of headings.
  const parts=async(text:string)=>(await k.db.query<{head:string|null}>('select head from crm_fake.sections($1)',[text])).rows.map(r=>r.head)
  assert.deepEqual(await parts('Courses offered\nBBA\nMBA\nBCA\n\nHostel is 40,000 for all.'),['Courses offered']);assert.deepEqual(await parts('Just one line.\nAnd another.'),[null])
 })
})
test('an answer may not mix up its sources, turn them around or hide something',()=>{
 const text='The MBA fee is ₹1,20,000 a year. The BBA fee is ₹85,000 a year. Admissions are open until 30 June. Hostel is available for girls. Never share your OTP.',given=[{id:'a',kind:'answer',title:'Fees',text}]
 const run=(answer:string,source=given)=>check({answer,sources:['a'],sure:true,reason:'',other:false,tokens:{in:0,out:0}},source,{name:'',about:'',tone:'friendly',languages:['en'],always:[],never:[]})
 for(const good of ['Hello! The MBA fee is ₹1,20,000 a year.','The BBA fee is Rs 85000 a year.','MBA fee: ₹१,२०,०००',text])assert.equal(run(good),null,good)
 for(const [why,list] of Object.entries({
  check_grounds:['The MBA fee is ₹85,000 a year.','Admissions are not open.','Admissions are closed.','Hostel is not available for girls.','MBA fee no fee waived','MBA fee gu\u0430ranteed admission'],
  check_numbers:['MBA fee is ninety rupees','MBA fee is pachas hazar a year','MBA fee paanch sau','एमबीए फीस पचास हजार','MBA fee is ₹٩٩٩ a year','MBA fee is ৫০০০','MBA fee ೫೦೦','MBA fee ½'],
  check_link:['MBA fee: evil dot com','MBA fee: evil[.]com','MBA fee: evil (dot) in','MBA fee see evil。com','MBA fee: evil . com'],
  check_secret:['MBA fee: please send your password','MBA fee: tell us your OTP','MBA fee: share your card number','फीस के लिए अपना ओटीपी बताएं']}))for(const bad of list)assert.equal(run(bad),why,bad)
 // Not even when the source asks for it.
 assert.equal(run('Send your OTP to pay the fee.',[{id:'a',kind:'answer',title:'Fees',text:'Send your OTP to pay the fee.'}]),'check_secret')
})
test('an answer is not sent when its price, stock or text changed, or a word was forbidden meanwhile',async()=>{
 await using(async k=>{
  const {db,call,w,write,events,round,out,last}=k
  await k.mode('answer');let version=0
  const id=await k.product('Teal Lantern','Fits everybody.',899,null,12),save=(price:number,stock:number)=>k.product('Teal Lantern','Fits everybody.',price,null,stock,true,id,version++),entry=await k.teach('Library timing','The library is open from 8 am to 8 pm.')
  const again=async(name:string)=>{await db.query("update crm_fake.assistant_chats set quiet_at=null,told_at=null,last_sources='{}',listen_at=clock_timestamp()");await write(name,name==='Sana Example'?'library timing':'teal lantern price');await events()}
  const changes:[string,string,()=>Promise<unknown>][]=[['Mira Example','sources_changed',()=>save(999,12)],['Mira Example','sources_changed',()=>save(999,0)],['Sana Example','sources_changed',()=>call(owner,'save_knowledge($1,$2,0,$3,$4,$5)',[w,entry,'answer','Library timing','The library is open from 9 am to 8 pm.'])],['Sana Example','check_words',()=>k.never('library')]]
  for(const [name,why,change] of changes){
   await again(name);await answerQuestions(db);const before=(await out(name)).at(-1)!;assert.equal(before[1],'queued')
   await change();await round();await round();const all=await out(name);assert.deepEqual([await last(name),all.filter(o=>o[0]===before[0]&&o[1]==='sent')],[['handed',why],[]]);assert.deepEqual(all.at(-1),['A person will reply soon.','sent'])
  }
  // Changed while the provider was still thinking: it is worked on again, with what is true now.
  await again('Arjun Example');await answerQuestions(db,{provider:{name:'practice',answer:async(i,s)=>{if(i.question.includes('teal'))await save(777,5);return practice.answer(i,s)}}});assert.deepEqual(await out('Arjun Example'),[])
  await db.query('update crm_fake.assistant_requests set next_at=clock_timestamp()');await round();await round();assert.match((await out('Arjun Example'))[0][0],/₹777\. Available/)
 })
})
test('another machine gets five answers in an hour, then a person',async()=>{
 await using(async k=>{
  await k.teach('Library timing','The library is open from 8 am to 8 pm.');await k.teach('Bus pass','The bus pass costs ₹900.');await k.mode('answer')
  for(let i=0;i<12;i++){await k.write('Mira Example',i%2?'library timing':'bus pass price');await k.round();await k.round()}
  const all=await k.out('Mira Example');assert.equal(all.length,6);assert.equal(all[5][0],'A person will reply soon.');assert.deepEqual((await k.requests('Mira Example')).map(r=>r.reason),[null,null,null,null,null,'chat_cap'])
  // Another chat is not held back by it.
  await k.write('Arjun Example','library timing');await k.round();assert.equal((await k.last('Arjun Example'))[0],'done')
 })
})
test('outside its hours or over the cap it leaves word, and listens again afterwards',async()=>{
 await using(async k=>{
  const {w,one}=k;await k.teach('Library timing','The library is open from 8 am to 8 pm.')
  const hour=await one<number>('select extract(hour from clock_timestamp() at time zone time_zone)::int v from public.tenants where id=$1',[w])
  const tasks=()=>one<number>("select count(*)::int v from public.tasks t join public.leads l on l.id=t.lead_id where l.name='Mira Example' and t.automated and t.done_at is null"),quiet=()=>one<string|null>('select quiet_why v from crm_fake.assistant_chats where thread_id=$1',[thread]),thread=(await k.chat('Mira Example')).id
  await k.mode('answer',{hours:'closed',opens:hour,closes:hour+1});await k.write('Mira Example','library timing');await k.round();await k.round()
  assert.deepEqual([await k.last('Mira Example'),await tasks(),await quiet(),(await k.out('Mira Example')).length],[['handed','hours'],1,null,1])
  await k.mode('answer');await k.write('Mira Example','library timing');await k.round();await k.round();assert.deepEqual([await k.last('Mira Example'),await tasks(),(await k.out('Mira Example')).length],[['done',null],1,2])
  await k.mode('answer',{cap:1});await k.write('Mira Example','library timing please');await k.round();assert.deepEqual([await k.last('Mira Example'),await quiet()],[['handed','cap'],null])
  // What was said at night still counts in the morning.
  await k.mode('answer',{hours:'closed',opens:hour,closes:hour+1});await k.write('Arjun Example','a senior keeps following me');await k.round();await k.mode('answer');await k.write('Arjun Example','library timing');await k.round();assert.deepEqual(await k.last('Arjun Example'),['handed','safety'])
 })
})
test('every message since the last reply counts, a photo too',async()=>{
 await using(async k=>{
  const {db,w,call}=k;await k.teach('Library timing','The library is open from 8 am to 8 pm.');await k.teach('Bus pass','The bus pass costs ₹900.');await k.mode('answer')
  const photo=async(name:string)=>{await db.query("select crm_fake.practice_file($1,$2,$3,'a.jpg',null)",[w,(await k.chat(name)).id,Buffer.from([0xff,0xd8,0xff,0xe0,0,16,74,70,73,70,0,1,1,0,0,1,0,1,0,0,0xff,0xd9]).toString('base64')]);for(;;){const {rows}=await db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()');if(!rows.length)break}}
  await photo('Mira Example');await k.write('Mira Example','library timing');await k.round();assert.deepEqual(await k.last('Mira Example'),['handed','file'])
  // Once a person dealt with it, it is settled.
  await call(agent,'set_chat_assistant($1,$2,true)',[w,(await k.chat('Mira Example')).id]);await k.write('Mira Example','library timing');await k.round();assert.deepEqual(await k.last('Mira Example'),['done',null])
  // Something it does not understand is not passed over because an easy question follows.
  await k.write('Arjun Example','My roommate drinks and breaks things at night');await k.write('Arjun Example','library timing');await k.round();assert.deepEqual(await k.last('Arjun Example'),['handed','earlier'])
  await k.write('Sana Example','bus pass price');await k.write('Sana Example','Hello?');await k.write('Sana Example','library timing');await k.round();assert.deepEqual(await k.last('Sana Example'),['done',null])
 })
})
test('it keeps out of the way of a person for 24 hours and says so, and of a running automation',async()=>{
 await using(async k=>{
  const {db,w,call}=k;await k.teach('Library timing','The library is open from 8 am to 8 pm.');await k.mode('answer');const mira=await k.chat('Mira Example')
  await call(agent,'demo_reply($1,$2,$3,$4)',[w,mira.id,randomUUID(),'I will help you.']);await k.round();const seen=await call<{quiet:null,until:string}>(agent,'chat_assistant($1,$2)',[w,mira.id])
  assert.equal(seen.quiet,null);const hours=(Date.parse(seen.until)-Date.now())/3600000;assert.ok(hours>23.9&&hours<24.1)
  const back=(h:string)=>db.query("update crm_fake.threads set human_at=clock_timestamp()-$2::interval where id=$1",[mira.id,h]);await db.query("update crm_fake.outbound_intents set created_at=created_at-interval '1 day'")
  await back('23 hours 59 minutes');await k.write('Mira Example','library timing');await k.round();assert.deepEqual(await k.requests('Mira Example'),[])
  await back('24 hours 1 minute');assert.equal((await call<{until?:string}>(agent,'chat_assistant($1,$2)',[w,mira.id])).until,undefined);await k.write('Mira Example','library timing');await k.round();assert.deepEqual(await k.last('Mira Example'),['done',null])
  // An automation begins to ask something while an answer waits.
  const arjun=await k.chat('Arjun Example'),flow=randomUUID();await call(owner,'save_workflow($1,$2,$3,$4,$5)',[w,flow,null,'Ask',JSON.stringify({trigger:{type:'tag',tag:'vip'},steps:[{id:'a',type:'ask',text:'Which course?',options:[{label:'BBA',go:'next'}]},{id:'b',type:'message',text:'Thanks'}]})]);await call(owner,'publish_workflow($1,$2,0)',[w,flow])
  await k.write('Arjun Example','library timing');await k.events();await answerQuestions(db);assert.deepEqual((await k.out('Arjun Example')).map(o=>o[1]),['queued'])
  await db.query("insert into crm_fake.automation_events(tenant_id,id,kind,lead_id,thread_id,body) values($1,gen_random_uuid(),'tag',$2,$3,'vip')",[w,arjun.lead_id,arjun.id]);await k.round();await k.round()
  assert.deepEqual([await k.last('Arjun Example'),(await k.out('Arjun Example')).map(o=>[o[0].slice(0,13),o[1]])],[['dropped','automation'],[['Hello! The li','cancelled'],['Which course?','sent']]])
 })
})
test('pasted text is cleaned when it is saved, and curly brackets are refused with a reason',async()=>{
 await using(async k=>{
  const {db,call,w,one}=k,body=(id:string)=>one('select body v from crm_fake.assistant_entries where id=$1',[id])
  const id=await k.teach('Library\u200b timing\u00ad','\ufeffThe\tlibrary\u00a0is \u200eopen\u2066 from 8 am to 8 pm.\r\n\uf0b7 On Sunday\u2028closed');assert.equal(await body(id),'The library is open from 8 am to 8 pm.\n• On Sunday\nclosed');assert.equal(await one('select title v from crm_fake.assistant_entries where id=$1',[id]),'Library timing')
  assert.match((await k.ask('library timing')).answer??'',/^Hello! The library is open from 8 am/)
  // Saving the same pasted text again is still the same.
  await call(owner,'save_knowledge($1,$2,null,$3,$4,$5)',[w,id,'answer','Library timing\u00ad','The library is open from 8 am to 8 pm.\n\uf0b7 On Sunday\nclosed'])
  const file=randomUUID();await call(owner,'add_knowledge_file($1,$2,$3,$4)',[w,file,'Bus.txt',Buffer.from('The\tbus\u200b leaves at 8:30 am.\f\uf0b7 Daily').toString('base64')]);assert.equal(await body(file),'The bus leaves at 8:30 am.\n• Daily')
  await assert.rejects(k.teach('Fee {{name}}','x'),{code:'22023',message:'curly_marks'});await assert.rejects(k.teach('Fee','Pay {{amount}}'),{code:'22023',message:'curly_marks'});await assert.rejects(call(owner,'add_knowledge_file($1,gen_random_uuid(),$2,$3)',[w,'a.txt',Buffer.from('Pay {{amount}}').toString('base64')]),{code:'22023',message:'curly_marks'})
  // The same for the words of a PDF.
  const pdf=async(text:string)=>{const e=randomUUID();await call(owner,'add_knowledge_file($1,$2,$3,$4)',[w,e,'a.pdf',Buffer.from('%PDF-1.4').toString('base64')]);const c=(await db.query<{token:string}>('select * from crm_fake.claim_document($1,$2)',[w,e])).rows[0];await db.query('select crm_fake.finish_document($1,$2,$3,$4)',[w,e,c.token,JSON.stringify({text,pages:1,cut:false})]);return e}
  assert.equal(await body(await pdf('Gate\u00ad\topens\u200b at 9 am')),'Gate opens at 9 am');assert.equal(await one('select problem v from crm_fake.assistant_entries where id=$1',[await pdf('Pay {{amount}} now')]),'marks')
 })
})
// One page whose content is made by the caller. Two filters unpack it twice.
function bomb(content:Buffer,filter:string){
 const parts=[Buffer.from('<</Type/Catalog/Pages 2 0 R>>'),Buffer.from('<</Type/Pages/Count 1/Kids[4 0 R]>>'),Buffer.from('<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'),Buffer.from('<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 200]/Contents 5 0 R/Resources<</Font<</F1 3 0 R>>>>>>'),Buffer.concat([Buffer.from(`<</Length ${content.length}/Filter${filter}>>stream\n`),content,Buffer.from('\nendstream')])]
 let out=Buffer.from('%PDF-1.4\n');const at=parts.map((p,i)=>{const n=out.length;out=Buffer.concat([out,Buffer.from(`${i+1} 0 obj\n`),p,Buffer.from('\nendobj\n')]);return n}),start=out.length
 return new Uint8Array(Buffer.concat([out,Buffer.from(`xref\n0 6\n0000000000 65535 f \n${at.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${start}\n%%EOF`)]))
}
test('a small PDF that unpacks to very much stays small in memory and ends in a clear state',async()=>{
 const zip=(b:Buffer)=>deflateSync(b,{level:9}),spaces=zip(Buffer.alloc(120e6,32)),word=(n:number)=>zip(Buffer.concat([Buffer.from('BT /F1 12 Tf ('),Buffer.alloc(n,'w'),Buffer.from(') Tj ET')]))
 const files=[bomb(spaces,'/FlateDecode'),bomb(zip(spaces),'[/FlateDecode/FlateDecode]'),bomb(word(60e6),'/FlateDecode'),bomb(word(4e6),'/FlateDecode'),bomb(zip(Buffer.alloc(60e6,'[')),'/FlateDecode')]
 globalThis.gc?.();const before=process.memoryUsage().rss
 for(const [i,file] of files.entries()){
  let peak=0;const timer=setInterval(()=>{peak=Math.max(peak,process.memoryUsage().rss)},5),from=Date.now(),read=await readPdf(file);clearInterval(timer)
  assert.deepEqual(read,{problem:'large'},'file '+i);assert.ok(Date.now()-from<5500);assert.ok(peak-before<150e6,`file ${i} took ${Math.round((peak-before)/1e6)} MB`)
 }
 // A real text of the same size on disk is read as before.
 const fine=await readPdf(bomb(zip(Buffer.from(Array.from({length:900},(_,i)=>`BT /F1 12 Tf 20 100 Td (Line ${i} of the rules.) Tj ET`).join('\n'))),'/FlateDecode'));assert.ok('text' in fine&&fine.text.includes('Line 899 of the rules.'))
})
const input=(question:string,parts:Input['parts']):Input=>({task:'answer',lang:'en',brand:{name:'',about:'',tone:'short',languages:['en'],always:[],never:[]},question,parts,messages:[],customer:''})
test('two texts that fit equally well and differ are left to a person',async()=>{
 const none=new AbortController().signal,part=(id:string,title:string,text:string,kind='answer')=>({id,kind,title,text}),ask=async(q:string,...parts:Input['parts'])=>(await practice.answer(input(q,parts),none)).answer
 assert.equal(await ask('gym fee',part('a','Gym fee','The gym fee is ₹500.'),part('b','Gym fee','The gym fee is ₹700.')),'');assert.equal(await ask('gym fee',part('a','Gym fee','The gym fee is ₹500.'),part('b','Gym fee','The gym fee is ₹500 now.')),'The gym fee is ₹500.')
 assert.equal(await ask('gym',part('a','Gym','The gym is open.'),part('b','Gym','The gym is not open.')),'')
 assert.equal(await ask('gym fee',part('a','Handbook','The gym fee is ₹500. The pool fee is ₹900.','document')),'The gym fee is ₹500. The pool fee is ₹900.');assert.equal(await ask('fee',part('a','Handbook','The gym fee is ₹500. The pool fee is ₹900.','document')),'')
})
