import React,{useRef,useState} from 'react'
import {ScrollView,View,useWindowDimensions} from 'react-native'
import type {SupabaseClient} from '@supabase/supabase-js'
import {z} from 'zod'
import Attach from './ChatFiles'
import {NewOrder,SendProduct} from './ChatShop'
import SendProperty from './SendProperty'
import SendVisit from './SendVisit'
import AskPapers from './AskPapers'
import SendCourse from './SendCourse'
import SendService from './SendService'
import SendQuote from './SendQuote'
import SendPackage from './SendPackage'
import SendJob from './SendJob'
import SendStay from './SendStay'
import SendBooking from './SendBooking'
import SendVehicle from './SendVehicle'
import SendDrive from './SendDrive'
import SendFiling from './SendFiling'
import SendTable,{SendMenu} from './SendTable'
import SendOffer from './SendOffer'
import SendDue from './SendDue'
import {Suggest,Summary} from './ChatAssist'
import {Buttons} from './Templates'
import Variables from './Variables'
import {fillName,savedReplies} from './SavedReplies'
import {loadConfig,requestId} from './crm'
import {useAction,useLoad} from './data'
import type {IconName} from './icons'
import {useLayout} from './layout'
import {leaving} from './leave'
import {templates,type Rule} from './marketing'
import {Body,Empty,Field,Heading,IconTap,Item,Muted,Notice,Row,Search,Tap,color} from './ui'
import {say} from './say'

const approved=z.array(templates.element.pick({id:true,name:true,category:true,body:true,buttons:true,variables:true}))
type Template=z.infer<typeof approved>[number]
const assignment=z.object({assigned:z.uuid().nullable(),version:z.number(),can_clear:z.boolean(),agents:z.array(z.object({id:z.uuid(),address:z.string()}))}).nullable()
const seen=z.object({refused:z.string().nullable(),text:z.string().nullable()})
// Every reason of template_block, and the limits.
const reasons:Record<string,string>={
 no_lead:'This chat is not linked to a lead yet.',opted_out:'This person sent STOP. Nothing can be sent to them.',
 no_phone:'This lead has no phone number. Add one in the lead first.',phone_changed:'The phone number just changed. Try again.',
 no_consent:'No marketing permission is recorded for this person. If they agreed, record it in the lead first.',
 access_changed:'You no longer have this chat.',template_unavailable:'This template is not approved any more. Choose another one.',template_changed:'This template changed. Choose it again.',
 number_off:'This WhatsApp number is turned off.',missing_data:'The lead has no value for part of this message. Choose something else to fill it.',
 too_long:'The message is too long with this lead\'s details.',paused:'Sending is paused for this workspace. The owner can see why in More.',closed:'This workspace is closed.',
 disabled:'Sending is turned off for now.',tenant_limit:'This workspace reached its daily limit, which resets at midnight UTC.',global_limit:'Shared sending capacity is full. Try again later.',
 conflict:'This message could not be matched. Check the chat before sending again.'}
