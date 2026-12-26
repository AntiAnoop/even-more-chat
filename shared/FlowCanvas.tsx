import React,{useEffect,useRef,useState} from 'react'
import Icon from './Icon'
import type {IconName} from './icons'
import {fresh,stepId,stepNames,type Graph,type Step} from './automation'
import {add,box,canConnect,connect,height,lines,place,ports,reached,remove,type Port} from './canvas'
import {color} from './ui'
import {say,sayName} from './say'

// The drag-and-drop page, for browsers on wide screens. Phones use the list of steps.
export const drawable=true
export const stepIcons:Record<Step['type'],IconName>={message:'send',template:'templates',ask:'chats',condition:'fields',wait:'clock',tag:'note',stage:'leads',task:'tasks',assign:'team',booking:'calendar',handoff:'person'}
type Props={graph:Graph,set:(g:Graph)=>void,picked:string,pick:(id:string)=>void,about:(s:Step)=>string,starts:string,types:Step['type'][],busy:boolean,visited:Set<string>}
type Drag={kind:'step',id:string,dx:number,dy:number}|{kind:'line',id:string,key:string}|{kind:'new',type:Step['type']}
type Spot={x:number,y:number}
const start={x:20,y:40}
// An answer the owner wrote is shown as written.
const way=(s:Step,p:Port)=>s.type==='ask'&&s.options.some(o=>o.label.trim()===p.label)?p.label:say(p.label)
const face='-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif',font={fontFamily:face,margin:0}
export default function FlowCanvas({graph,set,picked,pick,about,starts,types,busy,visited}:Props){
 const area=useRef<HTMLDivElement>(null),drag=useRef<Drag|null>(null),from=useRef<Spot>({x:0,y:0}),moved=useRef(false),stop=useRef<(()=>void)|null>(null)
 const [at,follow]=useState<Spot|null>(null),[zoom,scale]=useState(1),[joining,join]=useState<{id:string,key:string}|null>(null)
 // The pointer handlers below outlive one drawing of the page, so they read the newest values here.
 const now=useRef({graph,set,zoom});now.current={graph,set,zoom}
 useEffect(()=>()=>stop.current?.(),[])
 const {steps}=graph,seen=reached(steps),all=lines(graph)
 const spot=(s:Step)=>({x:s.x??0,y:s.y??0})
 const wide=Math.max(900,...steps.map(s=>spot(s).x+box.width+200)),tall=Math.max(560,...steps.map(s=>spot(s).y+height(s)+120))
 const outOf=(id:string,key:string):Spot=>{
   const s=steps.find(x=>x.id===id)
   if(!s)return {x:start.x+200,y:start.y+42}
   const list=ports(s),i=Math.max(0,list.findIndex(p=>p.key===key)),{x,y}=spot(s)
   return {x:x+box.width,y:list.length>1?y+box.height+i*box.port+box.port/2-6:y+42}
 }
 const into=(id:string):Spot=>{const s=steps.find(x=>x.id===id)!;return {x:spot(s).x,y:spot(s).y+42}}
 const curve=(a:Spot,b:Spot)=>{const bend=Math.max(40,Math.abs(b.x-a.x)/2);return `M${a.x} ${a.y} C${a.x+bend} ${a.y} ${b.x-bend} ${b.y} ${b.x} ${b.y}`}
 const inside=(e:PointerEvent|React.PointerEvent):Spot=>{const r=area.current!.getBoundingClientRect();return {x:(e.clientX-r.left)/now.current.zoom,y:(e.clientY-r.top)/now.current.zoom}}
 const target=(p:Spot)=>[...now.current.graph.steps].reverse().find(s=>p.x>=spot(s).x-16&&p.x<=spot(s).x+box.width&&p.y>=spot(s).y-8&&p.y<=spot(s).y+height(s)+8)
 const finish=(p:Spot,shown:boolean)=>{
   const d=drag.current,{graph:g,set:save}=now.current
   if(!d)return
   if(d.kind==='step'){if(moved.current)save(place(g,d.id,p.x-d.dx,p.y-d.dy));else pick(d.id);return}
   if(d.kind==='line'){
     if(!moved.current){join(j=>j?.id===d.id&&j.key===d.key?null:d);return}
     const s=target(p)
     // Letting go over an empty place takes the line away.
     if(!s){if(d.id!=='start')save(connect(g,d.id,d.key,'end'))}
     else if(canConnect(g,d.id,s.id))save(connect(g,d.id,d.key,s.id))
     return
   }
   if(!moved.current){append(d.type);return}
   if(!shown||g.steps.length>=30)return
   const id=stepId(g.steps),near=lines(g).map(l=>{const a=outOf(l.from,l.key),b=into(l.to);return {l,far:Math.hypot((a.x+b.x)/2-p.x,(a.y+b.y)/2-p.y)}}).sort((a,b)=>a.far-b.far)[0]
   let next=place(add(g,fresh(d.type,id)),id,p.x-box.width/2,p.y-30)
   // Dropped on a line: the new step goes in between.
   if(near?.far<44&&near.l.from!=='start'){next=connect(next,near.l.from,near.l.key,id);const s=next.steps.find(x=>x.id===id)!;if(ports(s).length)next=connect(next,id,ports(s)[0].key,near.l.to)}
   save(next);pick(id)
 }
 const begin=(d:Drag)=>(e:React.PointerEvent)=>{
   if(busy||e.button)return
   e.preventDefault();e.stopPropagation();(e.currentTarget as HTMLElement).focus()
   stop.current?.();drag.current=d;moved.current=false;from.current={x:e.clientX,y:e.clientY}
   const view=()=>area.current!.parentElement!.getBoundingClientRect()
   const move=(m:PointerEvent)=>{if(!moved.current&&Math.hypot(m.clientX-from.current.x,m.clientY-from.current.y)<5)return;moved.current=true;follow(inside(m))}
   const up=(u:PointerEvent)=>{const r=view();finish(inside(u),u.clientX>r.left&&u.clientX<r.right&&u.clientY>r.top&&u.clientY<r.bottom);end()}
   const key=(k:KeyboardEvent)=>{if(k.key==='Escape')end()}
   const end=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',end);window.removeEventListener('keydown',key);drag.current=null;follow(null);stop.current=null}
   stop.current=end
   window.addEventListener('pointermove',move);window.addEventListener('pointerup',up);window.addEventListener('pointercancel',end);window.addEventListener('keydown',key)
 }
 // A click or the Enter key adds the step after the chosen one, or after the last.
 const append=(type:Step['type'])=>{
   if(busy||steps.length>=30)return
   const id=stepId(steps),chosen=steps.find(s=>s.id===picked)??steps.filter(s=>seen.has(s.id)).at(-1),free=chosen&&ports(chosen).find(p=>!all.some(l=>l.from===chosen.id&&l.key===p.key))
   const x=chosen?spot(chosen).x+box.width+80:start.x+280
   let y=chosen?spot(chosen).y:start.y
   while(steps.some(s=>Math.abs(spot(s).x-x)<box.width&&y<spot(s).y+height(s)+10&&y+box.height>spot(s).y))y+=40
   set(place(add(graph,fresh(type,id),chosen&&free?{id:chosen.id,key:free.key}:undefined),id,x,y));pick(id)
 }
 const press=(s:Step)=>(e:React.KeyboardEvent)=>{
   if(busy||e.target!==e.currentTarget)return
   const go={ArrowLeft:[-20,0],ArrowRight:[20,0],ArrowUp:[0,-20],ArrowDown:[0,20]}[e.key]
   if(go){e.preventDefault();set(place(graph,s.id,spot(s).x+go[0],spot(s).y+go[1]))}
   else if(e.key==='Enter'||e.key===' '){e.preventDefault();choose(s.id)}
   else if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();set(remove(graph,s.id));pick('')}
   else if(e.key==='Escape')join(null)
 }
 const choose=(id:string)=>{if(joining&&canConnect(graph,joining.id,id))set(connect(graph,joining.id,joining.key,id));else pick(id);join(null)}
 const d=drag.current,pulling=at&&d?.kind==='line'?d:null,over=pulling&&at?target(at):undefined
 const dot=(id:string,key:string,label:string,p:Spot)=>{
   const on=joining?.id===id&&joining.key===key
   return <button key={id+key} type="button" title={say('Drag to another step')} aria-label={label} aria-pressed={on} disabled={busy} onPointerDown={begin({kind:'line',id,key})}
     onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();join(on?null:{id,key})}}}
     style={{...font,position:'absolute',left:p.x-12,top:p.y-12,width:24,height:24,padding:0,border:0,background:'transparent',cursor:'crosshair',touchAction:'none',display:'grid',placeItems:'center',zIndex:2}}>
     <span style={{width:on?16:12,height:on?16:12,borderRadius:9,background:on?color.accent:color.card,border:'2px solid '+color.accent,boxSizing:'border-box'}}/></button>
 }
 const small={...font,minWidth:32,height:32,borderRadius:16,border:'1px solid '+color.outline,background:color.card,color:color.ink,fontSize:14,cursor:'pointer'}
 return <div style={{display:'flex',gap:12,minWidth:0,flex:1,fontFamily:face}}>
 <div role="group" aria-label={say('Steps to add')} style={{width:164,flexShrink:0,alignSelf:'flex-start',boxSizing:'border-box',padding:'8px 0',borderRadius:16,background:color.card}}><div style={{padding:'4px 16px 8px',fontSize:14,fontWeight:500,color:color.muted}}>{say('Add a step')}</div>{types.map(type=><button key={type} type="button" aria-label={sayName('Add step '+say(stepNames[type]))} title={say('Drag onto the page, or click to add')} disabled={busy||steps.length>=30} onPointerDown={begin({kind:'new',type})}
   onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();append(type)}}}
   style={{...font,display:'flex',alignItems:'center',gap:12,width:'100%',height:44,padding:'0 16px',border:0,background:'transparent',color:color.ink,fontSize:14,textAlign:'left',cursor:'grab',touchAction:'none'}}><Icon name={stepIcons[type]} size={20} tint={color.muted}/>{say(stepNames[type])}</button>)}</div>
 <div style={{position:'relative',flex:1,minWidth:0}}>
 <div data-canvas style={{overflow:'auto',height:'calc(100vh - 98px)',minHeight:420,borderRadius:16,border:'1px solid '+color.line,background:color.wall}}>
 <div ref={area} onPointerDown={e=>{if(e.target===e.currentTarget){join(null);pick('start')}}} style={{position:'relative',width:wide,minWidth:`${100/zoom}%`,height:tall,minHeight:`${100/zoom}%`,transform:`scale(${zoom})`,transformOrigin:'0 0',backgroundImage:`radial-gradient(${color.outline} 1px, transparent 1px)`,backgroundSize:'20px 20px',userSelect:'none'}}>
 <svg aria-hidden width={wide} height={tall} style={{position:'absolute',inset:0,pointerEvents:'none'}}>
 {all.filter(l=>!(pulling&&pulling.id===l.from&&pulling.key===l.key)).map(l=>{const hot=(l.from==='start'||visited.has(l.from))&&visited.has(l.to);return <path key={l.from+l.key} data-line={l.from+' '+l.to} d={curve(outOf(l.from,l.key),into(l.to))} fill="none" stroke={hot?color.accent:color.field} strokeWidth={hot?3:2}/>})}
 {pulling&&at&&<path d={curve(outOf(pulling.id,pulling.key),over&&canConnect(graph,pulling.id,over.id)?into(over.id):at)} fill="none" stroke={over&&!canConnect(graph,pulling.id,over.id)?color.red:color.accent} strokeWidth={2} strokeDasharray="6 5"/>}</svg>
 <button type="button" aria-label={say('Start')+': '+starts} onClick={()=>{join(null);pick('start')}} style={{...font,position:'absolute',left:start.x,top:start.y,width:200,minHeight:84,textAlign:'left',padding:14,borderRadius:16,border:'2px solid '+(picked==='start'?color.accent:'transparent'),background:color.on,color:color.onInk,cursor:'pointer'}}><strong style={{fontWeight:600,fontSize:14}}>{say('Start')}</strong><div style={{fontSize:14,lineHeight:'19px',marginTop:4}}>{starts}</div></button>
 {!!steps.length&&dot('start','go',say('Choose the first step'),outOf('start','go'))}
 {steps.map((s,i)=>{
   const pulled=at&&d?.kind==='step'&&d.id===s.id&&moved.current?{x:Math.max(0,at.x-d.dx),y:Math.max(0,at.y-d.dy)}:spot(s),list=ports(s),loose=!seen.has(s.id),open=(joining||pulling)&&canConnect(graph,(joining??pulling)!.id,s.id)
   return <React.Fragment key={s.id}><div role="button" tabIndex={0} aria-label={say(`Step ${i+1}`)+': '+say(stepNames[s.type])} aria-pressed={picked===s.id} data-step={s.id} onKeyDown={press(s)} onPointerDown={e=>{if(joining){e.preventDefault();e.stopPropagation();choose(s.id);return}const p=inside(e);begin({kind:'step',id:s.id,dx:p.x-spot(s).x,dy:p.y-spot(s).y})(e)}}
     style={{position:'absolute',left:pulled.x,top:pulled.y,width:box.width,height:height(s),boxSizing:'border-box',borderRadius:16,background:color.card,color:color.ink,cursor:'grab',touchAction:'none',boxShadow:'0 1px 3px rgba(0,0,0,.14)',zIndex:d?.kind==='step'&&d.id===s.id?3:1,
       border:picked===s.id||visited.has(s.id)?'2px solid '+color.accent:open?'2px dashed '+color.accent:loose?'2px dashed '+color.amber:'1px solid '+color.line}}>
     <div style={{display:'flex',gap:10,padding:'12px 14px',height:box.height,boxSizing:'border-box'}}><span style={{width:32,height:32,flexShrink:0,borderRadius:16,background:color.on,display:'grid',placeItems:'center'}}><Icon name={stepIcons[s.type]} size={18} tint={color.onInk}/></span>
     <div style={{minWidth:0}}><div style={{fontSize:14,lineHeight:'18px',fontWeight:600}}>{`${i+1}. ${say(stepNames[s.type])}`}</div><div style={{fontSize:13,lineHeight:'17px',marginTop:2,color:loose?color.amber:color.muted,display:'-webkit-box',WebkitLineClamp:2,WebkitBoxOrient:'vertical',overflow:'hidden',overflowWrap:'anywhere'}}>{loose?say('Not connected yet'):about(s)}</div></div></div>
     {list.length>1&&list.map(p=><div key={p.key} style={{height:box.port,lineHeight:'14px',padding:'0 20px 0 14px',fontSize:13,textAlign:'right',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{way(s,p)}</div>)}</div>
     {!(at&&d?.kind==='step'&&d.id===s.id)&&list.map(p=>dot(s.id,p.key,say(`Connect step ${i+1}`)+(list.length>1?', '+way(s,p):''),outOf(s.id,p.key)))}</React.Fragment>
 })}
 {at&&d?.kind==='new'&&<div style={{position:'absolute',left:at.x-box.width/2,top:at.y-30,width:box.width,padding:14,boxSizing:'border-box',borderRadius:16,background:color.card,color:color.ink,border:'2px solid '+color.accent,fontSize:14,fontWeight:600,pointerEvents:'none',zIndex:4,opacity:.9}}>{say(stepNames[d.type])}</div>}
 {!steps.length&&<div style={{position:'absolute',left:300,top:60,width:340,color:color.muted,fontSize:15,lineHeight:'21px',pointerEvents:'none'}}>{say('Drag a step from the left and drop it here. The first one runs when the automation starts.')}</div>}
 </div></div>
 <div style={{position:'absolute',right:20,bottom:20,display:'flex',gap:6}}><button type="button" aria-label={say('Zoom out')} style={small} onClick={()=>scale(z=>Math.max(.5,+(z-.25).toFixed(2)))}>−</button><button type="button" aria-label={say('Zoom in')} style={small} onClick={()=>scale(z=>Math.min(1.25,+(z+.25).toFixed(2)))}>+</button></div>
 {joining&&<div role="status" style={{position:'absolute',left:20,bottom:20,padding:'8px 14px',borderRadius:18,background:color.on,color:color.onInk,fontSize:14}}>{say('Now choose the step it leads to')}</div>}</div></div>
}
