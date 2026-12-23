import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {answerQuestions} from '../server/assistant.ts'
import {readDocument,readPdf} from '../server/pdf.ts'
import {pdfText} from '../server/pdf-text.ts'

const {owner}=people
// A small real PDF: one line of text for each page. An empty text makes a page without words.
function makePdf(pages:string[],{locked=false,action=''}={}){
 const kids=pages.map((_,i)=>`${4+i*2} 0 R`).join(' '),objects=[`<</Type/Catalog/Pages 2 0 R${action}>>`,`<</Type/Pages/Count ${pages.length}/Kids[${kids}]>>`,'<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
 for(const [i,text] of pages.entries()){const run=text?`BT /F1 12 Tf 20 100 Td (${text}) Tj ET`:'0 0 10 10 re f';objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 200]/Contents ${5+i*2} 0 R/Resources<</Font<</F1 3 0 R>>>>>>`,`<</Length ${run.length}>>stream\n${run}\nendstream`)}
 if(locked)objects.push(`<</Filter/Standard/V 1/R 2/P -4/O(${'o'.repeat(32)})/U(${'u'.repeat(32)})>>`)
 let out='%PDF-1.4\n';const at=objects.map((o,i)=>{const n=out.length;out+=`${i+1} 0 obj\n${o}\nendobj\n`;return n}),start=out.length
 out+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n${at.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')}trailer<</Size ${objects.length+1}/Root 1 0 R/ID[(aaaaaaaaaaaaaaaa)(aaaaaaaaaaaaaaaa)]${locked?`/Encrypt ${objects.length} 0 R`:''}>>\nstartxref\n${start}\n%%EOF`
 return new Uint8Array(Buffer.from(out,'latin1'))
}
test('words come out of a PDF within limits, and nothing in it runs',async()=>{
 assert.deepEqual(await readPdf(makePdf(['The hostel fee is 40,000 rupees.','Gates close at 10 pm.'])),{text:'The hostel fee is 40,000 rupees.\n\nGates close at 10 pm.',pages:2,cut:false})
 const many=await readPdf(makePdf(Array.from({length:60},(_,i)=>'Page number '+(i+1))));assert.ok('text' in many&&many.cut&&many.pages===60&&many.text.includes('Page number 50')&&!many.text.includes('Page number 51'))
 const long=await readPdf(makePdf(Array.from({length:3},()=>('word '.repeat(12)+') Tj 0 -0.01 Td (').repeat(700))));assert.ok('text' in long&&long.cut&&long.text.length<=100000)
 assert.deepEqual(await readPdf(makePdf(['Secret'],{locked:true})),{problem:'locked'})
 for(const bad of ['%PDF-1.4\nexample','%PDF-1.7\n'+'\u0001\u00ff'.repeat(5000)])assert.deepEqual(await readPdf(new Uint8Array(Buffer.from(bad,'latin1'))),{problem:'damaged'})
 assert.deepEqual(await readPdf(makePdf([''])),{text:'',pages:1,cut:false})
 // Scripts and addresses inside a file stay what they are: bytes nobody runs.
 assert.deepEqual(await readPdf(makePdf(['Plain'],{action:'/OpenAction<</S/JavaScript/JS(globalThis.ran=1;while(true){})>>/AA<</O<</S/URI/URI(http://127.0.0.1:9/x)>>>>'})),{text:'Plain',pages:1,cut:false});assert.equal((globalThis as {ran?:number}).ran,undefined)
 // The time is up: a thread is ended, and the direct reader looks at the clock.
 const from=Date.now();assert.deepEqual(await readPdf(makePdf(['x']),1),{problem:'slow'});assert.ok(Date.now()-from<1500);assert.deepEqual(await pdfText(makePdf(['x']),Date.now()-1),{problem:'slow'})
})
test('an uploaded PDF is read in the round, ends in a clear state and never stops the others',async()=>{
 const {db,call,workspace:w}=await demoDatabase()
 const add=async(bytes:Uint8Array,name='file.pdf')=>{const id=randomUUID();await call(owner,'add_knowledge_file($1,$2,$3,$4)',[w,id,name,Buffer.from(bytes).toString('base64')]);return id}
 const state=async(id:string)=>(await db.query<{state:string,problem:string|null,pages:number,kept:boolean,parts:number}>('select state,problem,pages,bytes is not null as kept,(select count(*)::int from crm_fake.assistant_parts p where p.entry_id=e.id) parts from crm_fake.assistant_entries e where id=$1',[id])).rows[0]
 const ask=async(words:string)=>{const id=randomUUID();await call(owner,'ask_assistant($1,null,$2,$3,$4,$5,null)',[w,id,'test',words,'en']);await answerQuestions(db);return call<{state:string,answer:string,sources:object[]}>(owner,'assistant_result($1,$2)',[w,id])}
 try{
 const good=await add(makePdf(['The hostel fee is 40,000 rupees.']),'Hostel.pdf'),locked=await add(makePdf(['Secret'],{locked:true})),broken=await add(new Uint8Array(Buffer.from('%PDF-1.4\nexample'))),blank=await add(makePdf(['']))
 // Nothing is read while the person waits.
 assert.equal((await state(good)).state,'waiting');for(let i=0;i<4;i++)await answerQuestions(db)
 assert.deepEqual(await state(good),{state:'ready',problem:null,pages:1,kept:false,parts:1});for(const [id,problem] of [[locked,'locked'],[broken,'damaged'],[blank,'no_text']]){const s=await state(id);assert.deepEqual([s.state,s.problem,s.kept,s.parts],['failed',problem,false,0])}
 const found=await ask('What is the hostel fee?');assert.deepEqual([found.state,found.answer,found.sources],['done','Hello! The hostel fee is 40,000 rupees.',[{kind:'document',title:'Hostel.pdf'}]])
 // A question is still answered in the round in which a PDF fails.
 const slow=await add(makePdf(['x']));assert.equal((await ask('Hostel fee?')).state,'done');assert.equal((await state(slow)).state,'failed')
 // Taking too long, a reader that breaks, a worker that died twice, and a file removed while it is read.
 const late=await add(makePdf(['Late text']));assert.equal(await readDocument(db,async()=>({problem:'slow'})),'slow');assert.equal((await state(late)).problem,'slow')
 const odd=await add(makePdf(['Odd text']));assert.equal(await readDocument(db,async()=>{throw Error('x')}),'damaged');assert.equal((await state(odd)).problem,'damaged')
 const dead=await add(makePdf(['Dead text']));for(let i=0;i<2;i++){await db.query('select * from crm_fake.claim_document($1,$2)',[w,dead]);assert.equal(await readDocument(db),null,'taken');await db.query("update crm_fake.assistant_entries set leased_until=now()-interval '1 second' where id=$1",[dead])}
 await readDocument(db);assert.equal((await state(dead)).problem,'slow')
 const gone=await add(makePdf(['Gone text']));assert.equal(await readDocument(db,async()=>{await call(owner,'remove_knowledge($1,$2,0)',[w,gone]);return {text:'Gone text',pages:1,cut:false}}),'stale');assert.equal(await state(gone),undefined)
 // A few may wait at once.
 for(let i=0;i<5;i++)await add(makePdf(['Waiting']));await assert.rejects(add(makePdf(['Waiting'])),{code:'54000'})
 }finally{await db.close()}
})
