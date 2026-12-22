import type {Graph,Step} from './automation.ts'
// The rules behind the drag-and-drop page. No screen code here, so it can be tested on its own.
export const box={width:220,height:84,port:26},grid=20
export type Port={key:string,label:string,go:string}
export const height=(s:Step)=>box.height+(ports(s).length>1?ports(s).length*box.port:0)
// Every way out of a step.
export const ports=(s:Step):Port[]=>s.type==='ask'?s.options.map((o,i)=>({key:'o'+i,label:o.label.trim()||'Answer '+(i+1),go:o.go})):
 s.type==='condition'?[{key:'yes',label:'Yes',go:s.yes},{key:'no',label:'No',go:s.no}]:s.type==='handoff'?[]:[{key:'go',label:'Then',go:s.go??'next'}]
const aim=(s:Step,change:(go:string,key:string)=>string):Step=>s.type==='ask'?{...s,options:s.options.map((o,i)=>({...o,go:change(o.go,'o'+i)}))}:
 s.type==='condition'?{...s,yes:change(s.yes,'yes'),no:change(s.no,'no')}:s.type==='handoff'?s:{...s,go:change(s.go??'next','go')}
// While drawing, every line names its target. In the list, "next" is easier to read and to reorder.
const explicit=(steps:Step[])=>steps.map((s,i)=>aim(s,go=>go==='next'?steps[i+1]?.id??'end':go))
const brief=(steps:Step[])=>steps.map((s,i)=>{
 const next=steps[i+1]?.id??'end',plain=aim(s,go=>go===next?'next':go)
 if(plain.type==='ask'||plain.type==='condition'||plain.type==='handoff'||plain.go!=='next')return plain
 const {go:_,...rest}=plain
 return rest as Step
})
export function reached(steps:Step[]){
 const full=explicit(steps),seen=new Set<string>(),todo=full[0]?[full[0].id]:[]
 while(todo.length){
   const id=todo.pop()!
   if(seen.has(id))continue
   seen.add(id)
   for(const p of ports(full.find(s=>s.id===id)??full[0]))if(p.go!=='end'&&!seen.has(p.go))todo.push(p.go)
 }
 return seen
}
// Puts steps in an order where every line points forward, starting with the first step.
function sorted(steps:Step[]):Step[]{
 if(!steps.length)return steps
 const seen=reached(steps),order=(list:Step[])=>{
   const done:Step[]=[],left=[...list]
   while(left.length){
     const i=left.findIndex(s=>!left.some(o=>o!==s&&ports(o).some(p=>p.go===s.id)))
     done.push(...left.splice(Math.max(i,0),1))
   }
   return done
 }
 return [...order(steps.filter(s=>seen.has(s.id))),...order(steps.filter(s=>!seen.has(s.id)))]
}
const settle=(graph:Graph,steps:Step[]):Graph=>({...graph,steps:brief(sorted(steps))})
const leads=(steps:Step[],from:string,to:string):boolean=>{
 const seen=new Set<string>(),todo=[from]
 while(todo.length){
   const id=todo.pop()!
   if(id===to)return true
   if(seen.has(id))continue
   seen.add(id)
   const s=steps.find(x=>x.id===id)
   if(s)for(const p of ports(s))if(p.go!=='end')todo.push(p.go)
 }
 return false
}
// A line may not lead back to a step that comes before it: a bot could then repeat itself forever.
export function canConnect(graph:Graph,from:string,to:string){
 const steps=explicit(graph.steps)
 if(to==='end')return true
 if(from==='start')return steps.some(s=>s.id===to)
 return from!==to&&to!==steps[0]?.id&&!leads(steps,to,from)
}
export function connect(graph:Graph,from:string,key:string,to:string):Graph{
 if(!canConnect(graph,from,to))return graph
 const steps=explicit(graph.steps)
 if(from==='start'){
   const first=steps.find(s=>s.id===to)
   return first?settle(graph,[first,...steps.filter(s=>s!==first)]):graph
 }
 return settle(graph,steps.map(s=>s.id===from?aim(s,(go,k)=>k===key?to:go):s))
}
export function add(graph:Graph,step:Step,from?:{id:string,key:string}):Graph{
 const steps=[...explicit(graph.steps),aim(step,()=>'end')]
 const next=settle(graph,steps)
 return from&&from.id!=='start'?connect(next,from.id,from.key,step.id):next
}
// Removing a step joins the lines around it when there is only one way on.
export function remove(graph:Graph,id:string):Graph{
 const steps=explicit(graph.steps),gone=steps.find(s=>s.id===id)
 if(!gone)return graph
 const out=ports(gone),on=out.length===1?out[0].go:'end'
 return settle(graph,steps.filter(s=>s.id!==id).map(s=>aim(s,go=>go===id?on:go)))
}
// `go` on new answers can still say "next", so the lines are read again after the change.
export const edit=(graph:Graph,step:Step):Graph=>settle(graph,explicit(graph.steps.map(s=>s.id===step.id?step:s)))
export const place=(graph:Graph,id:string,x:number,y:number):Graph=>{
 const snap=(n:number)=>Math.min(20000,Math.max(0,Math.round(n/grid)*grid))
 return {...graph,steps:graph.steps.map(s=>s.id===id?{...s,x:snap(x),y:snap(y)}:s)}
}
export type Line={from:string,key:string,to:string}
export const lines=(graph:Graph):Line[]=>[...(graph.steps[0]?[{from:'start',key:'go',to:graph.steps[0].id}]:[]),
 ...explicit(graph.steps).flatMap(s=>ports(s).filter(p=>p.go!=='end').map(p=>({from:s.id,key:p.key,to:p.go})))]
// Columns from left to right: each step sits after everything that leads to it.
export function tidy(graph:Graph):Graph{
 const steps=explicit(graph.steps),seen=reached(graph.steps),column=new Map<string,number>()
 steps.forEach((s,i)=>{if(!column.has(s.id))column.set(s.id,seen.has(s.id)&&i?1:0);for(const p of ports(s))if(p.go!=='end')column.set(p.go,Math.max(column.get(p.go)??0,column.get(s.id)!+1))})
 const down=new Map<number,number>()
 return {...graph,steps:graph.steps.map(s=>{const c=column.get(s.id)!,y=down.get(c)??40;down.set(c,y+height(s)+grid*2);return {...s,x:300+c*(box.width+80),y}})}
}
export const placed=(graph:Graph)=>graph.steps.every(s=>s.x!==undefined&&s.y!==undefined)
