import {watchAccess} from './signals'
import {dropDrafts} from './drafts'
import StepUp from './StepUp'
import {lost} from './data'
import {working} from './working'
import {Told} from './Shell'
import {RecoveryCodes,ResetPassword} from './Recovery'
import Access from './Access'
import React,{Activity,useState,useEffect,useRef} from 'react'
import {AppState,Linking,Platform,StatusBar,Text,View,ScrollView,useColorScheme} from 'react-native'
import Icon from './Icon'
import Logo from './Logo'
import {appName} from './brand'
import {Safe,useSafe} from './safe'
import {announce,recall,remember} from './prefs'
import {fill,say,speak,tongues} from './say'
import {starter} from './crm'
import {loadLayout,type Layout} from './layout'
import {packOf,packs,sections} from './packs'
import {Body,Card,Choice,Field,Heading,Muted,Notice,Pill,Row,Tap,Title,color,paint} from './ui'
import {createClient} from '@supabase/supabase-js'
import {z} from 'zod'
import App from './App'
import DeleteAccount from './DeleteAccount'
import Operator,{OperatorButton,Review,StatePill,states} from './Operator'

import {restoreSaved,type Vault} from './restore'
const local='http://127.0.0.1:54321'
type Props={publicKey?:string,vault?:Vault,server?:string,send?:typeof fetch /* asks something other than a server, as the test app does */,
 about?:{name:string,site:string} /* only in a build for a real server */}
