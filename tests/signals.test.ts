import {test} from 'node:test'
import assert from 'node:assert/strict'
import type {SupabaseClient} from '@supabase/supabase-js'
import {watchAccess} from '../shared/signals.ts'

test('revision changes clear views once, recover missed changes on reconnect and stop after sign-out',async()=>{
 let revision='a',count=0,removed=false
 let event!:()=>void, state!:(s:string)=>void
 const channel={
   on(_event:string,filter:{filter:string},fn:()=>void){
     assert.equal(filter.filter,'user_id=eq.self');event=fn;return channel
   },
   subscribe(fn:typeof state){state=fn;return channel}
 }
 const client={
   channel:()=>channel,
   removeChannel(){removed=true},
   from(){return{select:()=>({eq:()=>({maybeSingle:async()=>({data:{revision}})})})}}
 } as unknown as SupabaseClient
 const tick=()=>new Promise(r=>setImmediate(r))
 const stop=watchAccess(client,'self',()=>{count++})
 try{
   await tick()
   event();await tick()
   assert.equal(count,0)
   revision='b';event();event();await tick()
   assert.equal(count,1)
   revision='c';state('SUBSCRIBED');await tick()
   assert.equal(count,2)
   revision='d';event();stop();await tick()
   assert.equal(count,2);assert.ok(removed)
 }finally{if(!removed)stop()}
})