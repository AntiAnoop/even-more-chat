import test from 'node:test'
import assert from 'node:assert/strict'
import {settings,startWorker,troubles} from '../server/worker.ts'
import {demoDatabase,showcase,operatorDemo} from '../server/demo.ts'
import {simulatorRound,tidy} from '../server/automation.ts'

const far='postgres://crm_worker.abc:secret-word@db.example.com:5432/postgres'
test('the worker refuses unsafe or unclear settings and never repeats them',()=>{
 const files=(name:string)=>name==='url'?far:'CERT'
 assert.equal(settings({DATABASE_URL_FILE:'url',DATABASE_CA_FILE:'ca'},files).ca,'CERT')
 const bad:[Record<string,string>,RegExp][]=[[{},/missing/],[{DATABASE_URL:'nonsense secret-word'},/not valid/],[{DATABASE_URL:far},/CA_FILE/],
  [{DATABASE_URL:far.replace('crm_worker','postgres'),DATABASE_CA_FILE:'ca'},/never the administrator/],[{DATABASE_URL:far.replace('crm_worker.abc','crm_workers'),DATABASE_CA_FILE:'ca'},/never the administrator/],
  [{DATABASE_URL:far,DATABASE_CA_FILE:'ca',PROVIDER_MODE:'meta'},/practice/],[{DATABASE_URL:far,DATABASE_CA_FILE:'ca',ENABLE_REAL_META:'true'},/practice/],[{DATABASE_URL:far,DATABASE_CA_FILE:'ca',HEALTH_PORT:'x'},/HEALTH_PORT/]]
 for(const [env,message] of bad)assert.throws(()=>settings(env,files),(e:Error)=>message.test(e.message)&&!e.message.includes('secret-word'))
})
test('health names every kind of trouble',()=>{
 const good={waiting:null,failed:0,backup:10,limits:true}
 assert.deepEqual(troubles(good,1,13),[]);assert.deepEqual(troubles(null,1,13),['worker']);assert.deepEqual(troubles(good,61,13),['worker'])
 assert.deepEqual(troubles({waiting:61,failed:2,backup:null,limits:false},1,13),['queue','failed-jobs','limits','backup']);assert.deepEqual(troubles({...good,backup:null},1,0),[])
 assert.deepEqual(troubles({...good,backup:14*3600},1,13),['backup'])
})
test('without a database the worker keeps trying, reports it and stops when asked',async()=>{
 const lines:object[]=[],worker=startWorker({url:'postgres://crm_worker:secret-word@127.0.0.1:1/x',port:0,pause:200,backupHours:0},l=>lines.push(l))
 await new Promise(done=>setTimeout(done,300))
 const at=worker.health.address();assert.ok(at&&typeof at==='object')
 const answer=await fetch(`http://127.0.0.1:${at.port}/healthz`);assert.equal(answer.status,503);assert.equal(await answer.text(),'worker')
 await worker.stop();assert.match(JSON.stringify(lines),/ECONNREFUSED/);assert.doesNotMatch(JSON.stringify(lines),/secret-word/)
})
test('the worker account can do every job, but not touch accounts, operators or the structure',async()=>{
 const demo=await demoDatabase(),{db}=demo;await operatorDemo(demo);await showcase(demo)
 await db.exec("update crm_fake.jobs set queued_at=clock_timestamp() where finished_at is null;update public.tenants set closed_at=clock_timestamp()-interval '31 days' where id<>'"+demo.workspace+"'")
 const before=(await db.query<{n:number}>('select count(*)::int n from public.tenants')).rows[0].n
 await db.exec('set role crm_worker')
 for(let i=0;i<4;i++){await simulatorRound(db);await tidy(db)}
 await db.query("select crm_fake.report_service('worker')")
 const state=(await db.query<{v:{worker:number,failed:number,backup:number|null}}>('select crm_fake.service_state() v')).rows[0].v
 assert.ok(state.worker<5);assert.equal(state.failed,0);assert.equal(state.backup,null)
 for(const sql of ['select * from auth.users','select * from crm_fake.operators','insert into crm_fake.operators(user_id) select gen_random_uuid()','select * from public.recovery_codes','create table public.x(a int)','drop table public.leads','alter role crm_worker superuser'])
  await assert.rejects(db.query(sql),/denied|owner|permission/i,sql)
 await db.exec('reset role')
 assert.ok((await db.query<{n:number}>('select count(*)::int n from public.tenants')).rows[0].n<before)
 await db.close()
})
