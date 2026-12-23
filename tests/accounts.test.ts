import test from 'node:test'
import assert from 'node:assert/strict'
import {demoDatabase,showcase,people} from '../server/demo.ts'
import {app,lockTo,publicKey,site} from '../web/site.ts'
import {pages} from '../web/pages.ts'
import {readFileSync} from 'node:fs'

test('somebody can delete their own account, and nobody else is touched',async()=>{
 const d=await demoDatabase();await showcase(d);const {db,call,workspace:w,ids}=d,{agent,owner}=people
 const n=async(sql:string,args:unknown[]=[])=>(await db.query<{n:number}>(sql,args)).rows[0].n
 const leads=await n('select count(*)::int n from leads'),accounts=await n('select count(*)::int n from auth.users')
 assert.ok(await n('select count(*)::int n from leads where assigned=$1',[ids[agent]]))
 await assert.rejects(call(agent,'delete_my_account($1)',['other@demo.test']),{code:'22023'});await assert.rejects(call(agent,'delete_my_account(null)',[]),{code:'22023'})
 await assert.rejects(call(owner,'delete_my_account($1)',[owner]),/close_workspace_first/)
 await db.query('insert into crm_fake.operators(user_id) values($1)',[ids[people.analyst]]);await assert.rejects(call(people.analyst,'delete_my_account($1)',[people.analyst]),/operator_account/)
 await call(agent,'delete_my_account($1)',[' '+agent.toUpperCase()])
 assert.equal(await n('select count(*)::int n from auth.users'),accounts-1);assert.equal(await n('select count(*)::int n from leads'),leads)
 assert.equal(await n('select count(*)::int n from leads where assigned=$1',[ids[agent]]),0);assert.equal(await n('select count(*)::int n from memberships where user_id=$1',[ids[agent]]),0)
 await assert.rejects(call(agent,'chat_list($1,$2,$3,50,null,null)',[w,'open','']),{code:'42501'})
 // The team carries on: chats with notes by the deleted person still open.
 for(const {id} of (await db.query<{id:string}>('select id from crm_fake.threads where tenant_id=$1',[w])).rows)await call(owner,'demo_thread($1,$2)',[w,id])
 await call(owner,'workspace_report($1,30)',[w]);await call(owner,'home_overview($1)',[w]);await db.close()
})
const anon='x.'+btoa('{"role":"anon"}')+'.y',env={VITE_SUPABASE_URL:'https://crm.supabase.co',VITE_SUPABASE_PUBLISHABLE_KEY:anon,VITE_APP_NAME:'Relay <b>',VITE_BUSINESS_NAME:'Demo & Co',VITE_CONTACT_EMAIL:'help@example.com'}
test('a build for a real server refuses unclear settings and secret keys',()=>{
 assert.equal(site({}),null)
 // The phone app follows the same rules.
 const phone={EXPO_PUBLIC_SUPABASE_URL:'https://a.supabase.co',EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_x',EXPO_PUBLIC_APP_NAME:'My CRM',EXPO_PUBLIC_SITE_URL:'https://app.example.com'}
 app({});app(phone)
 for(const wrong of [{EXPO_PUBLIC_SUPABASE_URL:'http://a.co'},{EXPO_PUBLIC_SUPABASE_URL:undefined},{EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'sb_secret_x'},{EXPO_PUBLIC_APP_NAME:undefined},{EXPO_PUBLIC_SITE_URL:'http://app.example.com'}])assert.throws(()=>app({...phone,...wrong}))
 for(const wrong of [{VITE_SUPABASE_URL:'http://crm.supabase.co'},{VITE_SUPABASE_URL:'https://a.co/path'},{VITE_SUPABASE_URL:'https://u:p@a.co'},{VITE_APP_NAME:'WhatsApp CRM'},{VITE_APP_NAME:' '},{VITE_CONTACT_EMAIL:'nobody'},{VITE_BUSINESS_NAME:''},{VITE_LEGAL_REVIEWED_ON:'soon'},{VITE_SUPABASE_PUBLISHABLE_KEY:''}])assert.throws(()=>site({...env,...wrong}))
 for(const secret of ['sb_secret_abc','x.'+btoa('{"role":"service_role"}')+'.y','anything'])assert.throws(()=>publicKey(secret),/never a secret/)
 assert.equal(publicKey('sb_publishable_abc'),'sb_publishable_abc')
})
test('the page is locked to its server, and the public pages say what is true',()=>{
 const s=site(env)!,html=lockTo(readFileSync(new URL('../web/index.html',import.meta.url),'utf8'),s)
 assert.match(html,/connect-src 'self' https:\/\/crm\.supabase\.co wss:\/\/crm\.supabase\.co;/);assert.doesNotMatch(html,/127\.0\.0\.1|<b>/)
 const all=pages(s);assert.deepEqual(Object.keys(all),['about.html','privacy.html','terms.html','delete-account.html'])
 for(const page of Object.values(all)){assert.doesNotMatch(page,/<b>|<script|undefined/);assert.match(page,/Demo &#38; Co/);assert.match(page,/Not affiliated/)}
 assert.match(all['privacy.html'],/Draft\. This page has not been checked by a lawyer/);assert.match(all['terms.html'],/Respect every STOP/)
 assert.doesNotMatch(pages({...s,reviewed:'2027-01-31'})['privacy.html'],/Draft/)
})
