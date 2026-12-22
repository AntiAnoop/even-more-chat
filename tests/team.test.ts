import test from 'node:test'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'

test('team invitation lifecycle, scope, expiration and immediate revocation', async()=>{
 const db=new PGlite()
 const [owner,agent,stranger]=Array.from({length:3},()=>randomUUID())
 const login=(id:string)=>db.exec(`reset role;set role authenticated;set app.uid='${id}'`)
 const scalar=async(sql:string)=>(await db.query<{v:string}>('select '+sql+' as v')).rows[0].v
 const deny=(sql:string)=>assert.rejects(db.exec('select '+sql),{code:'42501'})
 try{
 await db.exec(`create role authenticated;create role anon;create schema auth;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
 create function auth.uid() returns uuid language sql as $$select current_setting('app.uid')::uuid$$;
 grant usage on schema auth to authenticated;
 insert into auth.users values ('${owner}','owner@example.com',now()),('${agent}','agent@example.com',now()),('${stranger}','other@example.com',now());`)
 for(const name of ['001_demo','002_workspace','003_team'])await db.exec(readFileSync('supabase/migrations/'+name+'.sql','utf8'))
 await login(owner)
 const id=await scalar("create_workspace('First')"),second=await scalar("create_workspace('Second')")
 const invite=()=>scalar(`invite_agent('${id}',' Agent@Example.com ')`)
 const join=(code:string)=>`join_workspace('${code}')`
 const roster=`team_roster('${id}')`
 await deny(`remove_agent('${id}','${owner}',false)`)
 const cancelled=await invite()
 await db.exec(`select remove_agent('${id}',member_id,true) from ${roster}`)
 const expired=await invite()
 await db.exec("reset role;update agent_invites set expires_at=now()-interval '1 hour' where cancelled_at is null")
 await login(agent)
 await deny(join(expired));await deny(join(cancelled))
 await login(owner)
 const replaced=await invite(),code=await invite()
 await login(stranger)
 await deny(join(code));await deny('* from '+roster)
 await login(agent)
 await deny(join(replaced))
 assert.equal(await scalar(join(code)),id)
 await deny(join(code));await deny('* from agent_invites');await deny('* from '+roster)
 await deny(`invite_agent('${id}','other@example.com')`)
 assert.deepEqual((await db.query('select name,role from tenants t join memberships m on m.tenant_id=t.id')).rows,[{name:'First',role:'agent'}])
 await login(owner)
 assert.equal(await scalar(`(select address from ${roster})`),'agent@example.com')
 await deny(`remove_agent('${second}','${agent}',false)`)
 await db.exec(`select remove_agent('${id}','${agent}',false)`)
 await login(agent)
 assert.equal((await db.query('select * from tenants')).rows.length,0)
 }finally{await db.close()}
})
