import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {madeFrom} from '../shared/own.ts'
import {packs} from '../shared/packs.ts'
import {ready} from '../shared/ready.ts'
import {say,speak} from '../shared/say.ts'

test('every ready-made section can really be added, in English and in Hindi',async()=>{
 const {db,call,workspace:w}=await demoDatabase()
 try{
 assert.deepEqual(Object.keys(ready).sort(),packs.map(p=>p.id).filter(id=>id!=='general').sort())
 for(const language of ['en','hi'])for(const [kind,list] of Object.entries(ready)){
  speak(language);assert.equal(new Set(list.map(s=>s.name)).size,list.length);assert.ok(list.length<=10)
  for(const s of list){
   const m=madeFrom(s,randomUUID,say);if(language==='hi')for(const word of [m.name,...m.fields.map(f=>f.label),...m.steps.map(x=>x.name)])assert.ok(/[\u0900-\u097f]/.test(word)||word==='GST',kind+': '+word)
   assert.ok(!m.steps.length||!m.steps[0].done&&m.steps.at(-1)!.done);await call(people.owner,'save_own_section($1,$2,null,$3,$4,$5,$6,$7)',[w,randomUUID(),m.name,m.icon,JSON.stringify(m.fields),JSON.stringify(m.steps),m.private]).catch(e=>{throw Error(`${kind} ${m.name}: ${e.message}`)})
  }
  await db.query('delete from crm_fake.custom_sections where tenant_id=$1',[w])
 }
 }finally{speak('en');await db.close()}
})