const accepted=['queued','sending','unknown','sent']
type Place={client:SupabaseClient,workspace:string,thread:string}
export type Panel=''|'menu'|'replies'|'template'|'assign'|'file'|'tags'|'product'|'property'|'course'|'service'|'papers'|'package'|'quote'|'stay'|'booking'|'vehicle'|'drive'|'table'|'filing'|'menu_list'|'job'|'visit'|'due'|'offer'|'order'|'suggest'|'summary'
export type Tools={shop:boolean,assistant:boolean}
const titles:Partial<Record<Panel,string>>={product:'Send a product',property:'Send a property',course:'Send a course',service:'Send a service',papers:'Ask for papers',package:'Send a package',quote:'Send a quote',stay:'Send room booking',booking:'Send a booking',vehicle:'Send a vehicle',drive:'Send drive or service time',table:'Send table booking',filing:'Send papers or status',menu_list:'Send the menu',job:'Send job details',visit:'Site visit',due:'Ask for payment',offer:'Send an offer',order:'New order',suggest:'Suggest a reply',summary:'Sum up this chat'}
type Props=Place & {role:string,name:string,linked:boolean,tools:Tools,reply:'open'|'opted_out'|'disabled'|'window_closed'|undefined,panel:Panel,open:(panel:Panel)=>void,note:()=>void,draft:string,write:(text:string)=>void,changed:()=>void,lead?:()=>void}
// Stays mounted while the chat reloads, so a template without a confirmed answer is not lost.
export default function ChatTools({role,name,linked,tools,reply,panel,open,note,draft,write,changed,lead,...place}:Props){
 const tall=useWindowDimensions().height,{on,calls,care,food}=useLayout()
 const close=()=>open('')
 if(!panel||!reply&&!['template','file','product','property','course','papers','package','quote','stay','booking','vehicle','drive','table','filing','menu_list','job','visit','due','offer','order'].includes(panel))return null
 if(panel==='menu'){
   const all:[boolean,IconName,string,()=>void][]=[[reply==='open','clip','Attach a file',()=>open('file')],[reply==='open'&&tools.assistant,'spark','Suggest a reply',()=>open('suggest')],[reply==='open','chatsLine','Saved replies',()=>open('replies')],[reply==='open'&&tools.shop,'bag',food?'Send a dish':'Send a product',()=>open('product')],[reply==='open'&&tools.shop&&food,'note','Send the menu',()=>open('menu_list')],[linked&&reply==='open'&&on('filings'),'note','Send papers or status',()=>open('filing')],[linked&&reply==='open'&&on('tables'),'clock','Send table booking',()=>open('table')],[reply==='open'&&on('properties'),'home','Send a property',()=>open('property')],[reply==='open'&&on('courses'),'note','Send a course',()=>open('course')],[reply==='open'&&on('packages'),'tag','Send a package',()=>open('package')],[linked&&reply==='open'&&on('quotes'),'note','Send a quote',()=>open('quote')],[reply==='open'&&on('vehicles'),'key','Send a vehicle',()=>open('vehicle')],[linked&&reply==='open'&&on('drives'),'clock','Send drive or service time',()=>open('drive')],[linked&&reply==='open'&&on('bookings'),'calendar','Send a booking',()=>open('booking')],[linked&&reply==='open'&&on('rooms'),'home','Send room booking',()=>open('stay')],[linked&&reply==='open'&&on('jobs'),'tasks','Send job details',()=>open('job')],[reply==='open'&&on('services'),'tasks','Send a service',()=>open('service')],[linked&&reply==='open'&&on('applications'),'clip','Ask for papers',()=>open('papers')],[linked&&reply==='open'&&on('visits'),'calendar',care?'Appointment':calls?'Call or visit':'Site visit',()=>open('visit')],[linked&&reply==='open'&&on('payments'),'rupee','Ask for payment',()=>open('due')],[reply==='open'&&on('offers'),'tag','Send an offer',()=>open('offer')],[linked&&tools.shop&&on('orders'),'cart','New order',()=>open('order')],[reply==='open'||reply==='window_closed','templates','Send a template',()=>open('template')],[tools.assistant,'reports','Sum up this chat',()=>open('summary')],[linked,'note','Add a team note',()=>{close();note()}],[linked,'tag','Tags',()=>open('tags')],[linked&&(role==='owner'||role==='manager'),'person','Assign this chat',()=>open('assign')]]
   return <View testID="panel" style={{alignSelf:'flex-start',minWidth:240,paddingVertical:8,borderRadius:16,backgroundColor:color.card,shadowColor:'#0b141a',shadowOpacity:.16,shadowRadius:12,shadowOffset:{width:0,height:2},elevation:6}}>{all.filter(x=>x[0]).map(([,icon,label,press])=><Item key={label} icon={icon} title={label} press={press}/>)}</View>
 }
 const title=panel==='product'&&food?'Send a dish':panel==='visit'&&care?'Appointment':panel==='visit'&&calls?'Call or visit':titles[panel]?titles[panel]:panel==='replies'?'Saved replies':panel==='file'?'Attach a file':panel==='template'?'Send a template':panel==='tags'?'Tags':'Assign this chat'
 return <View testID="panel" style={{borderRadius:16,borderWidth:1,borderColor:color.line,backgroundColor:color.card,overflow:'hidden',display:reply?'flex':'none'}}>
 {panel!=='template'&&<Bar title={title} close={()=>leaving(close)}/>}
 {panel==='template'?<Sending {...place} tall={tall*.55} close={close} changed={changed} lead={lead}/>:panel==='file'?<ScrollView style={{maxHeight:tall*.55}} keyboardShouldPersistTaps="handled"><Attach {...place} close={close} changed={changed}/></ScrollView>:panel==='product'||panel==='property'||panel==='course'||panel==='service'||panel==='papers'||panel==='package'||panel==='quote'||panel==='stay'||panel==='booking'||panel==='vehicle'||panel==='drive'||panel==='table'||panel==='filing'||panel==='menu_list'||panel==='job'||panel==='visit'||panel==='due'||panel==='offer'||panel==='order'||panel==='suggest'||panel==='summary'?<ScrollView style={{maxHeight:tall*.55}} keyboardShouldPersistTaps="handled" contentContainerStyle={{paddingBottom:12}}>{panel==='product'?<SendProduct {...place} linked={linked} close={close} changed={changed}/>:panel==='property'?<SendProperty {...place} close={close} changed={changed}/>:panel==='course'?<SendCourse {...place} close={close} changed={changed}/>:panel==='service'?<SendService {...place} close={close} changed={changed}/>:panel==='papers'?<AskPapers {...place} close={close} changed={changed}/>:panel==='package'?<SendPackage {...place} close={close} changed={changed}/>:panel==='quote'?<SendQuote {...place} close={close} changed={changed}/>:panel==='vehicle'?<SendVehicle {...place} close={close} changed={changed}/>:panel==='drive'?<SendDrive {...place} close={close} changed={changed}/>:panel==='table'?<SendTable {...place} close={close} changed={changed}/>:panel==='filing'?<SendFiling {...place} close={close} changed={changed}/>:panel==='menu_list'?<SendMenu {...place} close={close} changed={changed}/>:panel==='booking'?<SendBooking {...place} close={close} changed={changed}/>:panel==='stay'?<SendStay {...place} close={close} changed={changed}/>:panel==='job'?<SendJob {...place} close={close} changed={changed}/>:panel==='visit'?<SendVisit {...place} close={close} changed={changed}/>:panel==='due'?<SendDue {...place} close={close} changed={changed}/>:panel==='offer'?<SendOffer {...place} linked={linked} close={close} changed={changed}/>:panel==='order'?<NewOrder {...place} linked={linked} close={close} changed={changed}/>:panel==='suggest'?<Suggest {...place} close={close} write={text=>write(draft.trim()?draft.trimEnd()+'\n'+text:text)}/>:<Summary {...place} linked={linked} close={close} changed={changed}/>}</ScrollView>:<ScrollView style={{maxHeight:tall*.45}} keyboardShouldPersistTaps="handled" contentContainerStyle={{paddingBottom:12}}>
 {panel==='replies'?<Choose {...place} choose={text=>{write(draft.trim()?draft.trimEnd()+'\n'+fillName(text,name):fillName(text,name));close()}} room={4096-draft.length} name={name}/>:panel==='tags'?<Tags {...place} changed={changed}/>:<Assign {...place} close={close} changed={changed}/>}</ScrollView>}</View>
}
const Bar=({title,close,disabled=false}:{title:string,close:()=>void,disabled?:boolean})=><View style={{flexDirection:'row',alignItems:'center',paddingLeft:16,paddingRight:4,minHeight:48}}><View style={{flex:1}}><Heading>{title}</Heading></View><IconTap icon="close" label={'Close '+say(title).toLowerCase()} disabled={disabled} press={close}/></View>
function Choose({client,workspace,choose,room,name}:Place & {choose:(text:string)=>void,room:number,name:string}){
 const [typed,type]=useState('')
 const list=useLoad(async()=>savedReplies.parse((await client.rpc('list_saved_replies',{workspace}).throwOnError()).data),workspace)
 const words=typed.trim().toLowerCase(),shown=(list.data??[]).filter(r=>(r.name+' '+r.body).toLowerCase().includes(words))
 if(list.failed)return <Inset><Notice>Could not load saved replies.</Notice><Row><Tap label="Try again" press={list.reload}/></Row></Inset>
 if(!list.data)return <Inset><Muted>Loading…</Muted></Inset>
 if(!list.data.length)return <Empty title="No saved replies yet" help="An owner or manager adds them in More, Saved replies."/>
 return <><Inset><Search label="Search saved replies" value={typed} onChangeText={type}/></Inset>
 {!shown.length&&<Inset><Muted>No matches</Muted></Inset>}
 {shown.map(r=>{const fits=fillName(r.body,name).length<room;return <Item raw key={r.id} title={r.name} label={'Use '+r.name} detail={fits?fillName(r.body,name):'Too long to add to this message'} lines={2} press={()=>{if(fits)choose(r.body)}}/>})}</>
}
const labels=z.object({tags:z.array(z.string()),known:z.array(z.string())}).nullable()
function Tags({client,workspace,thread,changed}:Place & {changed:()=>void}){
 const {busy,problem,act}=useAction(changed),[typed,type]=useState('')
 const now=useLoad(async()=>labels.parse((await client.rpc('chat_tags',{workspace,thread}).throwOnError()).data),workspace+thread),t=now.data
 const set=async(tag:string,put:boolean)=>{if(await act(async()=>{await client.rpc('tag_chat',{workspace,thread,tag,put}).throwOnError()}))type('');now.reload()}
 const word=typed.trim().toLowerCase(),others=t?.known.filter(k=>!t.tags.includes(k)&&(!word||k.includes(word)))??[]
 return <Inset>{!!problem&&<Notice>{problem}</Notice>}
 {now.failed?<Notice>Could not load tags. You may no longer have access.</Notice>:!t?<Muted>{now.loading?'Loading…':'This chat is not linked to a lead yet.'}</Muted>:<>
 {t.tags.length?<><Row>{t.tags.map(k=><Tap raw key={k} label={k} hint={'Remove tag '+k} selected disabled={busy} press={()=>void set(k,false)}/>)}</Row><Muted>Tap a tag to remove it.</Muted></>:<Muted>No tags yet.</Muted>}
 <Field label="New tag" autoCapitalize="none" maxLength={30} editable={!busy} value={typed} onChangeText={type}/>
 <Row><Tap tone="primary" label="Add tag" disabled={busy||!word||word.includes(',')||t.tags.includes(word)||t.tags.length>=20} press={()=>void set(word,true)}/></Row>
 {!!others.length&&<><Muted>Used before</Muted><Row>{others.map(k=><Tap raw key={k} label={k} hint={'Add tag '+k} selected={false} disabled={busy||t.tags.length>=20} press={()=>void set(k,true)}/>)}</Row></>}
 <Muted>Tags belong to the lead, so they also show on its page.</Muted></>}</Inset>
}
function Assign({client,workspace,thread,close,changed}:Place & {close:()=>void,changed:()=>void}){
 const {busy,problem,act}=useAction(changed)
 const now=useLoad(async()=>assignment.parse((await client.rpc('chat_assignment',{workspace,thread}).throwOnError()).data),workspace+thread),a=now.data
 const give=async(assignee:string|null)=>{if(await act(async()=>{await client.rpc('assign_chat',{workspace,thread,expected:a?.version,assignee}).throwOnError()})){close();changed()}else now.reload()}
 return <Inset>{!!problem&&<Notice>{problem}</Notice>}
 {now.failed?<Notice>Could not load your team. You may no longer have access.</Notice>:!a?<Muted>{now.loading?'Loading…':'This chat is not linked to a lead yet.'}</Muted>:<>
 <Muted>Only the agent you choose, their manager and owners can read this chat.</Muted>
 {!a.agents.length&&<Notice tone="warn">There is no agent you can choose yet.</Notice>}
 <Row>{a.agents.map(m=><Tap raw key={m.id} label={m.address} hint={'Assign chat to '+m.address} selected={a.assigned===m.id} disabled={busy||a.assigned===m.id} press={()=>void give(m.id)}/>)}
 {a.can_clear&&<Tap label="Nobody" hint="Assign chat to nobody" selected={!a.assigned} disabled={busy||!a.assigned} press={()=>void give(null)}/>}</Row></>}</Inset>
}
const Inset=({children}:{children:React.ReactNode})=><View style={{paddingHorizontal:16,paddingVertical:4,gap:10}}>{children}</View>
type Attempt={request:string,template:string,mapping:Record<string,Rule>,seen:string}
function Sending({client,workspace,thread,tall,close,changed,lead}:Place & {tall:number,close:()=>void,changed:()=>void,lead?:()=>void}){
 const {busy,problem,act,warn}=useAction(changed)
 const [chosen,pick]=useState<Template|null>(null),[mapping,map]=useState<Record<string,Rule>>({}),[look,show]=useState<z.infer<typeof seen>|null>(null),[refused,refuse]=useState(''),[unconfirmed,hold]=useState(false)
 // Kept until the server gives a definite answer, so retrying cannot send twice.
 const pending=useRef<Attempt|null>(null)
 const setup=useLoad(async()=>{const [list,config]=await Promise.all([client.rpc('chat_templates',{workspace,thread}).throwOnError(),loadConfig(client,workspace)]);return {list:approved.parse(list.data),fields:config.fields}},workspace+thread)
 const empty=(r?:Rule)=>!r||r.from==='text'&&!r.text.trim()
 const preview=(t:Template,m:Record<string,Rule>)=>act(async()=>{refuse('');show(seen.parse((await client.rpc('preview_chat_template',{workspace,thread,template:t.id,mapping:m}).throwOnError()).data))})
 const choose=(t:Template)=>{const m:Record<string,Rule>=Object.fromEntries(t.variables.map(v=>[v,v==='name'?{from:'name'}:{from:'text',text:''}]));pick(t);map(m);show(null);refuse('');if(!t.variables.some(v=>empty(m[v])))void preview(t,m)}
 const send=async()=>{
   if(!pending.current){if(!chosen||!look?.text)return;pending.current={request:requestId(),template:chosen.id,mapping,seen:look.text}}
   const attempt=pending.current
   let lost=false,result=''
   const done=await act(async()=>{
     try{result=z.string().parse((await client.rpc('send_chat_template',{workspace,thread,...attempt}).throwOnError()).data)}
     catch(error){lost=!(error instanceof Object&&'code' in error&&error.code);throw error}
   })
   hold(lost)
   if(lost)return warn('No confirmation received. Check again safely. The same message will not be sent twice.')
   pending.current=null
   // Stale: the lead or template changed after the preview, so it has to be looked at again.
   if(!done)return show(null)
   if(!accepted.includes(result))return refuse(result)
   close();changed()
 }
 const why=refused||look?.refused,locked=busy||unconfirmed
 return <><Bar title="Send a template" close={close} disabled={locked}/><ScrollView style={{maxHeight:tall}} keyboardShouldPersistTaps="handled" contentContainerStyle={{paddingBottom:12}}><Inset>
 {setup.failed?<><Notice>Could not load templates. You may no longer have access.</Notice><Row><Tap label="Try again" press={setup.reload}/></Row></>:!setup.data?<Muted>Loading…</Muted>:!setup.data.list.length?<Notice tone="warn">There is no approved template yet. An owner or manager creates them in More, Templates.</Notice>:<>
 {!chosen?<><Muted>Choose a message that was approved before.</Muted>{setup.data.list.map(t=><View key={t.id} style={{borderWidth:1,borderColor:color.line,borderRadius:12,overflow:'hidden'}}><Item raw title={t.name} label={'Use template '+t.name} detail={t.body} lines={2} press={()=>choose(t)}/></View>)}</>:<>
 <Row between><Body strong raw>{chosen.name}</Body><Tap tone="quiet" label="Change" hint="Choose another template" disabled={locked} press={()=>{pick(null);show(null);refuse('');warn('')}}/></Row>
 {!look&&<><Body raw>{chosen.body}</Body><Variables single names={chosen.variables} rule={v=>mapping[v]??{from:'text',text:''}} put={(v,next)=>map({...mapping,[v]:next})} fields={setup.data.fields} busy={locked}/>
 <Row><Tap tone="primary" label={busy?'Preparing…':'See the message'} disabled={locked||chosen.variables.some(v=>empty(mapping[v]))} press={()=>void preview(chosen,mapping)}/></Row></>}
 {look&&<>{!!look.text&&<View style={{borderRadius:12,padding:12,gap:8,backgroundColor:color.mine}}><Body raw>{look.text}</Body><Buttons list={chosen.buttons}/></View>}
 {!!why&&<Notice>{reasons[why]??'This cannot be sent now. Try again later.'}</Notice>}
 <Row>{!why&&<Tap tone="primary" label={busy?'Sending…':unconfirmed?'Check again':'Send this message'} disabled={busy} press={()=>void send()}/>}
 {!!why&&['no_phone','no_consent','missing_data'].includes(why)&&lead&&<Tap label="Open lead" press={lead}/>}
 {!!chosen.variables.length&&<Tap label="Edit" hint="Edit what fills the template" disabled={locked} press={()=>{show(null);refuse('')}}/>}</Row></>}</>}</>}
 {!!problem&&<Notice>{problem}</Notice>}</Inset></ScrollView></>
}
