import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {wordsOf} from './GiveLeads'
import {Told} from './Shell'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {useUnsaved} from './leave'
import {fill,say} from './say'
import {money} from './shop'
import {Body,Card,Choice,Field,Heading,Muted,Notice,Row,Tap,color} from './ui'

const branch=z.object({id:z.uuid(),version:z.number(),name:z.string(),address:z.string(),areas:z.array(z.string()),staff:z.array(z.uuid())})
type Branch=z.infer<typeof branch>
type Person={id:string,name:string}
type Scope=Session&{denied:()=>void}
const load=async({client,workspace}:Pick<Session,'client'|'workspace'>)=>z.array(branch).parse((await client.rpc('list_branches',{workspace}).throwOnError()).data)
// Shops, offices or campuses of one business (125_branches.sql). Only the owner sets them up, on the Team page.
export default function Branches({people,...scope}:Scope&{people:Person[]}){
 const {client,workspace,denied}=scope,list=useLoad(()=>load(scope),workspace),{busy,problem,act}=useAction(denied),[open,edit]=useState<Branch|null>(null),[removing,ask]=useState('')
 const nameOf=(id:string)=>people.find(p=>p.id===id)?.name
 return <Card><Heading>Branches</Heading><Muted>For a business with more than one shop, office or campus. Each branch gets its own staff, leads and numbers in Reports.</Muted>{!!problem&&<Told>{problem}</Told>}
 {open?<Editor key={open.id+open.version} {...{people,busy}} start={open} close={()=>edit(null)} save={async(next)=>{if(await act(async()=>{await client.rpc('save_branch',{workspace,branch:open.id,expected:open.version<0?null:open.version,...next}).throwOnError()},{same:'There is already a branch with this name.'}))edit(null);list.reload()}}/>
 :list.failed?<Notice>Could not load the branches.</Notice>:!list.data?<Muted>Loading…</Muted>:<>{list.data.map(b=><View key={b.id} style={{gap:4,paddingTop:10,borderTopWidth:1,borderColor:color.line}}><Body strong raw>{b.name}</Body>{!!b.address&&<Muted raw>{b.address}</Muted>}
  {b.areas.length>0&&<Muted raw>{fill('Areas: *',b.areas.join(', '))}</Muted>}<Muted raw>{b.staff.length?b.staff.map(nameOf).filter(Boolean).join(', '):say('Nobody works here yet')}</Muted>
  {removing===b.id?<><Notice>Remove this branch? Its leads stay, without a branch.</Notice><Row><Tap tone="danger" label="Remove branch" disabled={busy} press={()=>void act(async()=>{await client.rpc('remove_branch',{workspace,branch:b.id,expected:b.version}).throwOnError()}).then(()=>{ask('');list.reload()})}/><Tap label="Keep branch" press={()=>ask('')}/></Row></>
  :<Row><Tap label="Change" hint={fill('Change branch *',b.name)} disabled={busy} press={()=>edit(b)}/><Tap tone="quiet" label="Remove" hint={fill('Remove branch *',b.name)} disabled={busy} press={()=>ask(b.id)}/></Row>}</View>)}
 {list.data.length<50&&<Row><Tap label="Add a branch" disabled={busy} press={()=>edit({id:requestId(),version:-1,name:'',address:'',areas:[],staff:[]})}/></Row>}</>}</Card>
}
function Editor({start,people,busy,close,save}:{start:Branch,people:Person[],busy:boolean,close:()=>void,save:(next:Record<string,unknown>)=>void}){
 const [name,call]=useState(start.name),[address,place]=useState(start.address),[areas,cover]=useState(start.areas.join(', ')),[staff,pick]=useState(start.staff.filter(id=>people.some(p=>p.id===id)))
 const now=JSON.stringify([name,address,areas,staff]),first=useRef(now).current,words=wordsOf(areas),wrong=words.length>60||words.some(w=>w.length<2||w.length>40);useUnsaved(now!==first)
 return <View style={{gap:12}}><Field label="Branch name" placeholder="Andheri" maxLength={40} editable={!busy} value={name} onChangeText={call}/><Field label="Branch address (optional)" maxLength={200} multiline editable={!busy} value={address} onChangeText={place}/>
 <Field label="Areas it serves (optional)" placeholder="Andheri, Versova, 400053" maxLength={2000} multiline editable={!busy} value={areas} onChangeText={cover}/><Muted>Area names and PIN codes, with commas between them. When a lead’s details or an order’s address has one of these, this branch is chosen by itself.</Muted>
 {wrong&&<Muted>Each area needs 2 to 40 letters, and there can be 60 areas.</Muted>}
 <Body strong>Who works here</Body>{people.length?<Row>{people.map(p=><Tap raw key={p.id} label={p.name} selected={staff.includes(p.id)} disabled={busy} press={()=>pick(staff.includes(p.id)?staff.filter(id=>id!==p.id):[...staff,p.id])}/>)}</Row>:<Muted>Invite your team first.</Muted>}
 <Muted>A person works at one branch. A new lead of this branch goes to its agent with the fewest leads.</Muted>
 <Row><Tap tone="primary" label="Save branch" disabled={busy||!name.trim()||wrong||now===first} press={()=>save({branch_name:name,branch_address:address,branch_areas:words,branch_people:staff})}/><Tap label="Cancel" disabled={busy} press={close}/></Row></View>
}
// On a lead. Not there at all for a business without branches.
export function LeadBranch({lead,writer,changed,...scope}:Scope&{lead:string,writer:boolean,changed:()=>void}){
 const {client,workspace,denied}=scope,mine=useLoad(async()=>{const [all,one]=await Promise.all([load(scope),client.rpc('lead_branch',{workspace,lead}).throwOnError()]);return {all,one:z.uuid().nullable().parse(one.data)}},workspace+lead,true),{busy,problem,act}=useAction(denied),d=mine.data
 if(!d?.all.length)return null
 const at=d.all.find(b=>b.id===d.one)
 return <Card><Heading>Branch</Heading>{!!problem&&<Notice>{problem}</Notice>}{writer?<Choice label="Branch of this lead" value={d.one??''} options={[['',say('No branch')],...d.all.map(b=>[b.id,b.name] as [string,string])]} pick={id=>{if(!busy&&id!==(d.one??''))void act(async()=>{await client.rpc('set_lead_branch',{workspace,lead,branch:id||null}).throwOnError()}).then(()=>{mine.reload();changed()})}}/>:<Body raw>{at?.name??say('No branch')}</Body>}{!!at?.address&&<Muted raw>{at.address}</Muted>}</Card>
}
const rows=z.array(z.object({id:z.uuid().nullable(),name:z.string().nullable(),leads:z.number(),won:z.number(),orders:z.number(),sold:z.number(),received:z.number()}))
export function BranchReport({client,workspace,days,round,orders,payments}:Pick<Session,'client'|'workspace'>&{days:number,round:number,orders:boolean,payments:boolean}){
 const t=useLoad(async()=>rows.parse((await client.rpc('branch_report',{workspace,days}).throwOnError()).data),[workspace,days,round].join(' '))
 if(!t.failed&&!t.data?.length)return null
 return <Card><Heading>Branches</Heading>{t.failed?<Notice>Could not load the branches.</Notice>:t.data!.filter(b=>b.id||b.leads||b.orders||b.received).map(b=><View key={b.id??'none'} style={{gap:2}}><Body strong raw>{b.name??say('No branch')}</Body><Muted raw>{[fill('New leads: *, won: *',String(b.leads),String(b.won)),...orders?[fill('Orders: *, *',String(b.orders),money(b.sold))]:[],...payments?[fill('Received: *',money(b.received))]:[]].join(' · ')}</Muted></View>)}</Card>
}
