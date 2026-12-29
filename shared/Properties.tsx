import React,{useRef,useState} from 'react'
import {Pressable,ScrollView,Text,View} from 'react-native'
import {day,useTyped,type Shop} from './Order'
import {Decide,UnitState,factsOf,stateWord} from './Units'
import {Chips,Told,chipSize,useBar} from './Shell'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {useUnsaved} from './leave'
import {floorName,floorsOf,past,priceOf,project,projects,short,unitStates,type Project,type Unit} from './property'
import {fill,say} from './say'
import {goodSite,money,typed,wholeOf} from './shop'
import {z} from 'zod'
import {Body,Card,Empty,Field,Heading,Item,Muted,Notice,Row,Search,Tap,color} from './ui'

type Send=(fn:string,args:Record<string,unknown>,words?:{same?:string,changed?:string,lost?:string})=>Promise<boolean>
type Way=Session & {denied:()=>void}
const boss=(role:string)=>role==='owner'||role==='manager'
export default function Properties(session:Way){
 const {client,workspace,role}=session,{text,type,search}=useTyped(),[offset,skip]=useState(0),[open,show]=useState<{id:string,fresh:boolean}|null>(null)
 const list=useLoad(async()=>projects.parse((await client.rpc('list_projects',{workspace,search,skip:offset}).throwOnError()).data),[workspace,search,offset].join('|'))
 const back=()=>{show(null);list.reload()}
 useBar(open?{}:{refresh:list.reload,refreshLabel:'Refresh Properties'})
 if(open?.fresh)return <Facts key={open.id} {...session} id={open.id} close={back} saved={()=>show({id:open.id,fresh:false})}/>
 if(open)return <OneProject key={open.id} {...session} id={open.id} close={back}/>
 return <>{boss(role)&&<Row><Tap tone="primary" label="New project" press={()=>show({id:requestId(),fresh:true})}/></Row>}
 <Muted>{boss(role)?'A project holds its towers and flats, or its plots. Your team sees what is available and can hold it for a lead.':'See what is available, and hold it for a lead.'}</Muted>
 <Card style={{padding:6,borderRadius:26}}><Search label="Search projects" placeholder="Name or area" maxLength={60} value={text} onChangeText={v=>{type(v);skip(0)}}/></Card>
 {list.failed?<><Notice>Could not load projects.</Notice><Row><Tap label="Try again" hint="Load projects again" press={list.reload}/></Row></>:!list.data?<Muted>Loading…</Muted>:<>
 {!list.data.length?<Empty icon="home" title={search?'No matching projects':'No projects yet'} help={search?undefined:boss(role)?'Add your first project, then all its flats at once.':'An owner or manager adds them.'}/>:
 <Card style={{paddingHorizontal:0,paddingVertical:8}}>{list.data.slice(0,20).map(p=><Item raw key={p.id} icon="home" title={p.name} label={'Open project '+p.name} lines={2} detail={[p.area,fill('* available',String(p.available)),!!p.held&&fill('* on hold',String(p.held)),p.from_price!==null&&fill('from *',short(p.from_price))].filter(Boolean).join(' · ')} press={()=>show({id:p.id,fresh:false})}/>)}</Card>}
 {(offset>0||list.data.length>20)&&<Row between>{offset>0?<Tap label="Previous" press={()=>skip(offset-20)}/>:<View/>}{list.data.length>20&&<Tap label="Next" press={()=>skip(offset+20)}/>}</Row>}</>}</>
}
const look=():Record<string,[string,string]>=>({open:[color.on,color.onInk],hold:[color.amberSoft,color.amber],booked:[color.redSoft,color.red],sold:[color.soft,color.muted]})
function OneProject({id,close,...session}:Way & {id:string,close:()=>void}){
 const {client,workspace,role,denied}=session,[page,turn]=useState<''|'edit'|'add'>(''),[unit,choose]=useState(''),[tower,go]=useState(''),[state,filter]=useState(''),[told,tell]=useState('')
 const item=useLoad(async()=>project.nullable().parse((await client.rpc('get_project',{workspace,project:id}).throwOnError()).data),workspace+id,true),p=item.data
 const one=p?.units.find(u=>u.id===unit),inner=!!page||!!one
 useBar(inner?{}:{title:p?.name??'Project',back:close,backLabel:'Back to Properties',refresh:item.reload,refreshLabel:'Refresh project'})
 if(item.failed)return <><Notice>Could not load this project.</Notice><Row><Tap label="Try again" hint="Load project again" press={item.reload}/></Row></>
 if(!p)return item.loading?<Muted>Loading…</Muted>:<Notice>This project was removed.</Notice>
 const done=()=>{turn('');item.reload()}
 if(page==='edit')return <Facts {...session} id={id} start={p} close={done} saved={done} gone={close}/>
 if(page==='add')return <AddUnits {...session} p={p} close={()=>turn('')} added={(text,name)=>{tell(text);go(name);done()}}/>
 if(one)return <OneUnit {...session} u={one} p={p} close={()=>choose('')} changed={item.reload}/>
 const block=p.towers.find(t=>t.name.toLowerCase()===tower.toLowerCase())??p.towers[0],inside=p.units.filter(u=>u.tower===block?.id),count=(s:string)=>inside.filter(u=>!s||u.state===s).length,paints=look()
 const cell=(u:Unit)=>{const [back,front]=paints[u.state]??paints.sold,off=!!state&&u.state!==state;return <Pressable key={u.id} accessibilityRole="button" accessibilityLabel={[u.name,stateWord(u.state),factsOf(u),u.price!==null&&short(u.price)].filter(Boolean).join(', ')} onPress={()=>choose(u.id)} style={({pressed})=>({width:74,minHeight:54,borderRadius:10,padding:6,alignItems:'center',justifyContent:'center',backgroundColor:back,opacity:off?.25:pressed?.7:1})}>
 <Text style={{fontSize:15,lineHeight:20,fontWeight:'600',color:front}}>{u.name}</Text><Text numberOfLines={1} style={{fontSize:11,lineHeight:14,color:front}}>{u.state==='open'?u.price===null?u.type??stateWord('open'):short(u.price):stateWord(u.state)}</Text></Pressable>}
 return <>{!!told&&<Notice tone="warn" close={()=>tell('')}>{told}</Notice>}
 <Card>{!!(p.area||p.address)&&<Body raw>{[p.area,p.address].filter(Boolean).join(' · ')}</Body>}
 <Muted raw>{([['map','Map'],['brochure','Brochure'],['prices','Price list']] as const).map(([k,w])=>say(w)+': '+say(p[k]?'Added':'Not added')).join(' · ')}</Muted>
 {boss(role)&&<Row><Tap tone="primary" label="Add flats or plots" press={()=>turn('add')}/><Tap label="Edit project" press={()=>turn('edit')}/></Row>}</Card>
 {!block?<Empty icon="home" title="No flats or plots yet" help={boss(role)?'Add a whole tower at once.':'An owner or manager adds them.'}/>:<>
 {p.towers.length>1&&<View style={{marginHorizontal:-16}}><Chips>{p.towers.map(t=><Tap raw key={t.id} style={chipSize} label={t.name} hint={'Show tower '+t.name} selected={t.id===block.id} press={()=>{go(t.name);tell('')}}/>)}</Chips></View>}
 <Card><Row between><Heading raw>{block.name}</Heading></Row>
 <Row>{['',...unitStates.map(s=>s[0])].map(s=><Tap raw key={s} style={chipSize} label={`${s?stateWord(s):say('All')} ${count(s)}`} hint={'Show state: '+(s?stateWord(s):say('All'))} selected={state===s} press={()=>filter(s)}/>)}</Row>
 {inside.some(u=>u.floor===null)&&<View style={{flexDirection:'row',flexWrap:'wrap',gap:6}}>{inside.filter(u=>u.floor===null).map(cell)}</View>}
 <ScrollView horizontal><View style={{gap:6}}>{floorsOf(inside).map(([floor,row])=>floor!==null&&<View key={floor} style={{flexDirection:'row',alignItems:'center',gap:6}}><Text accessibilityLabel={fill('Floor *',floorName(floor))} style={{width:28,fontSize:13,color:color.muted}}>{floorName(floor)}</Text>{row.map(cell)}</View>)}</View></ScrollView></Card></>}</>
}
const story:Record<string,string>={hold:'Property held',booked:'Property booked',sold:'Property sold'}
function OneUnit({client,workspace,role,denied,u,p,close,changed}:Way & {u:Unit,p:Project,close:()=>void,changed:()=>void}){
 const [editing,edit]=useState(false),old=useLoad(async()=>past.parse((await client.rpc('unit_past',{workspace,unit:u.id}).throwOnError()).data),workspace+u.id+u.version,true)
 useBar(editing?{}:{title:fill('*, *',p.towers.find(t=>t.id===u.tower)?.name??'',u.name),back:close,backLabel:'Back to project'})
 if(editing)return <EditUnit client={client} workspace={workspace} denied={denied} u={u} close={()=>edit(false)} saved={()=>{edit(false);changed()}} gone={()=>{close();changed()}}/>
 return <><Card><Row between><Heading raw>{p.name}</Heading><UnitState state={u.state}/></Row>
 <Body raw>{u.price===null?say('Price on request'):money(u.price)}</Body>{!!factsOf(u)&&<Muted raw>{factsOf(u)}</Muted>}
 {!!u.lead_name&&<Body raw>{fill('For *',u.lead_name)}</Body>}{!!u.until&&<Muted raw>{fill('On hold until *',day(u.until))}</Muted>}
 <Decide key={u.version} client={client} workspace={workspace} u={u} boss={boss(role)} denied={denied} done={changed}/></Card>
 {boss(role)&&<Row><Tap label="Edit details" press={()=>edit(true)}/></Row>}
 {!!old.data?.length&&<Card><Heading>What happened</Heading>{old.data.map(c=><View key={c.id} style={{gap:2}}><Body raw>{[say(story[c.state]??c.state),c.lead_name].filter(Boolean).join(' · ')}</Body><Muted raw>{[day(c.at),c.ended&&fill('ended *',day(c.ended))].filter(Boolean).join(' · ')}</Muted></View>)}</Card>}</>
}
const cost='Write an amount, for example 65 lakh, 1.2 crore or 6500000.'
type Line={type:string,size:string,facing:string,price:string}
const read=(l:Line)=>{const price=priceOf(l.price),size=wholeOf(l.size,1e7);return price===undefined||size===undefined||size===0?null:{type:l.type.trim()||null,size,facing:l.facing||null,price}}
const sides=['East','West','North','South','North-East','North-West','South-East','South-West']
function LineFields({l,put,busy}:{l:Line,put:(l:Line)=>void,busy:boolean}){
 const wide=(a:React.ReactNode,b:React.ReactNode)=><View style={{flexDirection:'row',gap:12}}><View style={{flex:1,minWidth:0}}>{a}</View><View style={{flex:1,minWidth:0}}>{b}</View></View>
 return <>{wide(<Field label="Type" placeholder="2 BHK" maxLength={40} editable={!busy} value={l.type} onChangeText={type=>put({...l,type})}/>,<Field label="Size in sq ft" placeholder="950" keyboardType="numeric" maxLength={9} editable={!busy} value={l.size} onChangeText={size=>put({...l,size})}/>)}
 <Field label="Price" placeholder="65 lakh" maxLength={20} editable={!busy} value={l.price} onChangeText={price=>put({...l,price})}/>
 {priceOf(l.price)===undefined?<Muted>{cost}</Muted>:!!l.price&&<Muted raw>{money(priceOf(l.price)!)}</Muted>}
 {wholeOf(l.size,1e7)===undefined&&<Muted>Write the size as a whole number.</Muted>}
 <View style={{gap:6}}><Muted>Facing (optional)</Muted><Row>{sides.map(s=><Tap key={s} style={chipSize} label={s} hint={fill('Facing *',say(s))} selected={l.facing===s} disabled={busy} press={()=>put({...l,facing:l.facing===s?'':s})}/>)}</Row></View></>
}
const useSend=({client,workspace,denied}:Pick<Way,'client'|'workspace'|'denied'>)=>{const a=useAction(denied);const send:Send=(fn,args,words)=>a.act(async()=>{await client.rpc(fn,{workspace,...args}).throwOnError()},words);return {...a,send}}
function AddUnits({client,workspace,denied,p,close,added}:Way & {p:Project,close:()=>void,added:(told:string,tower:string)=>void}){
 const {busy,problem,act}=useAction(denied),[plots,kind]=useState(false),[name,call]=useState(''),[first,from]=useState('1'),[last,to]=useState(''),[lines,put]=useState<Line[]>([{type:'',size:'',facing:'',price:''}]),[more,rise]=useState('')
 useUnsaved(!!(name||last||more||lines.length>1||Object.values(lines[0]).some(Boolean)));useBar({title:'Add flats or plots',back:close,backLabel:'Back to project',locked:busy})
 const floor=(t:string)=>/^\s*(g|ground)\s*$/i.test(t)?0:/^\s*-?\d{1,3}\s*$/.test(t)?Number(t):undefined
 const a=floor(first),b=floor(last),n=wholeOf(last,500),used=plots?lines.slice(0,1):lines,plan=used.map(read),extra=priceOf(more)
 const total=plots?n||0:a!==undefined&&b!==undefined&&b>=a&&a>=-5&&b<=150?(b-a+1)*used.length:0
 const ok=!!name.trim()&&total>0&&total<=500&&plan.every(Boolean)&&(plots||extra!==undefined&&(extra??0)<=1e9)
 const save=async()=>{
   let r={added:0,there:0}
   if(await act(async()=>{r=z.object({added:z.number(),there:z.number()}).parse((await client.rpc('add_units',{workspace,project:p.id,tower_name:name.trim(),first_floor:plots?null:a,last_floor:plots?n:b,plan,rise:plots?0:extra??0}).throwOnError()).data)},{lost:'No confirmation received. Try again safely. Nothing is added twice.'}))
     added(r.there?`${r.added} added. ${r.there} were already there and stay as they are.`:`${r.added} added.`,name.trim())
 }
 return <>{!!problem&&<Told>{problem}</Told>}
 <Card><Row><Tap label="Flats on floors" selected={!plots} disabled={busy} press={()=>kind(false)}/><Tap label="Plots or villas" selected={plots} disabled={busy} press={()=>kind(true)}/></Row>
 <Field label={plots?'Block or phase':'Tower or block'} placeholder={plots?'Phase 1':'A'} maxLength={40} editable={!busy} value={name} onChangeText={call}/>
 {plots?<Field label="How many" placeholder="40" keyboardType="numeric" maxLength={3} editable={!busy} value={last} onChangeText={to}/>:<><View style={{flexDirection:'row',gap:12}}><View style={{flex:1}}><Field label="First floor" maxLength={6} editable={!busy} value={first} onChangeText={from}/></View><View style={{flex:1}}><Field label="Last floor" placeholder="10" maxLength={6} editable={!busy} value={last} onChangeText={to}/></View></View><Muted>Write 0 for the ground floor.</Muted></>}</Card>
 {used.map((l,i)=><Card key={i}><Row between><Heading raw>{plots?say('Each plot or villa'):fill('Flat * on every floor',String(i+1))}</Heading>{!plots&&lines.length>1&&<Tap tone="quiet" label="Remove" hint={'Remove flat '+(i+1)} disabled={busy} press={()=>put(lines.filter((_,k)=>k!==i))}/>}</Row>
 <LineFields l={l} busy={busy} put={x=>put(lines.map((o,k)=>k===i?x:o))}/></Card>)}
 {!plots&&<><Row><Tap label="Add another flat on the floor" disabled={busy||lines.length>=20} press={()=>put([...lines,{...lines[lines.length-1]}])}/></Row>
 <Card><Field label="Each higher floor costs more by (optional)" placeholder="₹50,000" maxLength={20} editable={!busy} value={more} onChangeText={rise}/>{(extra===undefined||(extra??0)>1e9)&&<Muted>{cost}</Muted>}</Card></>}
 {total>500?<Notice tone="warn">Add up to 500 at a time.</Notice>:total>0&&<Muted>{plots?`This adds ${total}, numbered from 1.`:`This adds ${total}. Flats are numbered by floor, such as 302.`}</Muted>}
 <Row><Tap tone="primary" label={busy?'Adding…':'Add them'} disabled={busy||!ok} press={()=>void save()}/></Row></>
}
function EditUnit({u,close,saved,gone,...session}:Omit<Way,'role'> & {u:Unit,close:()=>void,saved:()=>void,gone:()=>void}){
 const {busy,problem,send}=useSend(session),[name,call]=useState(u.name),[l,put]=useState<Line>({type:u.type??'',size:u.size?.toString()??'',facing:u.facing??'',price:typed(u.price)}),[asking,ask]=useState(false)
 const now=JSON.stringify([name,l]),first=useRef(now).current,facts=read(l)
 useUnsaved(now!==first);useBar({title:'Edit property',back:close,backLabel:'Back to property',locked:busy})
 return <>{!!problem&&<Told>{problem}</Told>}<Card><Field label="Number" maxLength={20} editable={!busy} value={name} onChangeText={call}/><LineFields l={l} put={put} busy={busy}/>
 <Row><Tap tone="primary" label="Save" disabled={busy||!name.trim()||!facts} press={()=>void send('save_unit',{unit:u.id,expected:u.version,unit_name:name.trim(),facts},{same:'This tower already has this number. Use a different one.'}).then(ok=>{if(ok)saved()})}/></Row></Card>
 <Remove asking={asking} ask={ask} busy={busy} words="Remove this property?" name={u.name} go={()=>void send('remove_item',{item:u.id,expected:u.version}).then(ok=>{if(ok)gone()})}/></>
}
const Remove=({asking,ask,busy,words,name,go}:{asking:boolean,ask:(on:boolean)=>void,busy:boolean,words:string,name:string,go:()=>void})=>asking?<Card><Heading>{words}</Heading><Muted>This cannot be undone. What is on hold, booked or sold has to be made available first.</Muted><Row><Tap tone="danger" label="Remove" hint={'Confirm removing '+name} disabled={busy} press={go}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></Card>:
 <Row><Tap tone="danger" label="Remove" hint={'Remove '+name} disabled={busy} press={()=>ask(true)}/></Row>
