// A full launch on a disposable GitHub machine, with a local Supabase in place of the hosted one. Never run it on a real server.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {cpSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,writeFileSync,chmodSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createClient} from '@supabase/supabase-js'
import {chromium} from 'playwright-core'
import {TOTP} from 'otpauth'
if(process.env.GITHUB_ACTIONS!=='true')throw Error('Requires a disposable CI machine')
const from=Date.now(),step=text=>console.log(`${String(Math.round((Date.now()-from)/1000)).padStart(4)}s  ${text}`)
const run=(file,args,input)=>execFileSync(file,args,{input,encoding:'utf8',maxBuffer:5e7,stdio:['pipe','pipe','inherit'],timeout:420_000}).trim()
const supabase=(...args)=>run('npx',['-y','supabase@3.7.0',...args]),off=['-x','storage-api,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor']
const db=sql=>run('docker',['exec','-i','supabase_db_crm-local','psql','-XAtq','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1'],sql)
const compose=(...args)=>run('docker',['compose','-f','infra/compose.yaml','-f','tests/launch/compose.yaml',...args])
const until=async(what,check,seconds=60)=>{let last;for(let i=0;i<seconds;i++){try{last=await check();if(last)return last}catch(e){last=e.message}await new Promise(r=>setTimeout(r,1000))}throw Error(`${what} did not happen. Last answer: ${last}`)}
const curl=(host,path,...more)=>run('curl',['-sk','--max-time','8','--resolve',host+':443:127.0.0.1',...more,`https://${host}${path}`])
const health=()=>curl('app.localhost','/healthz','-w',' %{http_code}')
const api='http://127.0.0.1:54321',mail='http://127.0.0.1:54324/api/v1'

supabase('start',...off);const key=JSON.parse(supabase('status','-o','json')),anon=key.ANON_KEY??key.PUBLISHABLE_KEY;step('Supabase runs, all migrations applied')
const passwords={crm_worker:randomUUID(),crm_backup:randomUUID()},signIn=()=>db(Object.entries(passwords).map(([role,p])=>`alter role ${role} login password '${p}';`).join('\n'));signIn()
for(const role of Object.keys(passwords))assert.equal(db(`select rolsuper or rolcreaterole or rolcreatedb from pg_roles where rolname='${role}'`),'f')

