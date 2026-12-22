import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {starters,templates} from '../shared/marketing.ts'

test('template buttons are checked, kept by older apps and frozen after submission',async()=>{
 const {db,call,workspace:w}=await demoDatabase(),{owner,agent}=people,id=randomUUID()
 const save=(buttons:unknown,version:number|null=null,template=randomUUID(),who:string=owner)=>call(who,"save_template($1,$2,$3,'offer','en','marketing','Hello','{}',$4)",[w,template,version,buttons===null?null:JSON.stringify(buttons)])
 const read=async()=>templates.parse(await call(owner,'list_templates($1)',[w])).find(t=>t.id===id)!
 const reply=(text:unknown)=>({type:'reply',text}),link=(url:string)=>({type:'link',text:'Site',url})
 try{
 for(const bad of [{},[reply('')],[reply(' Yes')],[reply('x'.repeat(26))],[reply(5)],[reply('{{name}}')],[reply('Yes'),reply('yes')],[{...reply('Yes'),url:'x'}],[{type:'call',text:'Call'}],[null],
   ['a','b','c','d'].map(reply),[link('http://example.com')],[link('javascript:alert(1)')],[link('https://user@example.com/')],[link('https://example.com/a b')],[link('https://localhost')],[link('https://a.example.com'),{...link('https://b.example.com'),text:'Other'}]])
   await assert.rejects(save(bad),{code:'22023'},JSON.stringify(bad))
 await assert.rejects(save([],null,randomUUID(),agent),{code:'42501'})
 const good=[reply('Yes'),reply('हाँ, बताइए'),link('https://example.com/courses?x=1')]
 await save(good,null,id);await save(good,null,id);assert.deepEqual((await read()).buttons,good)
 // An installed app that does not know about buttons must not remove them.
 await save(null,0,id);assert.deepEqual((await read()).buttons,good)
 await save([reply('Yes')],1,id);assert.deepEqual((await read()).buttons,[reply('Yes')])
 await call(owner,'submit_template($1,$2,2)',[w,id]);await assert.rejects(save([],3,id),{code:'P0001'})
 for(const s of Object.values(starters))await save(s.buttons)
 }finally{await db.close()}
})
