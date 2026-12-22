import test from 'node:test'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
import {randomUUID} from 'node:crypto'
import {readFileSync,readdirSync} from 'node:fs'

test('role boundaries, team moves, concurrent versions, audit visibility and invitation rate',async()=>{
 const db=new PGlite()
 const users=Array.from({length:5},()=>randomUUID())
 const [owner,agent,manager,analyst,other]=users
 const login=(id:string)=>db.exec(`reset role;set role authenticated;set app.uid='${id}'`)
 const query=async(sql:string)=>(await db.query('select '+sql)).rows
 const deny=(sql:string)=>assert.rejects(query(sql),{code:'42501'})
 try{
 await db.exec(`create role authenticated;create role anon;create schema auth;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
 create function auth.jwt() returns jsonb language sql as $$select jsonb_build_object('aal',current_setting('app.aal',true))$$;
 create function auth.uid() returns uuid language sql as $$select current_setting('app.uid')::uuid$$;
 grant usage on schema auth to authenticated;
 insert into auth.users values ${users.map((id,i)=>"('"+id+"','a"+i+"@example.com',now())").join(',')};`)
 for(const file of readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql')).sort())
   await db.exec(readFileSync('supabase/migrations/'+file,'utf8'))
 await login(owner)
 const w=(await db.query<{id:string}>("select create_workspace('Test') id")).rows[0].id
 assert.deepEqual(await query('* from tenants'),[])
 await deny("invite_agent('"+w+"','x@example.com')")
 await db.exec("set app.aal='aal2'")
 assert.equal((await query('* from tenants')).length,1)
 const scope=(user:string,role:string,team='north')=>`set_access('${w}','${user}','${role}','${team}')`
 const invite=(i:number)=>`invite_agent('${w}','a${i}@example.com')`
 for(let i=1;i<users.length;i++){
   const code=(await db.query<{v:string}>('select '+invite(i)+' v')).rows[0].v
   await login(users[i])
   await query(`join_workspace('${code}')`)
   await login(owner)
   await query(scope(users[i],['','agent','manager','analyst','agent'][i],i===4?'south':'north'))
 }
 await deny(scope(owner,'agent'))
 await assert.rejects(query(scope(agent,'owner')),{code:'22023'})
 const create=(id:string)=>`create_lead('${w}','Enquiry','${id}')`
 const lead=(await db.query<{id:string}>('select '+create(agent)+' id')).rows[0].id
 const outsider=randomUUID()
 await db.exec(`reset role; insert into auth.users values ('${outsider}','outside@example.com',now())`)
 await login(outsider)
 await query("create_workspace('Separate tenant')")
 const phone=randomUUID(),contact=randomUUID()
 await db.exec(`reset role;
 insert into crm_fake.numbers(tenant_id,phone) values('${w}','${phone}');
 select crm_fake.ingest('${phone}',gen_random_uuid(),'${contact}','text','Synthetic enquiry',now());
 select crm_fake.finish(workspace,job,token) from crm_fake.claim_next();
 update crm_fake.threads set lead_id='${lead}' where tenant_id='${w}';
 select crm_fake.ingest('${phone}',gen_random_uuid(),'${contact}','opt_out','Stop',now());
 insert into crm_fake.capacity_policy values('outbound',now(),10,10);
 select crm_fake.reserve('${w}','outbound',gen_random_uuid(),2);`)
 const inbox=()=>query(`lead_name,preview,opted_out from demo_inbox('${w}')`)
 const usage=`* from demo_usage('${w}')`
 const expected=[{lead_name:'Enquiry',preview:'Synthetic enquiry',opted_out:true}]
 await login(owner)
 assert.deepEqual(await inbox(),expected)
 assert.deepEqual(await query(usage),[{resource:'outbound',committed:0,held:2}])
 await db.exec("set app.aal='aal1'")
 assert.deepEqual(await inbox(),[])
 await deny(usage)
 await db.exec("set app.aal='aal2'")
 for(const user of [agent,manager,analyst,other,outsider]){
   await login(user)
   assert.deepEqual(await inbox(),user===agent||user===manager?expected:[])
   await deny(usage)
   await deny('* from crm_fake.threads')
 }
 await login(owner)

 await query(create(other))
 assert.equal((await query('* from leads')).length,2)
 const move=`move_lead('${w}','${lead}',0,'Qualified')`
 await login(other)
 await deny(move)
 await login(analyst)
 assert.equal((await query('* from leads')).length,1)
 await deny(move);await deny(create(agent));await deny(scope(analyst,'manager'))
 assert.equal((await query('* from access_history')).length,0)
 await login(manager)
 assert.equal((await query('* from leads')).length,1)
 await query(move)
 await login(agent)
 await assert.rejects(query(move),{code:'P0001'})
 assert.deepEqual(await query('stage,version from leads'),[{stage:'Qualified',version:1}])
 await login(owner)
 const transfer=(who:string,version:number)=>`assign_lead('${w}','${lead}',${version},'${who}')`
 await deny(transfer(manager,1))
 await login(other)
 await deny(transfer(other,1))
 await login(owner)
 await query(transfer(other,1))
 await login(agent)
 assert.deepEqual(await inbox(),[])
 await login(manager)
 assert.deepEqual(await inbox(),[])
 await login(other)
 assert.deepEqual(await inbox(),expected)
 await login(owner)
 await assert.rejects(query(transfer(agent,1)),/refresh_required/)
 await login(agent)
 assert.deepEqual(await query('* from leads'),[])
 await login(other)
 assert.equal((await query('* from leads')).length,2)
 await login(owner)
 await query(`remove_agent('${w}','${other}',false)`)
 assert.deepEqual(await query(`assigned,version from leads where id='${lead}'`),[{assigned:null,version:3}])
 await login(other)
 assert.deepEqual(await inbox(),[])
 await login(owner)
 await deny(transfer(other,3))
 await query(transfer(agent,3))
 assert.deepEqual(await query(`from_member,to_member from access_history where subject='${lead}' and event='lead unassigned'`),[{from_member:other,to_member:null}])
 await login(agent)
 assert.deepEqual(await query('version from leads'),[{version:4}])
 await login(owner)
 await login(manager)
 const before=await query('revision from access_signals')
 assert.equal(before.length,1)
 await assert.rejects(db.exec('delete from access_signals'),{code:'42501'})
 await login(owner)
 await query(scope(agent,'agent','south'))
 await login(manager)
 assert.deepEqual(await query('* from leads'),[])
 await deny(move)
 await login(owner)
 await query(`remove_agent('${w}','${manager}',false)`)
 assert.equal((await query("event from access_history where event='access revoked'")).length,2)
 await assert.rejects(db.exec("delete from access_history"),{code:'42501'})
 for(let i=5;i<=20;i++)await query(invite(i))
 await assert.rejects(query(invite(21)),/invite_rate_limited/)
 assert.equal((await query("event from access_history where event='invitation created'")).length,20)
 }finally{await db.close()}
})