// The two keys of the backups. A real private key is made and kept somewhere else.
mkdirSync('infra/secrets',{recursive:true});mkdirSync('infra/backups',{recursive:true});chmodSync('infra/backups',0o777)
// The local database gets a certificate of its own, so that the check of the server's identity is real.
const certs=mkdtempSync(join(tmpdir(),'crm-tls-')),ssl=(...args)=>run('openssl',args)
ssl('req','-x509','-newkey','rsa:2048','-nodes','-days','2','-subj','/CN=Rehearsal CA','-keyout',join(certs,'ca.key'),'-out',join(certs,'ca.crt'))
ssl('req','-newkey','rsa:2048','-nodes','-subj','/CN=host.docker.internal','-keyout',join(certs,'server.key'),'-out',join(certs,'server.csr'))
writeFileSync(join(certs,'names'),'subjectAltName=DNS:host.docker.internal')
ssl('x509','-req','-days','2','-in',join(certs,'server.csr'),'-CA',join(certs,'ca.crt'),'-CAkey',join(certs,'ca.key'),'-CAcreateserial','-extfile',join(certs,'names'),'-out',join(certs,'server.crt'))
const certify=async()=>{
 for(const name of ['server.key','server.crt'])run('docker',['exec','-i','-u','postgres','supabase_db_crm-local','sh','-c',`umask 077; cat > /var/lib/postgresql/data/${name}`],readFileSync(join(certs,name),'utf8'))
 run('docker',['exec','-i','-e','PGPASSWORD=postgres','supabase_db_crm-local','psql','-Xq','-h','127.0.0.1','-U','supabase_admin','-d','postgres','-v','ON_ERROR_STOP=1'],"alter system set ssl_cert_file='/var/lib/postgresql/data/server.crt';\nalter system set ssl_key_file='/var/lib/postgresql/data/server.key';\nalter system set ssl=on;\nselect pg_reload_conf();")
 await until('Encrypted database connections',()=>db('show ssl')==='on')
};await certify()
const settings={SITE_ADDRESS:'app.localhost',VITE_SUPABASE_URL:'https://api.localhost',VITE_SUPABASE_PUBLISHABLE_KEY:anon,VITE_APP_NAME:'Rehearsal CRM',VITE_BUSINESS_NAME:'Demo Academy',VITE_CONTACT_EMAIL:'help@example.com',DATABASE_HOST:'host.docker.internal',DATABASE_PORT:'54322'}
const write=key=>writeFileSync('infra/.env',Object.entries({...settings,BACKUP_PUBLIC_KEY:key}).map(([k,v])=>`${k}=${v}`).join('\n')+'\n')
write('age1later');writeFileSync('infra/secrets/worker_database_url',`postgresql://crm_worker:${passwords.crm_worker}@host.docker.internal:54322/postgres`);writeFileSync('infra/secrets/backup_database_password',passwords.crm_backup);writeFileSync('infra/secrets/database_ca',readFileSync(join(certs,'ca.crt')))
compose('build','--quiet');const secret=compose('run','--rm','--no-deps','-T','backup','age-keygen'),open=/age1\w+/.exec(secret)[0];write(open)
const keys=mkdtempSync(join(tmpdir(),'crm-key-'));writeFileSync(join(keys,'key'),secret);chmodSync(join(keys,'key'),0o600)
step('Images built');compose('up','-d')
await until('A warning about missing limits, after the first backup',()=>health()==='limits 503',90);db(readFileSync('infra/limits.sql','utf8'));await until('A healthy start',()=>health()==='ok 200')
assert.equal(db("select count(*)=0 from pg_stat_activity a left join pg_stat_ssl s using(pid) where a.usename in ('crm_worker','crm_backup') and not coalesce(s.ssl,false)"),'t');assert.notEqual(db("select count(*) from pg_stat_activity where usename='crm_worker'"),'0')
step('Web, worker and first backup are healthy, with checked certificates')

const headers=curl('app.localhost','/','-D','-','-o','/dev/null').toLowerCase()
for(const line of ['strict-transport-security: max-age=31536000',"frame-ancestors 'none'",'x-content-type-options: nosniff','referrer-policy: no-referrer'])assert.ok(headers.includes(line),line)
assert.ok(!/^server:/m.test(headers));assert.equal(curl('app.localhost','/assets/none.js','-o','/dev/null','-w','%{http_code}'),'404')
assert.match(run('curl',['-s','-o','/dev/null','-w','%{http_code} %{redirect_url}','--resolve','app.localhost:80:127.0.0.1','http://app.localhost/']),/^308 https:/)
for(const page of ['about','privacy','terms','delete-account'])assert.match(curl('app.localhost','/'+page),/Demo Academy/)

