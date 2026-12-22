import assert from 'node:assert/strict'
import test from 'node:test'
import {restoreSaved} from '../shared/restore.ts'
test('offline and throttled restore preserve secure state until successful rotation',async()=>{
 let value='synthetic'
 const vault={read:async()=>value,clear:async()=>{value=''},save:async(t:string)=>{value=t}}
 for(const status of [429,500,503]){
   assert.equal(await restoreSaved(vault,async()=>({error:{status},data:{session:null}})),'retry')
 }
 assert.equal(await restoreSaved(vault,async()=>{throw Error('offline')}),'retry')
 assert.equal(value,'synthetic')
 const result=await restoreSaved(vault,async token=>{
   assert.equal(token,value)
   return {error:null,data:{session:{refresh_token:'rotated'}}}
 })
 assert.equal(result,'ready')
 assert.equal(value,'rotated')
 assert.equal(await restoreSaved(vault,async()=>({error:{code:'refresh_token_not_found'},data:{session:null}})),'expired')
 assert.equal(value,'')
})
test('locked storage never initiates a network request',async()=>{
 let called=false
 const vault={read:async()=>{throw Error('locked')},clear:async()=>{},save:async()=>{}}
 assert.equal(await restoreSaved(vault,async()=>{called=true;throw Error()}),'retry')
 assert.equal(called,false)
})