function Facts({id,start,close,saved,gone,...session}:Way & {id:string,start?:Project,close:()=>void,saved:()=>void,gone?:()=>void}){
 const {busy,problem,send}=useSend(session),[v,set]=useState({project_name:start?.name??'',area:start?.area??'',address:start?.address??'',map:start?.map??'',brochure:start?.brochure??'',prices:start?.prices??''}),[asking,ask]=useState(''),first=useRef(JSON.stringify(v)).current
 useUnsaved(JSON.stringify(v)!==first);useBar({title:start?'Edit project':'New project',back:close,backLabel:start?'Back to project':'Back to Properties',locked:busy})
 const links=[['map','Map link (optional)'],['brochure','Brochure link (optional)'],['prices','Price list link (optional)']] as const,good=links.every(([k])=>goodSite(v[k].trim(),500))
 const save=()=>send('save_project',{project:id,expected:start?.version??null,...Object.fromEntries(Object.entries(v).map(([k,x])=>[k,x.trim()||null]))},{same:'Another project already has this name.'}).then(ok=>{if(ok)saved()})
 return <>{!!problem&&<Told>{problem}</Told>}<Card><Field label="Project name" placeholder="Green Park Phase 1" maxLength={80} editable={!busy} value={v.project_name} onChangeText={project_name=>set({...v,project_name})}/>
 <Field label="Area (optional)" placeholder="Baner, Pune" maxLength={60} editable={!busy} value={v.area} onChangeText={area=>set({...v,area})}/><Field label="Full address (optional)" multiline maxLength={300} editable={!busy} value={v.address} onChangeText={t=>set({...v,address:t.replace(/\s*\n\s*/g,', ')})}/></Card>
 <Card>{links.map(([k,label])=><Field key={k} label={label} placeholder="https://" autoCapitalize="none" keyboardType="url" maxLength={500} editable={!busy} value={v[k]} onChangeText={t=>set({...v,[k]:t})}/>)}
 <Muted>Put the file in Google Drive or on your website, and paste its link. Your team sends it from a chat.</Muted>{!good&&<Muted>The link must start with https://.</Muted>}</Card>
 <Row><Tap tone="primary" label={start?'Save':'Create project'} disabled={busy||!v.project_name.trim()||!good} press={()=>void save()}/></Row>
 {start&&<>{start.towers.map(t=><Card key={t.id}><Row between><Body strong raw>{t.name}</Body><Muted>{start.units.filter(u=>u.tower===t.id).length+' inside'}</Muted></Row><Remove asking={asking===t.id} ask={on=>ask(on?t.id:'')} busy={busy} words="Remove it with everything inside?" name={t.name} go={()=>void send('remove_item',{item:t.id,expected:t.version}).then(ok=>{if(ok)saved()})}/></Card>)}
 <Remove asking={asking===id} ask={on=>ask(on?id:'')} busy={busy} words="Remove this project with everything inside?" name={start.name} go={()=>void send('remove_item',{item:id,expected:start.version}).then(ok=>{if(ok)gone?.()})}/></>}</>
}
