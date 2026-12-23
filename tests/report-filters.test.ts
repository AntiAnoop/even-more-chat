import test from 'node:test'
import assert from 'node:assert/strict'
import {demoDatabase,people} from '../server/demo.ts'

type Report={added:number,total:number,people:{id:string,name:string}[],origins:string[],members:{name:string,leads:number}[]|null,campaigns:object|null,stages:{n:number}[],sources:{name:string,n:number}[]}
const {owner,manager,agent,analyst}=people
test('a report can be narrowed to one person or source, within what the caller may see',async()=>{
 const d=await demoDatabase(),{db,ids,call,workspace:w}=d
 try{
 const get=async(who:string,person:string|null=null,origin:string|null=null)=>await call(who,'lead_report($1,30,$2::uuid,$3)',[w,person,origin]) as unknown as Report
 for(const [name,source,to] of [['One','Website',agent],['Two','Website',null],['Three','Walk in',agent]] as const)await call(owner,'capture_lead($1,gen_random_uuid(),$2,null,$3,$4)',[w,name,source,to?ids[to]:null])
 const all=await get(owner),old=await call(owner,'workspace_report($1,30)',[w]);assert.deepEqual(old,all)
 const site=await get(owner,null,'Website');assert.equal(site.added,2);assert.deepEqual(site.sources.map(s=>s.name),['Website']);assert.equal(site.campaigns,null)
 assert.deepEqual(site.origins,all.origins);assert.deepEqual(site.people,all.people)
 const mine=await get(owner,ids[agent]);assert.equal(mine.added,all.added-1);assert.deepEqual(mine.members?.map(m=>m.name),[agent]);assert.equal(mine.stages.reduce((n,s)=>n+s.n,0),mine.total)
 assert.equal((await get(owner,ids[agent],'Website')).added,1);assert.equal((await get(owner,ids[agent],'Nowhere')).added,0)
 // A lead without a source has its own name in the list.
 assert.ok(all.origins.includes('Not set'));assert.ok((await get(owner,null,'Not set')).added>0)
 // The unassigned lead stays hidden from a manager, whatever they ask for.
 assert.equal((await get(manager,null,'Website')).added,1);assert.equal((await get(manager,ids[owner])).added,0)
 for(const who of [agent,analyst]){const r=await get(who);assert.deepEqual(r.people,[]);assert.equal(r.members,null)}
 }finally{await db.close()}
})
