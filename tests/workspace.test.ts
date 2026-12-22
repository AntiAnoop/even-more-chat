import test from 'node:test'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
test('confirmed owner, agent, outsider, anonymous and revoked workspace access',async()=>{
 const db=new PGlite()
 const [owner,agent,other]=[randomUUID(),randomUUID(),randomUUID()]
 const asUser=(id:string)=>db.exec(`reset role;set role authenticated;set app.uid='${id}'`)
 const list=async()=> (await db.query('select name,activation from tenants')).rows
 try {
 await db.exec(`create role authenticated;create role anon;create schema auth;
 create table auth.users(id uuid primary key,email_confirmed_at timestamptz);
 create function auth.uid() returns uuid language sql as $$select current_setting('app.uid')::uuid$$;
 grant usage on schema auth to authenticated;
 insert into auth.users values ('${owner}',null),('${agent}',now()),('${other}',now());`)
 for(const path of ['001_demo','002_workspace'])await db.exec(readFileSync('supabase/migrations/'+path+'.sql','utf8'))
 const create="select public.create_workspace(' Academy ') as id"
 await db.exec('set role anon')
 await assert.rejects(db.exec(create),{code:'42501'})
 await asUser(owner)
 await assert.rejects(db.exec(create),{code:'42501'})
 await db.exec(`reset role;update auth.users set email_confirmed_at=now() where id='${owner}'`)
 await asUser(owner)
 await assert.rejects(db.exec("select create_workspace('  ')"),{code:'22023'})
 const id=(await db.query<{id:string}>(create)).rows[0].id
 const activate=`select request_activation('${id}')`
 assert.deepEqual(await list(),[{name:'Academy',activation:'demo'}])
 await db.exec(`reset role;insert into memberships values ('${id}','${agent}','agent',true);
 insert into leads values ('${id}',gen_random_uuid(),'${owner}','owner only')`)
 await asUser(other)
 assert.deepEqual(await list(),[])
 await assert.rejects(db.exec(activate),{code:'42501'})
 await asUser(agent)
 assert.equal((await list()).length,1)
 assert.equal((await db.query('select * from leads')).rows.length,0)
 await assert.rejects(db.exec(activate),{code:'42501'})
 await assert.rejects(db.exec("update tenants set activation='requested'"),{code:'42501'})
 await asUser(owner)
 await db.exec(activate)
 assert.equal((await db.query('select * from leads')).rows.length,1)
 assert.deepEqual(await list(),[{name:'Academy',activation:'requested'}])
 await db.exec(`reset role;update memberships set active=false where user_id='${owner}'`)
 await asUser(owner)
 assert.deepEqual(await list(),[])
 await assert.rejects(db.exec(activate),{code:'42501'})
 } finally {await db.close()}
})