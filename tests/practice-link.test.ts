import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {transition,practiceEvent,type LinkState} from '../shared/practice-link.ts'

test('denial and revocation stop practice events, reconnection replays each request once',async()=>{
 const {db,workspace:w,call}=await demoDatabase()
 try{
   const form=randomUUID()
   await call(people.owner,'save_ad_form($1,$2,$3,$4,$5,$6)',[w,form,'Practice form',null,true,null])
   for(const [sql,args] of [['practice_ad_lead($1,$2,$3)',[w,form]],['practice_cart($1,$2)',[w]],['practice_order($1,$2)',[w]]] as const){
     const request=randomUUID()
     let attempts=0
     const run=(id:string)=>{attempts++;return call(people.owner,sql,[...args,id])}
     let state:LinkState='disconnected'
     await assert.rejects(practiceEvent(state,request,run),/connection required/)
     state=transition(state,'deny')
     await assert.rejects(practiceEvent(state,request,run),/connection required/)
     assert.equal(attempts,0)
     state=transition(state,'allow')
     await assert.rejects(practiceEvent(state,request,id=>call(people.agent,sql,[...args,id])),{code:'42501'})
     assert.match(await practiceEvent(state,request,run),/^(created|matched)$/)
     state=transition(state,'revoke')
     await assert.rejects(practiceEvent(state,request,run),/connection required/)
     assert.equal(attempts,1)
     state=transition(state,'allow')
     assert.equal(await practiceEvent(state,request,run),'exists')
   }
 }finally{await db.close()}
})
