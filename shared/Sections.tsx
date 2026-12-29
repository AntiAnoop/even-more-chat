import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import Icon from './Icon'
import {useAction,type Session} from './data'
import {loadLayout,type Layout,type Section} from './layout'
import OwnBuilder from './OwnBuilder'
import {iconOf,madeFrom,type OwnSection,type Start} from './own'
import {ready} from './ready'
import {requestId} from './crm'
import {packOf,packs,sections,type SectionKey,pageName} from './packs'
import {about} from './pages'
import {fill,say} from './say'
import {Told} from './Shell'
import {Body,Card,Choice,Field,Heading,IconTap,Muted,Pill,Row,Tap,color} from './ui'

const use=z.object({products:z.number(),orders:z.number(),carts:z.number(),automations:z.number(),forms:z.number(),answers:z.boolean(),units:z.number().default(0),holds:z.number().default(0),visits:z.number().default(0),visit_automations:z.number().default(0),due_automations:z.number(),offers:z.number().default(0),dues:z.number().default(0),courses:z.number().default(0),services:z.number().default(0),people:z.number().default(0),quotes:z.number().default(0),stays:z.number().default(0),bookings:z.number().default(0),vehicles:z.number().default(0),drives:z.number().default(0),tables:z.number().default(0),filings:z.number().default(0),dealers:z.number().default(0),packages:z.number().default(0),jobs:z.number().default(0),memberships:z.number().default(0),membership_automations:z.number().default(0),applications:z.number().default(0),application_automations:z.number().default(0)})
type Use=z.infer<typeof use>
// What the owner should know before a section leaves the menu.
const warnings=(key:SectionKey,u:Use)=>[...key==='products'||key==='orders'?[u.orders&&fill('Orders not finished yet: *',String(u.orders)),u.carts&&fill('Carts still open: *',String(u.carts)),u.automations&&fill('Automations that wait for orders or carts: *',String(u.automations))]:[],
 key==='properties'&&u.units&&fill('Properties that will be hidden: *',String(u.units)),key==='properties'&&u.holds&&fill('Holds still running: *',String(u.holds)),key==='payments'&&u.dues&&fill('Payments not finished yet: *',String(u.dues)),key==='payments'&&u.due_automations&&fill('Automations that wait for payments: *',String(u.due_automations)),key==='applications'&&u.applications&&fill('Applications still running: *',String(u.applications)),key==='applications'&&u.application_automations&&fill('Automations that wait for applications: *',String(u.application_automations)),key==='courses'&&u.courses&&fill('Courses that will be hidden: *',String(u.courses)),key==='services'&&u.services&&fill('Services that will be hidden: *',String(u.services)),key==='jobs'&&u.jobs&&fill('Jobs not finished: *',String(u.jobs)),key==='packages'&&u.packages&&fill('Packages that will be hidden: *',String(u.packages)),key==='vehicles'&&u.vehicles&&fill('Vehicles that will be hidden: *',String(u.vehicles)),key==='drives'&&u.drives&&fill('Test drives and services still planned: *',String(u.drives)),key==='dealers'&&u.dealers&&fill('Dealer companies: *',String(u.dealers)),key==='filings'&&u.filings&&fill('Company applications still open: *',String(u.filings)),key==='tables'&&u.tables&&fill('Table bookings still planned: *',String(u.tables)),key==='bookings'&&u.bookings&&fill('Trip and event bookings still open: *',String(u.bookings)),key==='rooms'&&u.stays&&fill('Room bookings still open: *',String(u.stays)),key==='quotes'&&u.quotes&&fill('Quotes still open: *',String(u.quotes)),key==='memberships'&&u.memberships&&fill('Memberships still running: *',String(u.memberships)),key==='memberships'&&u.membership_automations&&fill('Automations that wait for memberships: *',String(u.membership_automations)),key==='people'&&u.people&&fill('People that will be hidden: *',String(u.people)),key==='offers'&&u.offers&&fill('Offers still running: *',String(u.offers)),key==='visits'&&u.visits&&fill('Visits still planned: *',String(u.visits)),key==='visits'&&u.visit_automations&&fill('Automations that wait for visits: *',String(u.visit_automations)),key==='products'&&u.products&&fill('Products that will be hidden: *',String(u.products)),key==='ads'&&u.forms&&say('Your ad forms stay on, and their leads keep coming.'),key==='assistant'&&u.answers&&say('The assistant is still on. Turn it off first if you do not want it.')].filter(x=>!!x) as string[]