// Somebody signs up in a browser, through HTTPS.
const browser=await chromium.launch({channel:'chrome'}),login={email:'owner@example.com',password:randomUUID()+'Az1!'}
const enter=async()=>{
 const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:360,height:800}}),errors=[];page.setDefaultTimeout(15000)
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(/Content Security Policy/.test(m.text()))errors.push(m.text())})
 await page.goto('https://app.localhost/');assert.equal(await page.title(),'Rehearsal CRM')
 await page.getByLabel('Email',{exact:true}).fill(login.email);await page.getByLabel('Password').fill(login.password)
 return {page,errors,click:name=>page.getByRole('button',{name,exact:true}).click()}
}
const s=await enter();assert.equal(await s.page.getByText('synthetic inbox').count(),0)
await s.click('Create account');await s.page.getByText('Open the link in the email we sent you, then sign in here.').waitFor()
const link=await until('The confirmation mail',async()=>{const {messages}=await (await fetch(mail+'/messages')).json(),m=messages.find(m=>m.To.some(t=>t.Address===login.email));return m&&(await (await fetch(mail+'/message/'+m.ID)).json()).HTML.match(/href=["']([^"']*\/verify\?[^"']+)/)?.[1]})
const verify=new URL(link.replaceAll('&amp;','&'));await fetch(api+verify.pathname+verify.search,{redirect:'manual'})
await s.page.getByLabel('Email',{exact:true}).fill(login.email);await s.page.getByLabel('Password').fill(login.password);await s.click('Sign in')
await s.page.getByLabel('Workspace name').fill('Rehearsal school');await s.click('Type of business: Choose one');await s.click('Type of business Education');await s.click('Create demo workspace')
await s.page.getByText(/authenticator/i).first().waitFor();assert.deepEqual(s.errors,[]);await s.page.close();step('Signed up, confirmed and made a workspace in the browser')

// Two-step sign-in, a customer message and a reply, all handled by the worker in its container.
const member=()=>createClient(api,anon,{auth:{persistSession:false,autoRefreshToken:false}}),ok=async call=>{const {data,error}=await call;assert.ifError(error);return data}
const owner=member();await ok(owner.auth.signInWithPassword(login))
const factor=await ok(owner.auth.mfa.enroll({factorType:'totp',issuer:'Rehearsal'})),codes=new TOTP({secret:factor.totp.secret})
await ok(owner.auth.mfa.challengeAndVerify({factorId:factor.id,code:codes.generate()}))
const [{id:workspace}]=await ok(owner.from('tenants').select('id')),line=randomUUID(),contact=randomUUID()
db(`insert into crm_fake.numbers(tenant_id,phone) values('${workspace}','${line}');`)
const say=text=>db(`select crm_fake.ingest('${line}',gen_random_uuid(),'${contact}','text','${text}',now())`)
const chats=async who=>(await ok(who.rpc('chat_list',{workspace,show:'open',words:'',amount:50,chosen:null,person:null}))).chats
const talk=async(who,text)=>{
 const [chat]=await until('The chat',async()=>{const list=await chats(who);return list.length&&list}),thread=chat.thread_id,request=randomUUID()
 assert.equal(await ok(who.rpc('demo_reply',{workspace,thread,request,message:text})),'queued')
 await until('The practice reply',async()=>(await ok(who.rpc('demo_thread',{workspace,thread}))).items.find(i=>i.id===request)?.state==='sent')
}
say('Synthetic question');await talk(owner,'Synthetic answer');step('The worker delivered a practice reply')

// Things that break.
compose('stop','worker');assert.match(health(),/^502$/);say('While the worker was away');compose('start','worker')
await until('Health after the worker returned',()=>health()==='ok 200');await until('The missed message',async()=>(await chats(owner))[0].preview==='While the worker was away')
run('docker',['restart','supabase_db_crm-local']);const back=await until('The database',()=>db('select clock_timestamp()'))
await until('A round of work after the restart',()=>db(`select at>'${back}' from crm_fake.service where what='worker'`)==='t',90);await until('Health after the database restarted',()=>health()==='ok 200',90)
db("update crm_fake.service set at=now()-interval '14 hours' where what='backup'");await until('A warning about an old backup',()=>health()==='backup 503');step('Outages are noticed and recovered from')

