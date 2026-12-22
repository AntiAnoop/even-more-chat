import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createStore} from '../server/store.ts'
import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
const cmd={kind:'reply',id:randomUUID(),contact:1,version:0,value:'Hello'}
test('ten replays, collision, stale and forged role',()=>{
 const db=createStore()
 for(let i=0;i<10;i++)assert.equal(db.apply(cmd)[0].events.length,2)
 assert.throws(()=>db.apply({...cmd,value:'Other'}))
 assert.throws(()=>db.apply({...cmd,id:randomUUID()}))
 assert.throws(()=>db.apply({...cmd,role:'owner'}))
 db.close()
})
test('stop blocks replies but allows notes',()=>{
 const db=createStore()
 db.apply({...cmd,kind:'stop'})
 const next={...cmd,version:1,id:randomUUID()}
 assert.throws(()=>db.apply(next))
 assert.equal(db.apply({...next,kind:'note'})[0].version,2)
 db.close()
})
test('unknown held, rejection distinct',()=>{
 const db=createStore()
 assert.match(db.apply({...cmd,value:'/timeout'})[0].events[1].kind,/held/)
 assert.equal(db.apply({...cmd,id:randomUUID(),contact:2,value:'/reject'})[1].events[1].kind,'Rejected')
 db.close()
})
test('Postgres isolation, assignment, mutation denial and revocation',async()=>{
 const db=new PGlite()
 const [a,b,u,v]=Array.from({length:4},()=>randomUUID())
 await db.exec(`create role authenticated;create role anon;create schema auth;create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql as $$select current_setting('app.uid')::uuid$$;
 grant usage on schema auth to authenticated;
 ${readFileSync('supabase/migrations/001_demo.sql','utf8')}
 insert into auth.users values ('${u}'),('${v}');
 insert into tenants values ('${a}','A'),('${b}','B');
 insert into memberships values ('${a}','${u}','agent',true),('${a}','${v}','owner',true),('${b}','${v}','owner',true);
 insert into leads values ('${a}',gen_random_uuid(),'${u}','mine'),('${a}',gen_random_uuid(),'${v}','other'),('${b}',gen_random_uuid(),'${v}','hidden');
 set role authenticated;set app.uid='${u}';`)
 const list=async()=> (await db.query('select name from leads')).rows
 assert.deepEqual(await list(),[{name:'mine'}])
 await assert.rejects(db.exec("update memberships set role='owner'"))
 await db.exec(`reset role;update memberships set active=false where user_id='${u}';set role authenticated`)
 assert.deepEqual(await list(),[])
 await db.close()
})
