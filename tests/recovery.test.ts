import test from 'node:test'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
import {randomUUID} from 'node:crypto'
import {readFileSync,readdirSync} from 'node:fs'

type Claims={sub:string,session_id?:string,aal?:string,amr?:{method:string}[]}
const password=[{method:'password'}],both=[{method:'password'},{method:'totp'}]
// Stand-in for the parts of Supabase Auth's tables that recovery touches. Real Auth is covered by tests/recovery-auth.mjs.
async function setup(){
 const db=new PGlite()
 const [owner,agent,other]=Array.from({length:3},()=>randomUUID())
 await db.exec(`create role authenticated;create role anon;create schema auth;
 create type auth.aal_level as enum('aal1','aal2','aal3');create type auth.factor_status as enum('unverified','verified');
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
 create table auth.sessions(id uuid primary key,user_id uuid not null references auth.users(id) on delete cascade,not_after timestamptz,factor_id uuid,aal auth.aal_level);
 create table auth.mfa_factors(id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id) on delete cascade,status auth.factor_status not null);
 create table auth.mfa_amr_claims(session_id uuid not null references auth.sessions(id) on delete cascade,authentication_method text not null,unique(session_id,authentication_method));
 create function auth.jwt() returns jsonb language sql stable as $$select nullif(current_setting('app.jwt',true),'')::jsonb$$;
 create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
 grant usage on schema auth to authenticated;
 insert into auth.users values('${owner}','owner@example.com',now()),('${agent}','agent@example.com',now()),('${other}','other@example.com',now());`)
 for(const file of readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql')).sort())await db.exec(readFileSync('supabase/migrations/'+file,'utf8'))
 const as=(claims:Claims|null)=>db.exec(claims?`reset role;select set_config('app.jwt','${JSON.stringify(claims)}',false);set role authenticated`:'reset role')
 const raw=async<T=unknown>(sql:string)=>{await as(null);return (await db.query<T>(sql)).rows}
 const session=async(sub:string,amr=password)=>{
   const session_id=randomUUID(),aal=amr.length>1?'aal2':'aal1'
   await raw(`insert into auth.sessions(id,user_id,aal) values('${session_id}','${sub}','${aal}')`)
   for(const a of amr)await raw(`insert into auth.mfa_amr_claims values('${session_id}','${a.method}')`)
   return {sub,session_id,aal,amr}
 }
 const factor=(sub:string)=>raw(`insert into auth.mfa_factors(user_id,status) values('${sub}','verified')`)
 const call=async<T=string>(claims:Claims,sql:string)=>{await as(claims);return (await db.query<{v:T}>('select '+sql+' v')).rows[0].v}
 const deny=(claims:Claims,sql:string,code='42501')=>assert.rejects(call(claims,sql),{code})
 const use=(claims:Claims,code:string,request=randomUUID())=>call<{result:string,left?:number}>(claims,`use_recovery_code('${code}','${request}')`)
 const events=()=>raw<{event:string,actor:string}>("select event,actor from access_history where event like '%recover%' order by occurred_at")
 return {db,owner,agent,other,session,factor,call,deny,use,raw,events}
}
const wrong='AAAA-BBBB-CCCC-DDDD'

test('codes are made only after two-step sign-in, stored as hashes and replaced as a set',async()=>{
 const t=await setup()
 try{
 const plain=await t.session(t.owner),strong=await t.session(t.owner,both),guest=await t.session(t.agent)
 await t.call(plain,"create_workspace('First')")
 await t.deny(plain,'create_recovery_codes()')
 await t.deny(guest,'create_recovery_codes()')
 const first=await t.call<string[]>(strong,'create_recovery_codes()')
 assert.equal(new Set(first).size,10)
 for(const code of first)assert.match(code,/^([A-HJ-NP-Z2-9]{4}-){3}[A-HJ-NP-Z2-9]{4}$/)
 const stored=JSON.stringify(await t.raw("select encode(digest,'hex') d,r.* from recovery_codes r"))
 for(const code of first)assert.ok(!stored.includes(code)&&!stored.includes(code.replaceAll('-','')))
 assert.equal(await t.call(plain,'recovery_codes_left()'),10)
 assert.equal(await t.call(guest,'recovery_codes_left()'),0)
 const second=await t.call<string[]>(strong,'create_recovery_codes()')
 assert.equal(await t.call(plain,'recovery_codes_left()'),10)
 await t.factor(t.owner)
 assert.deepEqual(await t.use(plain,first[0]),{result:'wrong',left:4})
 assert.deepEqual(await t.use(plain,second[0].toLowerCase().replaceAll('-',' ')),{result:'ok'})
 for(const table of ['recovery_codes','recovery_tries'])await t.deny(strong,'* from '+table)
 const hidden=['reset_own_two_step()','session_level()','recovery_digest(uuid,text)','log_recovery(text)']
 for(const role of ['anon','authenticated'])for(const f of hidden)
   assert.deepEqual(await t.raw(`select has_function_privilege('${role}','public.${f}','execute') may`),[{may:false}],role+' '+f)
 await t.db.exec('reset role;set role anon')
 for(const f of ['create_recovery_codes()','recovery_codes_left()',`use_recovery_code('${wrong}',gen_random_uuid())`])await assert.rejects(t.db.query('select '+f),{code:'42501'})
 }finally{await t.db.close()}
})
test('a code removes only the caller\'s authenticator and sessions, once, and data stays shut until a new one',async()=>{
 const t=await setup()
 try{
 const plain=await t.session(t.owner),strong=await t.session(t.owner,both)
 const w=await t.call(plain,"create_workspace('First')")
 const code=await t.call(strong,`invite_agent('${w}','agent@example.com')`)
 const member=await t.session(t.agent),outsider=await t.session(t.other)
 await t.call(member,`join_workspace('${code}')`)
 await t.call(outsider,"create_workspace('Separate')")
 for(const id of [t.owner,t.agent,t.other])await t.factor(id)
 const codes=await t.call<string[]>(strong,'create_recovery_codes()')
 const names=(claims:Claims)=>t.call(claims,'(select string_agg(name,\',\') from tenants)')
 assert.equal(await names(strong),'First');assert.equal(await names(member),'First')
 // Someone else's code is a wrong code.
 assert.equal((await t.use(outsider,codes[0])).result,'wrong')
 // Used from the session that was already two-step verified: its unexpired token must lose that level at once.
 const request=randomUUID()
 assert.deepEqual(await t.use(strong,codes[0],request),{result:'ok'})
 assert.deepEqual(await t.use(strong,codes[0],request),{result:'ok'})
 assert.equal(await names(strong),null)
 assert.equal(await t.call<boolean>(strong,'owner_step_up()'),true)
 await t.deny(strong,'create_recovery_codes()')
 assert.equal(await names(plain),null)
 await t.deny(plain,'recovery_codes_left()')
 assert.deepEqual(await t.raw(`select id,aal,factor_id from auth.sessions where user_id='${t.owner}'`),[{id:strong.session_id,aal:'aal1',factor_id:null}])
 assert.deepEqual(await t.raw(`select authentication_method m from auth.mfa_amr_claims where session_id='${strong.session_id}'`),[{m:'password'}])
 assert.equal(await names(member),'First')
 assert.deepEqual((await t.raw<{user_id:string}>('select user_id from auth.mfa_factors')).map(f=>f.user_id).sort(),[t.agent,t.other].sort())
 assert.equal(await t.call(strong,'recovery_codes_left()'),9)
 await t.deny(strong,`use_recovery_code('${codes[1]}',gen_random_uuid())`,'22023')
 // A new authenticator raises the session in Auth and opens the data again.
 await t.factor(t.owner)
 await t.raw(`update auth.sessions set aal='aal2' where id='${strong.session_id}'`)
 assert.equal(await names(strong),'First')
 assert.equal((await t.use(strong,codes[0])).result,'wrong')
 assert.deepEqual((await t.events()).filter(e=>e.actor===t.owner).map(e=>e.event),['recovery codes created','account recovery used, authenticator removed'])
 assert.ok(!JSON.stringify(await t.raw('select * from access_history')).includes(codes[0]))
 }finally{await t.db.close()}
})
test('an agent\'s recovery shows in the owner\'s history only, also in a closed workspace',async()=>{
 const t=await setup()
 try{
 const plain=await t.session(t.owner),strong=await t.session(t.owner,both),outsider=await t.session(t.other)
 const w=await t.call(plain,"create_workspace('First')")
 const code=await t.call(strong,`invite_agent('${w}','agent@example.com')`)
 const member=await t.session(t.agent,both)
 await t.call(member,`join_workspace('${code}')`);await t.call(outsider,"create_workspace('Separate')")
 await t.factor(t.agent)
 const codes=await t.call<string[]>(member,'create_recovery_codes()')
 await t.raw(`update tenants set closed_at=now() where id='${w}'`)
 assert.equal((await t.use(member,codes[0])).result,'ok')
 const seen=(claims:Claims)=>t.call<number>(claims,"(select count(*)::int from access_history where event like 'account recovery used%')")
 assert.equal(await seen(strong),1);assert.equal(await seen(member),0);assert.equal(await seen({...outsider,aal:'aal2'}),0)
 }finally{await t.db.close()}
})
test('five wrong codes in an hour stop further tries, and only for that person',async()=>{
 const t=await setup()
 try{
 const plain=await t.session(t.owner),strong=await t.session(t.owner,both)
 await t.call(plain,"create_workspace('First')")
 for(const id of [t.owner,t.other])await t.factor(id)
 const codes=await t.call<string[]>(strong,'create_recovery_codes()')
 await t.deny(plain,"use_recovery_code('short',gen_random_uuid())",'22023')
 await t.deny(plain,`use_recovery_code('${wrong}',null)`,'22023')
 for(const left of [4,3,2,1])assert.deepEqual(await t.use(plain,wrong),{result:'wrong',left})
 assert.equal((await t.use(plain,wrong)).result,'locked')
 assert.equal((await t.use(plain,codes[0])).result,'locked')
 // A new set does not lift the limit.
 await t.call(strong,'create_recovery_codes()')
 assert.equal((await t.use(plain,wrong)).result,'locked')
 assert.equal((await t.use(await t.session(t.other),wrong)).result,'wrong')
 assert.equal((await t.events()).filter(e=>e.event.startsWith('recovery blocked')).length,1)
 await t.raw("update recovery_tries set at=at-interval '61 minutes'")
 assert.deepEqual(await t.use(plain,wrong),{result:'wrong',left:4})
 }finally{await t.db.close()}
})
test('a session opened by e-mail code, signed out, expired or borrowed opens nothing',async()=>{
 const t=await setup()
 try{
 const plain=await t.session(t.owner),strong=await t.session(t.owner,both)
 const w=await t.call(plain,"create_workspace('First')")
 const code=await t.call(strong,`invite_agent('${w}','agent@example.com')`)
 const member=await t.session(t.agent);await t.call(member,`join_workspace('${code}')`)
 for(const id of [t.owner,t.agent])await t.factor(id)
 const codes=await t.call<string[]>(strong,'create_recovery_codes()')
 const count=(claims:Claims)=>t.call<number>(claims,'(select count(*)::int from tenants)')
 assert.equal(await count(member),1);assert.equal(await count(strong),1)
 const shut=async(claims:Claims)=>{
   assert.equal(await count(claims),0)
   await t.deny(claims,`use_recovery_code('${codes[0]}',gen_random_uuid())`)
   await t.deny(claims,'create_recovery_codes()')
 }
 await shut(await t.session(t.agent,[{method:'otp'}]))
 await shut(await t.session(t.owner,[{method:'otp'},{method:'totp'}]))
 await shut({...strong,amr:undefined})
 await shut({...member,session_id:strong.session_id})
 await t.raw(`update auth.sessions set not_after=now()-interval '1 second' where id='${member.session_id}'`);await shut(member)
 await t.raw(`delete from auth.sessions where id='${strong.session_id}'`);await shut(strong)
 // Without a session there is nothing to downgrade, so a code is never spent.
 await t.deny({sub:t.owner,aal:'aal1'},`use_recovery_code('${codes[0]}',gen_random_uuid())`)
 assert.equal(await t.call(plain,'recovery_codes_left()'),10)
 }finally{await t.db.close()}
})
test('deleting an account deletes its codes',async()=>{
 const t=await setup()
 try{
 const strong=await t.session(t.other,both)
 await t.call(strong,'create_recovery_codes()')
 await t.raw(`delete from auth.users where id='${t.other}'`)
 assert.deepEqual(await t.raw('select * from recovery_codes'),[])
 }finally{await t.db.close()}
})