// A backup that dies halfway is never kept or reported.
const kept=()=>readdirSync('infra/backups').filter(f=>f.endsWith('.age')).length,had=kept(),time=()=>db("select at from crm_fake.service where what='backup'"),was=time()
const broken=compose('run','--rm','--no-deps','-T','backup','sh','-c',"mkdir /backups/bin; printf '#!/bin/sh\\nhead -c 50000 /dev/urandom\\nexit 1\\n' > /backups/bin/pg_dump; chmod 755 /backups/bin/pg_dump; PATH=/backups/bin:$PATH timeout 6 sh /usr/local/bin/backup.sh || true; rm -r /backups/bin")
assert.match(broken,/backup failed/);assert.doesNotMatch(broken,/finished/);assert.equal(kept(),had);assert.equal(time(),was)
// More data than fits in memory-backed space, and hard to compress.
db("create table crm_fake.rehearsal_bulk as select i,(select decode(string_agg(md5(random()::text||i||j),''),'hex') from generate_series(1,65536) j) data from generate_series(1,24) i")
const bulk=()=>db("select md5(string_agg(md5(data),'' order by i)) from crm_fake.rehearsal_bulk")
// Who may do what, for every table and function.
const rights=()=>db(`select md5(string_agg(x,';' order by x)) from (
 select c.oid::regclass||' '||a::text||' '||c.relrowsecurity as x from pg_class c join pg_namespace n on n.oid=c.relnamespace,unnest(coalesce(c.relacl,acldefault(case c.relkind when 'S' then 's' else 'r' end::"char",c.relowner))) a where n.nspname in ('public','crm_fake') and c.relkind in ('r','S','v')
 union all select p.oid::regprocedure||' '||a::text||' '||p.prosecdef from pg_proc p join pg_namespace n on n.oid=p.pronamespace,unnest(coalesce(p.proacl,acldefault('f',p.proowner))) a where n.nspname in ('public','crm_fake')
 union all select polrelid::regclass||' '||polname||' '||coalesce(pg_get_expr(polqual,polrelid),'') from pg_policy) y`)
const allowed=rights(),filled=bulk()

