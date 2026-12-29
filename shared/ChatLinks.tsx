import React,{useState} from 'react'
import {Image,Platform,Share,Text,View} from 'react-native'
import {z} from 'zod'
import type {Scope} from './Leads'
import {chatLink,cleanNumber,fitsCode} from './chat-link'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {saveFile} from './files'
import {useUnsaved} from './leave'
import {qrPicture} from './qr'
import {fill} from './say'
import {Told} from './Shell'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Row,Tap,color} from './ui'

const page=z.object({number:z.string().nullable(),version:z.number(),links:z.array(z.object({id:z.uuid(),name:z.string(),words:z.string(),people:z.number()}))})
type Link=z.infer<typeof page>['links'][number]
const bytes=(base:string)=>Uint8Array.from(atob(base),c=>c.charCodeAt(0))
export default function ChatLinks({client,workspace,role,denied}:Scope){
 const {busy,problem,act}=useAction(denied),[adding,add]=useState(false),[changing,change]=useState(false),[open,show]=useState(''),[removing,ask]=useState('')
 const list=useLoad(async()=>page.parse((await client.rpc('chat_links',{workspace}).throwOnError()).data),workspace),d=list.data
 const send=async(fn:string,args:Record<string,unknown>)=>{const done=await act(async()=>{await client.rpc(fn,{workspace,...args}).throwOnError()},{same:'Another link has the same first message. Change a word, so you can tell them apart.'});list.reload();return done}
 return <><Muted>Put a link or QR code on your shop, poster or Instagram. It opens WhatsApp with the first message already written.</Muted>
 <Notice tone="warn">Practice only: WhatsApp is not connected yet, so messages from these links do not arrive in this app.</Notice>
 {!!problem&&<Told>{problem}</Told>}
 {list.failed?<Notice>Could not load chat links. Refresh to check your access.</Notice>:!d?<Muted>Loading…</Muted>:<>
 {!d.number||changing?role==='owner'?<Number start={d.number} busy={busy} close={d.number?()=>change(false):undefined} save={async n=>{if(await send('save_chat_number',{expected:d.version,chat_number:n}))change(false)}}/>:<Notice>The owner adds your WhatsApp number first.</Notice>:
 <Card><Row between><View><Muted>Your WhatsApp number</Muted><Body strong raw>{'+'+d.number}</Body></View>{role==='owner'&&<Tap tone="quiet" label="Change" hint="Change your WhatsApp number" disabled={busy} press={()=>change(true)}/>}</Row></Card>}
 {!!d.number&&!changing&&<>{adding?<New number={d.number} busy={busy} close={()=>add(false)} save={async l=>{if(await send('add_chat_link',{chat_link:l.id,link_name:l.name,link_words:l.words})){add(false);show(l.id)}}}/>:<Row><Tap tone="primary" label="New chat link" disabled={busy||d.links.length>=30} press={()=>add(true)}/></Row>}
 {!d.links.length&&!adding&&<Empty title="No chat links yet" help="Make one for each place, such as your shop counter or Instagram. You then see which one brings customers."/>}
 {d.links.map(l=><Card key={l.id}><Row between><View style={{flex:1,minWidth:0}}><Heading raw>{l.name}</Heading></View><Muted>{fill('Customers who wrote this: *',String(l.people))}</Muted></Row><Body raw>{l.words}</Body>
 {open===l.id&&<Code link={l} number={d.number!}/>}
 {removing===l.id?<><Muted>A printed QR code keeps opening WhatsApp, but it is no longer counted here.</Muted><Row><Tap tone="danger" label="Remove link" disabled={busy} press={()=>void send('remove_chat_link',{chat_link:l.id}).then(()=>ask(''))}/><Tap label="Keep it" disabled={busy} press={()=>ask('')}/></Row></>:
 <Row><Tap label={open===l.id?'Hide QR code':'Show QR code'} hint={fill(open===l.id?'Hide the QR code of *':'Show the QR code of *',l.name)} press={()=>show(open===l.id?'':l.id)}/><Tap tone="quiet" label="Remove" hint={fill('Remove the link *',l.name)} disabled={busy} press={()=>ask(l.id)}/></Row>}</Card>)}</>}</>}</>
}
function Code({link,number}:{link:Link,number:string}){
 const url=chatLink(number,link.words),[note,tell]=useState(''),picture=fitsCode(url)?qrPicture(url,''):''
 return <View style={{gap:10,alignItems:'center'}}>{picture?<Image source={{uri:'data:image/png;base64,'+picture}} accessible accessibilityLabel={fill('QR code of *',link.name)} resizeMode="contain" style={{width:240,height:240,backgroundColor:'#ffffff',borderRadius:12}}/>:<Notice>This message is too long for a QR code. The link still works.</Notice>}
 <Text selectable style={{fontSize:14,lineHeight:20,color:color.green,textAlign:'center'}}>{url}</Text>{!!note&&<Muted>{note}</Muted>}
 <Row>{Platform.OS==='web'?<Tap label="Copy link" press={()=>{navigator.clipboard.writeText(url).then(()=>tell('Copied.'),()=>tell('Could not copy. Select the link and copy it.'))}}/>:<Tap label="Share link" press={()=>void Share.share({message:url}).catch(()=>tell('Could not open sharing. Select the link and copy it.'))}/>}
 {!!picture&&<Tap label="Save QR code" press={()=>void saveFile('chat-link.png','image/png',bytes(picture)).catch(()=>tell('Could not save the picture.'))}/>}</Row></View>
}
function Number({start,busy,close,save}:{start:string|null,busy:boolean,close?:()=>void,save:(number:string)=>Promise<void>}){
 const [typed,type]=useState(start?'+'+start:''),number=cleanNumber(typed)
 useUnsaved(!!typed&&number!==start)
 return <Card><Heading>Your WhatsApp number</Heading><Field label="WhatsApp number of your business" placeholder="98765 43210" keyboardType="phone-pad" maxLength={24} editable={!busy} value={typed} onChangeText={type}/>
 {number?<Muted raw>{'+'+number}</Muted>:!!typed&&<Notice>Write the number with its country code, such as +91.</Notice>}
 {!!start&&number!==start&&<Notice tone="warn">QR codes you printed before keep opening the old number.</Notice>}
 <Row><Tap tone="primary" label="Save number" disabled={busy||!number||number===start} press={()=>void save(number!)}/>{!!close&&<Tap label="Cancel" disabled={busy} press={close}/>}</Row></Card>
}
function New({number,busy,close,save}:{number:string,busy:boolean,close:()=>void,save:(link:{id:string,name:string,words:string})=>Promise<void>}){
 const [id]=useState(requestId),[name,call]=useState(''),[words,write]=useState(''),clean=words.replace(/\s+/g,' ').trim(),long=!!clean&&!fitsCode(chatLink(number,clean))
 useUnsaved(!!name||!!words)
 return <Card><Heading>New chat link</Heading><Field label="Where you will use it" placeholder="Shop counter" maxLength={40} editable={!busy} value={name} onChangeText={call}/>
 <Field label="First message of the customer" placeholder="Hello, I saw your shop" maxLength={100} editable={!busy} value={words} onChangeText={write}/>
 <Muted>Use different words for each place. That is how the app counts who came from where.</Muted>{long&&<Notice tone="warn">This message is too long for a QR code. The link still works.</Notice>}
 <Row><Tap tone="primary" label="Save link" disabled={busy||!name.trim()||!clean} press={()=>void save({id,name:name.trim(),words:clean})}/><Tap label="Cancel" disabled={busy} press={close}/></Row></Card>
}
