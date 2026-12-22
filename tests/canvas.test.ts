import test from 'node:test'
import assert from 'node:assert/strict'
import {add,canConnect,connect,edit,lines,place,placed,reached,remove,tidy} from '../shared/canvas.ts'
import {fresh,problems,recipes,type Graph} from '../shared/automation.ts'
const start:Graph={trigger:{type:'inbound'},steps:[]}
const message=(id:string)=>({id,type:'message' as const,text:id})
const to=(g:Graph,from:string,key='go')=>lines(g).find(l=>l.from===from&&l.key===key)?.to
test('drawn lines keep every path moving forward',()=>{
 let g=add(add(add(start,message('a')),message('b')),message('c'))
 // A dropped step is loose until someone draws a line to it.
 assert.deepEqual([...reached(g.steps)],['a']);assert.equal(to(g,'a'),undefined)
 g=connect(g,'a','go','c');assert.equal(to(g,'a'),'c');assert.deepEqual([...reached(g.steps)],['a','c'])
 g=connect(g,'c','go','b');assert.deepEqual(g.steps.map(s=>s.id),['a','c','b'])
 // Neighbours need no explicit target, so the list stays easy to reorder.
 assert.ok(g.steps.every(s=>s.go===undefined));assert.deepEqual(problems(g),[])
 // No line may lead back, to itself or to the first step.
 for(const [x,y] of [['b','a'],['b','c'],['a','a'],['c','a']])assert.equal(canConnect(g,x,y),false,x+y)
 assert.equal(connect(g,'b','go','c'),g)
 g=connect(g,'a','go','end');assert.equal(to(g,'a'),undefined);assert.equal(to(g,'c'),'b')
})
test('branches, removing, editing and a new first step',()=>{
 let g=add(add(add(start,{id:'q',type:'ask',text:'?',options:[{label:'A',go:'next'},{label:'B',go:'next'}]}),message('a')),message('b'))
 g=connect(connect(connect(g,'q','o0','a'),'q','o1','b'),'a','go','b')
 assert.equal(to(g,'q','o0'),'a');assert.equal(to(g,'q','o1'),'b')
 // Removing a step in the middle joins what was around it.
 const less=remove(g,'a');assert.equal(to(less,'q','o0'),'b');assert.deepEqual(less.steps.map(s=>s.id),['q','b'])
 const none=remove(g,'q');assert.equal(none.steps[0].id,'a')
 const q=g.steps[0];assert.equal(q.type,'ask')
 if(q.type==='ask'){const more=edit(g,{...q,options:[...q.options,{label:'C',go:'end'}]});assert.equal(to(more,'q','o2'),undefined);assert.equal(to(more,'q','o1'),'b')}
 // Another first step leaves the old one loose, and saving asks to connect or remove it.
 const moved=connect(g,'start','go','a');assert.equal(to(moved,'start'),'a');assert.ok(!reached(moved.steps).has('q'))
 assert.ok(problems(moved).some(p=>/connect this step/.test(p)))
})
test('steps get a place, and every example is fully connected',()=>{
 for(const r of Object.values(recipes)){
   assert.equal(reached(r.graph.steps).size,r.graph.steps.length);assert.deepEqual(problems({...r.graph}),[])
   const drawn=tidy(r.graph);assert.ok(placed(drawn));const spots=drawn.steps.map(s=>s.x+','+s.y);assert.equal(new Set(spots).size,spots.length)
   for(const l of lines(drawn).filter(l=>l.from!=='start'))assert.ok(drawn.steps.find(s=>s.id===l.from)!.x!<drawn.steps.find(s=>s.id===l.to)!.x!)
   assert.deepEqual(lines(drawn),lines(r.graph))
 }
 const g=place(add(start,fresh('wait','w')),'w',-50,133);assert.equal(g.steps[0].x,0);assert.equal(g.steps[0].y,140)
 assert.equal(remove(g,'w').steps.length,0)
})