// Backup, disaster, restore into an empty project.
await until('The reply before the backup',()=>talk(owner,'Last answer before the disaster').then(()=>true),5)
compose('exec','-T','backup','sh','/usr/local/bin/backup.sh','once');await until('Health after a backup',()=>health()==='ok 200')
const file=readdirSync('infra/backups').filter(f=>f.endsWith('.age')).sort().at(-1),raw=run('docker',['run','--rm','-v',process.cwd()+'/infra/backups:/b:ro','alpine:3','sh','-c',`head -c 21 /b/${file}; grep -c owner@example.com /b/${file} || true`])
assert.match(raw,/^age-encryption\.org/);assert.match(raw,/0$/)
compose('exec','-T','backup','sh','-c','for d in 6 9 12 16 23 30 50; do for h in 01 07; do touch /backups/crm-$(date -u -D %s -d $(( $(date +%s) - d*86400 )) +%Y%m%d)T${h}0000Z.dump.age; done; done; sh /usr/local/bin/backup.sh tidy')
const left=readdirSync('infra/backups').filter(f=>f.endsWith('0000Z.dump.age')&&/T0[17]0000Z/.test(f)),days=f=>(Date.now()-Date.UTC(+f.slice(4,8),+f.slice(8,10)-1,+f.slice(10,12)))/864e5
assert.equal(left.filter(f=>days(f)<8).length,2);for(const f of left.filter(f=>days(f)>=8)){assert.ok(days(f)<=36,f);assert.equal(new Date(Date.UTC(+f.slice(4,8),+f.slice(8,10)-1,+f.slice(10,12))).getUTCDay(),0,f);assert.match(f,/T01/)}
// As in the guide: everything in one folder that only this user can open.
const me=`${process.getuid()}:${process.getgid()}`;run('sudo',['cp','infra/backups/'+file,'infra/backups/'+file+'.sha256',keys]);run('sudo',['chown','-R',me,keys])
writeFileSync(join(keys,'password'),'postgres');cpSync(join(certs,'ca.crt'),join(keys,'ca.crt'));run('docker',['build','-q','-f','infra/Dockerfile','--target','backup','-t','crm-backup','.'])
const restore=(host='host.docker.internal')=>{try{return run('docker',['run','--rm','--user',me,'--add-host','host.docker.internal:host-gateway','--add-host','wrong.example.com:host-gateway','-v',keys+':/work','-e','PGHOST='+host,'-e','PGPORT=54322','-e','PGDATABASE=postgres','-e','PGUSER=postgres','-e','PGPASSWORD_FILE=/work/password','-e','PGSSLMODE=verify-full','-e','PGSSLROOTCERT=/work/ca.crt','crm-backup','sh','/usr/local/bin/restore.sh','/work/'+file,'/work/key'])}catch(e){return String(e.stdout)}}
assert.match(restore(),/This database is not empty/);assert.match(restore('wrong.example.com'),/No connection/);step('Backup made, old ones thinned out, and a full database refused')
compose('stop','worker','backup');supabase('stop','--no-backup')
const blank=mkdtempSync(join(tmpdir(),'crm-blank-'));mkdirSync(join(blank,'supabase'));cpSync('supabase/config.toml',join(blank,'supabase/config.toml'));cpSync('supabase/templates',join(blank,'supabase/templates'),{recursive:true})
supabase('start','--workdir',blank,...off);assert.equal(db("select to_regclass('public.tenants') is null"),'t');step('A new, empty project runs')
await certify();for(const what of ['tables','functions','sequences'])db(`alter default privileges in schema public grant all on ${what} to anon,authenticated,service_role`) // As older hosted projects do.
const report=restore();console.log(report);assert.match(report,/Restored 1 workspaces/);assert.deepEqual(readdirSync(keys).filter(f=>f.startsWith('open')),[]);assert.equal(bulk(),filled);assert.equal(rights(),allowed);signIn();compose('start','worker','backup')
await until('Restored worker stays paused',()=>health()==='restore-hold 503',90)
assert.equal(db("select count(*) from pg_namespace where nspname='crm_restore_hold'"),'1')
const review=readFileSync('infra/restore-review.sql','utf8')
const held=db(review)
assert.equal(db(review),held)
assert.equal(health(),'restore-hold 503')
db('drop schema crm_restore_hold restrict')
assert.throws(()=>db(review))
await until('Health after the restore',()=>health()==='ok 200',90)
const again=member();await ok(again.auth.signInWithPassword(login));const [saved]=(await ok(again.auth.mfa.listFactors())).totp
assert.deepEqual(await ok(again.from('tenants').select('id')),[]) // Still asks for the second step.
await ok(again.auth.mfa.challengeAndVerify({factorId:saved.id,code:new TOTP({secret:factor.totp.secret}).generate()}))
assert.deepEqual((await ok(again.from('tenants').select('id,name'))),[{id:workspace,name:'Rehearsal school'}])
const [chat]=await chats(again),items=(await ok(again.rpc('demo_thread',{workspace,thread:chat.thread_id}))).items.map(i=>i.body)
for(const text of ['Synthetic question','Synthetic answer','While the worker was away','Last answer before the disaster'])assert.ok(items.includes(text),text)
await talk(again,'Answer after the restore');step('Same password, same authenticator, same chats. The worker continues')

// The rights are as they were, also for somebody who is not signed in.
const nobody=member();assert.ok((await nobody.rpc('chat_list',{workspace,show:'open',words:'',amount:50,chosen:null,person:null})).error)
assert.equal(db("select has_function_privilege('anon','public.delete_my_account(text)','execute') or has_schema_privilege('authenticated','crm_fake','usage')"),'f')
// A second person signs up in the restored project and deletes the account again.
const guest=member(),other={email:'guest@example.com',password:randomUUID()+'Az1!'};await ok(guest.auth.signUp(other));db(`update auth.users set email_confirmed_at=now() where email='${other.email}'`);await ok(guest.auth.signInWithPassword(other))
await ok(guest.rpc('delete_my_account',{typed:other.email}));assert.ok((await member().auth.signInWithPassword(other)).error);assert.equal(db(`select count(*) from auth.identities where email='${other.email}'`),'0')
await browser.close();step('Launch rehearsal passed')
