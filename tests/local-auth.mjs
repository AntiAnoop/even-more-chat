import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createClient} from '@supabase/supabase-js'

const key=process.env.LOCAL_ANON_KEY
assert.ok(key,'Missing local anon key')
const url='http://127.0.0.1:54321'
async function account(){
 const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}})
 const credentials={email:randomUUID()+'@example.com',password:randomUUID()+'Az1!'}
 const {error}=await client.auth.signUp(credentials)
 assert.ifError(error)
 await client.auth.signOut()
 const login=await client.auth.signInWithPassword(credentials)
 assert.ifError(login.error)
 assert.ok(login.data.user.email_confirmed_at)
 return client
}
const owner=await account(), outsider=await account()
const {data:id,error}=await owner.rpc('create_workspace',{workspace_name:'Synthetic school'})
assert.ifError(error)
assert.ok(id)
const read=async client=>{
 const result=await client.from('tenants').select('activation,memberships(role)').eq('id',id)
 assert.ifError(result.error)
 return result.data
}
assert.deepEqual(await read(owner),[{activation:'demo',memberships:[{role:'owner'}]}])
assert.deepEqual(await read(outsider),[])
assert.equal((await outsider.rpc('request_activation',{workspace:id})).error?.code,'42501')
assert.ifError((await owner.rpc('request_activation',{workspace:id})).error)
assert.equal((await read(owner))[0].activation,'requested')
await owner.auth.signOut()
await outsider.auth.signOut()
console.log('Local Supabase auth and workspace isolation passed')