export default function Sections({client,workspace,denied,layout,change}:Session & {denied:()=>void,layout:Layout,change:(next:Layout)=>void}){
 const {busy,problem,act}=useAction(denied),[naming,rename]=useState<{key:SectionKey,name:string}|null>(null),[hiding,hide]=useState<{key:SectionKey,use:Use}|null>(null)
 const [building,build]=useState<OwnSection|'new'|null>(null),[removing,remove]=useState(''),[kind,browse]=useState(layout.category&&ready[layout.category]?layout.category:'realestate'),copies=useRef(new Map<string,object>())
 const pack=packOf(layout.category),shown=layout.sections.filter(s=>s.shown),hidden=layout.sections.filter(s=>!s.shown)
 const usual=(key:SectionKey)=>sections[key].page,plain=(key:SectionKey)=>pageName(usual(key),layout.category),called=(s:Section)=>s.name??say(plain(s.key)),nameOf=(key:SectionKey)=>called(layout.sections.find(s=>s.key===key)!)
 // Whatever the answer was, the latest version is shown afterwards.
 const send=async(fn:string,args:Record<string,unknown>)=>{
   const done=await act(async()=>{await client.rpc(fn,{workspace,expected:layout.version,...args}).throwOnError()})
   try{change(await loadLayout(client,workspace))}catch{/* The message above says it was not confirmed */}
   if(done){rename(null);hide(null)}
 }
 const save=(next:Section[])=>send('save_sections',{layout:next.map(({key,shown,name})=>({key,shown,name}))})
 const put=(key:SectionKey,on:boolean)=>save(layout.sections.map(s=>s.key===key||on&&sections[key].needs===s.key||!on&&sections[s.key].needs===key?{...s,shown:on}:s))
 const move=(key:SectionKey,by:number)=>{const list=[...shown],i=list.findIndex(s=>s.key===key);[list[i],list[i+by]]=[list[i+by],list[i]];return save([...list,...hidden])}
 const ask=(key:SectionKey)=>act(async()=>{hide({key,use:use.parse((await client.rpc('section_use',{workspace}).throwOnError()).data)})})
 const fits=(s:Section)=>!pack||pack.starts.includes(s.key)||!sections[s.key].extra
 const list=(title:string,rows:Section[])=>!!rows.length&&<Card><Heading>{title}</Heading>{rows.map(s=><View key={s.key} style={{flexDirection:'row',alignItems:'center',gap:14,minHeight:52}}><Icon name={about[usual(s.key)][0]} tint={color.muted}/>
 <View style={{flex:1,minWidth:0}}><Body raw>{called(s)}</Body><Muted>{about[usual(s.key)][1]}</Muted></View><IconTap icon="add" label={'Add '+called(s)} disabled={busy} tint={color.onInk} back={color.on} press={()=>void put(s.key,true)}/></View>)}</Card>
 // The same, for a section of their own: it has its own version.
 const tell=async(fn:string,s:OwnSection,args:object={})=>{
   await act(async()=>{await client.rpc(fn,{workspace,section:s.id,expected:s.version,...args}).throwOnError()})
   try{change(await loadLayout(client,workspace))}catch{/* As above */}
   remove('')
 }
 // The same copy is sent again when the answer was lost.
 const copy=async(s:Start)=>{
   const key=kind+s.name+say('Date'),made=copies.current.get(key)??{section:requestId(),expected:null,...madeFrom(s,requestId,say)};copies.current.set(key,made)
   await act(async()=>{await client.rpc('save_own_section',{workspace,...made}).throwOnError()},{same:'A section with this name is already there. Rename it first.'})
   try{change(await loadLayout(client,workspace))}catch{/* As above */}
 }
 const mine=new Set(layout.own.map(s=>s.name.toLowerCase())),offered=(ready[kind]??[]).filter(s=>!mine.has(s.name.toLowerCase())&&!mine.has(say(s.name).toLowerCase()))
 if(building)return <OwnBuilder {...{client,workspace,denied}} start={building==='new'?null:building} close={()=>build(null)} done={()=>{build(null);void loadLayout(client,workspace).then(change,()=>denied())}}/>
 return <><Muted>Choose what your team sees in the menu. Hiding a section never deletes anything.</Muted>
 {!!problem&&<Told>{problem}</Told>}
 {hiding&&<Card><Heading raw>{fill('Hide *?',nameOf(hiding.key))}</Heading>
 {warnings(hiding.key,hiding.use).map(w=><Body raw key={w}>{w}</Body>)}
 {hiding.key==='products'&&layout.sections.some(s=>s.key==='orders'&&s.shown)&&<Body>Orders are made of products, so Orders is hidden too.</Body>}
 <Muted>Nothing is deleted. You can add it again at any time.</Muted>
 <Row><Tap label="Hide it" tone="danger" disabled={busy} press={()=>void put(hiding.key,false)}/><Tap label="Keep it" disabled={busy} press={()=>hide(null)}/></Row></Card>}
 <Card><Heading>In your menu</Heading>{!shown.length&&<Muted>No sections yet. Add one below.</Muted>}
 {shown.map((s,i)=>naming?.key===s.key?<View key={s.key} style={{gap:10}}><Field label="Name in the menu" maxLength={30} editable={!busy} placeholder={plain(s.key)} value={naming.name} onChangeText={name=>rename({key:s.key,name})}/>
 <Row><Tap label="Save name" tone="primary" disabled={busy} press={()=>void save(layout.sections.map(x=>x.key===s.key?{...x,name:naming.name.trim()||null}:x))}/><Tap label="Cancel" disabled={busy} press={()=>rename(null)}/></Row></View>:
 <View key={s.key} style={{gap:2}}><View style={{flexDirection:'row',alignItems:'center',gap:14,minHeight:52}}><Icon name={about[usual(s.key)][0]} tint={color.muted}/><View style={{flex:1,minWidth:0}}><Body raw>{called(s)}</Body>{!!s.name&&<Muted>{plain(s.key)}</Muted>}</View>
 <IconTap icon="up" label={fill('Move * up',called(s))} disabled={busy||!i} press={()=>void move(s.key,-1)}/><IconTap icon="down" label={fill('Move * down',called(s))} disabled={busy||i===shown.length-1} press={()=>void move(s.key,1)}/></View>
 <Row><Tap tone="quiet" label="Rename" hint={'Rename '+called(s)} disabled={busy} press={()=>rename({key:s.key,name:s.name??''})}/><Tap tone="quiet" label="Hide" hint={'Hide '+called(s)} disabled={busy} press={()=>void ask(s.key)}/></Row></View>)}</Card>
 {list('Add a section',hidden.filter(fits))}
 {list('From other businesses',hidden.filter(s=>!fits(s)))}
 <Card><Heading>Ready-made sections</Heading><Muted>{layout.own.length<10?'One tap adds it. You can change its name, fields and steps later.':'You have 10 sections of your own, which is the most. Delete one to add another.'}</Muted>
 <Choice label="Ready-made for" value={kind} options={packs.filter(p=>ready[p.id]).map(p=>[p.id,say(p.name)] as [string,string])} disabled={busy} pick={browse}/>{!offered.length&&<Muted>You have all of these already.</Muted>}
 {offered.map(s=><View key={s.name} style={{flexDirection:'row',alignItems:'center',gap:14,minHeight:52}}><Icon name={iconOf(s.icon)} tint={color.muted}/><View style={{flex:1,minWidth:0}}><Body>{s.name}</Body><Muted raw>{(s.steps.length?s.steps:s.fields.map(f=>f[0])).map(x=>say(x)).join(s.steps.length?' → ':', ')}</Muted></View><IconTap icon="add" label={fill('Add ready-made *',say(s.name))} disabled={busy||layout.own.length>=10} tint={color.onInk} back={color.on} press={()=>void copy(s)}/></View>)}</Card>
 <Card><Heading>Your own sections</Heading><Muted>Nothing ready-made fits? Build a section with your own fields and steps.</Muted>
 {layout.own.map(s=><View key={s.id} style={{gap:2}}><View style={{flexDirection:'row',alignItems:'center',gap:14,minHeight:52}}><Icon name={iconOf(s.icon)} tint={color.muted}/><View style={{flex:1,minWidth:0}}><Body raw>{s.name}</Body>{(!s.shown||s.private)&&<Muted>{s.shown?'Only owners and managers':'Hidden from the menu'}</Muted>}</View></View>
 {removing===s.id?<><Muted>Only an empty section can be deleted. Hide it instead to keep what is in it.</Muted><Row><Tap label="Yes, delete it" tone="danger" disabled={busy} press={()=>void tell('delete_own_section',s)}/><Tap label="Keep it" disabled={busy} press={()=>remove('')}/></Row></>:
 <Row><Tap tone="quiet" label="Change" hint={fill('Change section *',s.name)} disabled={busy} press={()=>build(s)}/><Tap tone="quiet" label={s.shown?'Hide':'Show'} hint={(s.shown?'Hide ':'Show ')+s.name} disabled={busy} press={()=>void tell('show_own_section',s,{shown:!s.shown})}/>{!s.shown&&<Tap tone="quiet" label="Delete" hint={fill('Delete section *',s.name)} disabled={busy} press={()=>remove(s.id)}/>}</Row>}</View>)}
 {layout.own.length<10&&<Row><Tap label="Build your own section" disabled={busy} press={()=>build('new')}/></Row>}</Card>
 {!!pack?.coming.length&&<Card><Heading>Still being built</Heading><Muted>These are not ready yet. They appear above as soon as they work.</Muted><Row>{(pack?.coming??[]).map(c=><Pill key={c} tone="warn" label={c}/>)}</Row></Card>}
 <Card><Heading>Type of business</Heading><Muted>Changing it only changes what is suggested. Your sections, leads and stages stay.</Muted>
 <Choice label="Business" value={layout.category??''} options={[...layout.category?[]:[['',say('Choose one')] as [string,string]],...packs.map(p=>[p.id,say(p.name)] as [string,string])]} disabled={busy} pick={id=>void (id&&send('save_business',{business:id,variant:null}))}/>
 {!!pack?.types.length&&<Choice label="Which kind?" value={layout.subtype??''} options={[['',say('Choose later')],...pack.types.map(t=>[t,say(t)] as [string,string])]} disabled={busy} pick={t=>void send('save_business',{business:pack.id,variant:t||null})}/>}</Card></>
}