const schema=z.array(z.object({id:z.uuid(),name:z.string(),activation:z.enum(states),memberships:z.array(z.object({role:z.enum(['owner','agent','manager','analyst']),sees_all:z.boolean().default(false),may_export:z.boolean().default(true),may_campaign:z.boolean().default(true)}))}))
const roster=z.array(z.object({member_id:z.uuid(),address:z.string(),pending:z.boolean()}))
// The server refused what was typed, not the person. Every other refusal still closes the workspace.
const mistakes=['22023','22P02','23505','23514','54000']
const noAnswer='No answer from the server. Check your connection and try again.'
export default function Root({publicKey,vault,server=local,send,about}:Props){
 const [demo,show]=useState(false),scheme=useColorScheme()
 const [language,choose]=useState(()=>recall()??'en')
 paint(scheme);speak(language)
 useEffect(()=>announce(language),[language])
 const talk=<Choice label="Language" value={language} options={tongues} pick={next=>{remember(next);choose(next)}}/>
 if(!publicKey)return <App/>
 if(demo)return <View style={{flex:1,paddingTop:40}}><Tap label="Back to sign in" press={()=>show(false)}/><App/></View>
 return <Safe><StatusBar barStyle={scheme==='dark'?'light-content':'dark-content'}/><Workspace publicKey={publicKey} vault={vault} server={server} send={send} about={about} demo={()=>show(true)} talk={talk}/></Safe>
}
// The time zone of this device, as far as it says. India otherwise.
const zoneHere=()=>{try{const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;return zone&&zone!=='UTC'?zone:'Asia/Kolkata'}catch{return 'Asia/Kolkata'}}
function Workspace({publicKey,vault,server,send,about,demo,talk}:Props & {publicKey:string,server:string,demo:()=>void,talk:React.ReactNode}){
 const edge=useSafe()
 const [client]=useState(()=>createClient(server,publicKey,{
   auth:{persistSession:false,detectSessionInUrl:false,autoRefreshToken:true},...send?{global:{fetch:send}}:{}
 }))
 const [trade,deal]=useState(''),[variant,narrow]=useState(''),[layout,relayout]=useState<Layout|null>(null)
 const [email,setEmail]=useState(''),[password,setPassword]=useState('')
 const restoring=useRef(false)
 const [retryRestore,retry]=useState(false)
 const [stepUp,requireStep]=useState(false)
 const [forgot,recover]=useState(false),[codes,offerCodes]=useState(false),[unsaved,keep]=useState<string[]>([])
 const [foreground,setForeground]=useState(()=>Platform.OS==='web'?!document.hidden:AppState.currentState!=='background')
 const [offline,setOffline]=useState(()=>Platform.OS==='web'&&!navigator.onLine)
 const [idle,setIdle]=useState(false),[operating,operate]=useState(false)
 const lastActivity=useRef(Date.now())
 // Set while access is confirmed again after coming back. The workspace stays covered until then.
 const [checking,check]=useState(false),visit=useRef(0)
 const [identity,setIdentity]=useState('')
 const [user,setUser]=useState(''),[name,setName]=useState('')
 const [rows,setRows]=useState<z.infer<typeof schema>>([])
 const [members,setMembers]=useState<z.infer<typeof roster>>([])
 const [selected,select]=useState(''),[recipient,address]=useState(''),[invite,display]=useState(''),[code,enter]=useState('')
 const [page,go]=useState('')
 const [busy,setBusy]=useState(true),[message,setMessage]=useState(''),[spot,at]=useState('')
 const generation=useRef(0), locked=useRef(false), writes=useRef(Promise.resolve())
 const current=rows.find(r=>r.id===selected)
 function clearTeam(){
   generation.current++
   setMembers([]);address('');display('');enter('');setName('')
 }
 function reset(){
   visit.current++;check(false);dropDrafts();go('');operate(false);setIdle(false);setIdentity('');requireStep(false);offerCodes(false);keep([]);clearTeam();select('');setRows([]);setUser('');setEmail('');setPassword('')
 }
 // keep: the open workspace stays in memory, so unfinished work survives, until the server's answer says otherwise.
 async function refresh(id=selected,keep=false){
   clearTeam()
   const ticket=generation.current
   if(!keep){setRows([]);select('')}
   const gate=await client.rpc('owner_step_up').throwOnError()
   if(ticket!==generation.current)return
   requireStep(z.boolean().parse(gate.data))
   if(gate.data){setRows([]);select('');return}
   const {data,error}=await client.from('tenants').select('id,name,activation,memberships(role,sees_all,may_export,may_campaign)').order('name')
   if(error)throw error
   const list=schema.parse(data)
   dropDrafts(list.map(r=>r.id))
   const active=list.find(r=>r.id===id)
   let team:z.infer<typeof roster>=[]
   if(active?.memberships[0]?.role==='owner'){
     const response=await client.rpc('team_roster',{workspace:id}).throwOnError()
     team=roster.parse(response.data)
   }
   const setup=active?await loadLayout(client,active.id):null
   if(ticket!==generation.current)return
   relayout(setup);setRows(list);select(active?.id??'');setMembers(team.filter(m=>m.pending))
 }
 // place: where in the workspace the message belongs. True when no answer came back.
 async function run(task:()=>Promise<void>,place=''){
   if(locked.current)return false
   locked.current=true;setBusy(true);working(1);setMessage('');at(place)
   try{await task()}catch(error){
     const code=error instanceof Object&&'code' in error?String(error.code):'',often=error instanceof Error&&error.message.includes('invite_rate_limited')
     if(lost(error)){setMessage(noAnswer);return true}
     // Behind the cover nothing was typed, so there every refusal closes it.
     const typed=place!=='cover'&&mistakes.includes(code)
     if(!often&&!typed){clearTeam();select('');setRows([])}
     setMessage(often?'Invitation limit reached. Try again in 10 minutes.':typed?place==='team'?'This invitation could not be made. Check the email address. The person may already be in your team.':'Some details are not valid. Check them and try again.':'Action failed. Check your session, permissions or invitation and refresh before retrying.')
   }finally{locked.current=false;setBusy(false);working(-1)}
   return false
 }
 async function restore(){
   if(!vault)return
   restoring.current=true
   try{
     await writes.current
     const state=await restoreSaved(vault,token=>client.auth.refreshSession({refresh_token:token}))
     retry(state==='retry')
     if(state==='retry')setMessage('Unlock your device and check connectivity, then retry or sign in.')
     if(state==='expired')setMessage('Please sign in again.')
     if(state==='ready')await verified()
   }finally{restoring.current=false}
 }
 async function verified(){
   const result=await client.auth.getUser()
   if(result.error&&vault&&restoring.current){retry(true);setMessage('Unable to verify your saved session. Retry when connected.');return}
   const account=result.data.user
   if(!account?.email_confirmed_at||!account.email){
     await client.auth.signOut({scope:'local'})
     throw Error('Unverified')
   }
   retry(false);lastActivity.current=Date.now();setIdentity(account.id);setUser(account.email);await refresh('')
 }
 useEffect(()=>{

   const {data}=client.auth.onAuthStateChange((event,session)=>{
     if(restoring.current)return
     if(event==='SIGNED_OUT')reset()
     if(!vault||event==='INITIAL_SESSION')return
     writes.current=writes.current.then(()=>session?vault.save(session.refresh_token):vault.clear())
       .catch(()=>setMessage('Secure storage failed. Check device access before leaving.'))
   })
   void run(restore)
   return ()=>{data.subscription.unsubscribe();void client.auth.stopAutoRefresh()}
 },[client,vault])
 useEffect(()=>{
   if(!user)return
   const ttl=15*60*1000
   const touch=()=>{lastActivity.current=Date.now()}
   // Offline, access cannot be confirmed at all, so the data goes completely. Otherwise it stays behind the cover.
   function hide(gone=false){
     if(gone)setRows([])
     visit.current++;setForeground(false);clearTeam();setPassword('')
   }
   function expired(){
     if(Date.now()-lastActivity.current<ttl)return false
     visit.current++;check(false);setIdle(true);dropDrafts();clearTeam();setRows([]);select('');setMessage('')
     return true
   }
   function resume(){
     setForeground(true)
     if(idle||expired())return
     const mine=++visit.current
     check(true)
     void (async()=>{
       const pause=(ms:number)=>new Promise(done=>setTimeout(done,ms))
       for(;;){
         // Another request may still be finishing. The cover never lifts without a fresh check.
         while(locked.current)await pause(50)
         if(mine!==visit.current)return
         if(!await run(()=>refresh(selected,true),'cover'))break
         await pause(3000)
       }
       if(mine===visit.current)check(false)
     })()
   }
   const timer=idle?undefined:setInterval(expired,15000)
   if(Platform.OS==='web'){
     function visibility(){
       setOffline(!navigator.onLine)
       if(document.hidden||!navigator.onLine)hide(!navigator.onLine)
       else resume()
     }
     document.addEventListener('visibilitychange',visibility)
     window.addEventListener('offline',visibility)
     window.addEventListener('online',visibility)
     window.addEventListener('keydown',touch)
     window.addEventListener('pointerdown',touch)
     window.addEventListener('wheel',touch)
     return ()=>{
       clearInterval(timer)
       document.removeEventListener('visibilitychange',visibility)
       window.removeEventListener('offline',visibility)
       window.removeEventListener('online',visibility)
       window.removeEventListener('keydown',touch)
       window.removeEventListener('pointerdown',touch)
       window.removeEventListener('wheel',touch)
     }
   }
   const sub=AppState.addEventListener('change',state=>{
     if(state==='active'){void client.auth.startAutoRefresh();resume()}
     else{hide();void client.auth.stopAutoRefresh()}
   })
   return ()=>{clearInterval(timer);sub.remove()}
 },[user,selected,idle])
 useEffect(()=>{
   if(!identity||stepUp||!foreground||offline||idle)return
   return watchAccess(client,identity,()=>{
     clearTeam();setRows([]);select('')
     setMessage('Access changed or could not be verified. Refresh to reload your workspaces.')
   })
 },[client,identity,stepUp,foreground,offline,idle])
 async function login(register:boolean){
   const credentials={email:email.trim(),password}
   setPassword('')
   const {data,error}=register?await client.auth.signUp(credentials):await client.auth.signInWithPassword(credentials)
   if(error)throw error
   if(!data.session){setMessage(about?'Open the link in the email we sent you, then sign in here.':'Open the confirmation link in local Mailpit at 127.0.0.1:54324, then sign in.');return}
   await verified()
 }
 function action(title:string,task:()=>Promise<void>,disabled=false,tone:'primary'|'soft'|'danger'='soft',place=''){
   return <Tap label={title} tone={tone} disabled={busy||disabled} press={()=>void run(task,place)}/>
 }
 const hidden=offline||!foreground||idle
 const signOut=action('Sign out',async()=>{
   reset()
   const {error}=await client.auth.signOut({scope:'local'})
   await writes.current
   await vault?.clear()
   if(error)throw error
 })
 const touched=()=>{lastActivity.current=Date.now()}
 const covered=hidden||checking
 if(user&&current&&layout&&!stepUp&&!idle&&!offline){
   const role=current.memberships[0]?.role??'analyst',rights=current.memberships[0]
   const without=[...rights?.may_export===false?['Import and export']:[],...rights?.may_campaign===false?['Campaigns','Templates','Automations','AI assistant']:[]]
   const invites=<>
   <Card><Heading>Invite an agent</Heading><Muted>Up to 20 invitations per 10 minutes. No email is sent. Share the code yourself.</Muted>
   <Field label="Agent email" editable={!busy} autoCapitalize="none" keyboardType="email-address" value={recipient} onChangeText={address}/>
   {action('Create agent invitation',async()=>{
     display('')
     const ticket=generation.current
     const result=await client.rpc('invite_agent',{workspace:selected,recipient:recipient.trim()}).throwOnError()
     // The invitation is made, so its code is shown even when the list does not load again.
     try{await refresh(selected,true)}finally{if(generation.current===ticket+1)display(z.uuid().parse(result.data))}
   },!recipient.trim(),'primary','team')}{!!message&&spot==='team'&&<Told tone="warn">{message}</Told>}
   {!!invite&&<Notice tone="warn">Copy this code before leaving. Only the invited account can use it, within 24 hours.</Notice>}
   {!!invite&&<Text selectable style={{fontWeight:'600',color:color.ink}}>{invite}</Text>}
   </Card>
   {members.map(m=><Card key={m.member_id}><Body strong raw>{m.address}</Body><Pill tone="warn" label="Invitation pending"/>
   {action('Cancel invitation',async()=>{
     await client.rpc('remove_agent',{workspace:selected,target:m.member_id,pending:true}).throwOnError()
     await refresh(selected,true)
   },false,'danger','team')}</Card>)}
   </>
   const account=<><Card style={{backgroundColor:color.page}}><Heading>Account</Heading><Body raw>{user}</Body><Row><Pill label={role}/><StatePill state={current.activation}/></Row>{talk}
   {role==='owner'&&<Review client={client} workspace={selected} state={current.activation}/>}
   {role==='owner'&&(current.activation==='demo'||current.activation==='declined')&&action('Request activation',async()=>{
     await client.rpc('request_activation',{workspace:selected}).throwOnError()
     await refresh(selected,true)
   },false,'soft','account')}{!!message&&spot==='account'&&<Told tone="warn">{message}</Told>}
   {action('Switch workspace',()=>{dropDrafts();go('');return refresh('')})}{action('Refresh',()=>refresh(selected,true),false,'soft','account')}{signOut}</Card>{role==='owner'&&<View style={{marginTop:14}}><RecoveryCodes client={client} codes={unsaved} show={keep}/></View>}</>
   // Hidden work stays in memory but is not drawn, and its timers stop.
   return <View style={{flex:1,width:'100%'}} onTouchStart={touched}>
   {covered&&<View style={{flex:1,alignItems:'center',justifyContent:'center',padding:24,backgroundColor:color.page}}><Muted>{checking&&foreground?message===noAnswer?'No connection. Trying again…':'Checking your access…':'Workspace hidden.'}</Muted></View>}
   <Activity mode={covered?'hidden':'visible'}><Access key={[selected,role,rights?.sees_all,...without].join('-')} without={without} layout={layout} relayout={relayout} client={client} workspace={selected} role={role} name={current.name} paused={current.activation==='restricted'} page={page} go={go} busy={busy} refresh={()=>void run(()=>refresh())} invites={invites} account={account}/></Activity>
   </View>
 }
 const pack=packOf(trade)
 const leave=()=>{operate(false);void run(()=>refresh(''))}
 if(user&&operating&&!stepUp&&!hidden)return <View style={{flex:1,width:'100%'}} onTouchStart={touched}><Operator client={client} back={leave} denied={leave}/></View>
 return <ScrollView onTouchStart={touched} keyboardShouldPersistTaps="handled" style={{flex:1,backgroundColor:color.page}} contentContainerStyle={{padding:20,paddingTop:edge.top+40,paddingBottom:edge.bottom+24,width:'100%',maxWidth:480,alignSelf:'center',gap:14}}>
 <View style={{alignItems:'center',gap:12,paddingBottom:8}}>{user?<View style={{width:88,height:88,borderRadius:44,alignItems:'center',justifyContent:'center',backgroundColor:color.on}}><Icon name="shop" size={42} tint={color.onInk}/></View>:<Logo size={88}/>}
 {!user&&<Heading raw>{about?.name??appName}</Heading>}<Title>{user?'Your workspaces':'Sign in'}</Title><View><Pill tone="warn" label={about?'Practice mode':'Practice mode · test accounts only'}/></View></View>
 {!!message&&<Notice tone="warn">{message}</Notice>}
 {!user&&forgot?<ResetPassword server={server} carry={send} publicKey={publicKey} start={email} back={()=>recover(false)} done={address=>{recover(false);setEmail(address);setPassword('');setMessage('Password changed. You are signed out everywhere. Sign in with your new password.')}}/>:!user?<Card>{retryRestore&&action('Retry saved session',restore)}
 <Field label="Email" editable={!busy} autoCapitalize="none" autoComplete="email" keyboardType="email-address" value={email} onChangeText={setEmail}/>
 <Field label="Password" editable={!busy} secureTextEntry value={password} onChangeText={setPassword}/>
 {action('Sign in',()=>login(false),!email.trim()||!password,'primary')}
 {action(about?'Create account':'Create test account',()=>login(true),!email.trim()||!password)}
 <Tap tone="quiet" disabled={busy} label="Can’t sign in?" press={()=>{setMessage('');recover(true)}}/>
 {server===local&&<Tap tone="quiet" disabled={busy} label="Explore separate synthetic inbox" press={demo}/>}{talk}
 {!!about&&<><Muted>By creating an account you accept the terms.</Muted><Row>{([['Privacy','privacy'],['Terms','terms'],['About','about']] as const).map(([label,page])=><Tap key={page} tone="quiet" label={label} press={()=>void Linking.openURL(about.site+'/'+page)}/>)}</Row></>}</Card>:<>
 {stepUp&&<StepUp hidden={hidden} client={client} enrolled={()=>offerCodes(true)} done={async()=>{await run(()=>refresh(''))}}/>}
 {codes&&!stepUp&&<RecoveryCodes client={client} codes={unsaved} show={keep} hidden={hidden} done={()=>offerCodes(false)}/>}
 {hidden?<Card>
 <Body>{offline?'Offline. Workspace data is hidden until you reconnect.':idle?'Workspace hidden after 15 minutes of inactivity.':'Workspace hidden.'}</Body>
 {idle&&foreground&&!offline&&action('Reload workspace list',async()=>{
   touched();setIdle(false);await refresh('')
 },false,'primary')}
 </Card>:!stepUp&&!(busy&&!rows.length)&&<>
 {!rows.length&&!message&&<Body>No active workspaces.</Body>}
 {rows.map(row=><Card key={row.id}><Row between><Heading raw>{row.name}</Heading><Pill label={row.memberships[0]?.role??'member'}/></Row>
 {action('Open workspace',()=>refresh(row.id),false,'primary')}</Card>)}
 <OperatorButton client={client} open={()=>operate(true)}/>
 <Card><Heading>Create a demo workspace</Heading>
 <Field label="Workspace name" editable={!busy} maxLength={80} value={name} onChangeText={setName}/>
 <Choice label="Type of business" value={trade} options={[['',say('Choose one')],...packs.map(p=>[p.id,say(p.name)] as [string,string])]} disabled={busy} pick={id=>{deal(id);narrow('')}}/>
 {!!pack?.types.length&&<Choice label="Which kind?" value={variant} options={[['',say('Choose later')],...pack.types.map(t=>[t,say(t)] as [string,string])]} disabled={busy} pick={narrow}/>}
 {!!pack&&<><Muted raw>{pack.stages.map(s=>s[0]).join(' → ')}</Muted>
 {!!pack.starts.length&&<Muted raw>{fill('Starts with: *',pack.starts.map(k=>say(sections[k].page)).join(', '))}</Muted>}
 {!!pack.coming.length&&<Muted raw>{fill('Still being built: *',pack.coming.map(c=>say(c)).join(', '))}</Muted>}
 <Muted>You can change everything later.</Muted></>}
 {action('Create demo workspace',async()=>{
   if(!pack)return
   const result=await client.rpc('start_business',{workspace_name:name.trim(),business:pack.id,variant:variant||null,stages:starter(pack.name),fields:pack.fields,chosen:pack.starts,zone:zoneHere()}).throwOnError()
   await refresh(z.uuid().parse(result.data))
 },!name.trim()||!pack)}</Card>
 <Card><Heading>Join a team</Heading>
 <Field label="Invitation code" editable={!busy} autoCapitalize="none" value={code} onChangeText={enter}/>
 {action('Join as agent',async()=>{
   const result=await client.rpc('join_workspace',{code:z.uuid().parse(code.trim())}).throwOnError()
   await refresh(z.uuid().parse(result.data))
 },!code.trim())}</Card>
 </>}
 <Card><Muted raw>{user}</Muted>{!hidden&&action('Refresh',()=>refresh())}{signOut}</Card>
 {!hidden&&!stepUp&&<DeleteAccount client={client} email={user} done={()=>{reset();setMessage('Your account is deleted.');void vault?.clear();void client.auth.signOut({scope:'local'})}}/>}
 </>}
 {busy&&<Muted>Working…</Muted>}
 </ScrollView>
}
