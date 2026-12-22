import {watchAccess} from './signals'
import StepUp from './StepUp'
import Access from './Access'
import React,{useState,useEffect,useRef} from 'react'
import {AppState,Platform,Text,TextInput,View,Button,ScrollView} from 'react-native'
import {createClient} from '@supabase/supabase-js'
import {z} from 'zod'
import App from './App'

import {restoreSaved,type Vault} from './restore'
type Props={publicKey?:string,vault?:Vault}
const schema=z.array(z.object({id:z.uuid(),name:z.string(),activation:z.enum(['demo','requested']),memberships:z.array(z.object({role:z.enum(['owner','agent','manager','analyst'])}))}))
const roster=z.array(z.object({member_id:z.uuid(),address:z.string(),pending:z.boolean()}))
const field={borderWidth:1,borderColor:'#abc5c0',padding:14,borderRadius:10,color:'#153631',backgroundColor:'white'}
export default function Root({publicKey,vault}:Props){
 const [demo,show]=useState(false)
 if(!publicKey)return <App/>
 if(demo)return <View style={{flex:1,paddingTop:40}}><Button title="Back to sign in" onPress={()=>show(false)}/><App/></View>
 return <Workspace publicKey={publicKey} vault={vault} demo={()=>show(true)}/>
}
function Workspace({publicKey,vault,demo}:Props & {publicKey:string,demo:()=>void}){
 const [client]=useState(()=>createClient('http://127.0.0.1:54321',publicKey,{
   auth:{persistSession:false,detectSessionInUrl:false,autoRefreshToken:true}
 }))
 const [email,setEmail]=useState(''),[password,setPassword]=useState('')
 const restoring=useRef(false)
 const [retryRestore,retry]=useState(false)
 const [stepUp,requireStep]=useState(false)
 const [foreground,setForeground]=useState(()=>Platform.OS==='web'?!document.hidden:AppState.currentState!=='background')
 const [offline,setOffline]=useState(()=>Platform.OS==='web'&&!navigator.onLine)
 const [idle,setIdle]=useState(false)
 const lastActivity=useRef(Date.now())
 const [identity,setIdentity]=useState('')
 const [user,setUser]=useState(''),[name,setName]=useState('')
 const [rows,setRows]=useState<z.infer<typeof schema>>([])
 const [members,setMembers]=useState<z.infer<typeof roster>>([])
 const [selected,select]=useState(''),[recipient,address]=useState(''),[invite,display]=useState(''),[code,enter]=useState('')
 const [busy,setBusy]=useState(true),[message,setMessage]=useState('')
 const generation=useRef(0), locked=useRef(false), writes=useRef(Promise.resolve())
 const current=rows.find(r=>r.id===selected)
 const owner=current?.memberships[0]?.role==='owner'
 function clearTeam(){
   generation.current++
   setMembers([]);address('');display('');enter('');setName('')
 }
 function reset(){
   setIdle(false);setIdentity('');requireStep(false);clearTeam();select('');setRows([]);setUser('');setEmail('');setPassword('')
 }
 async function refresh(id=selected){
   clearTeam()
   const ticket=generation.current
   setRows([]);select('')
   const gate=await client.rpc('owner_step_up').throwOnError()
   if(ticket!==generation.current)return
   requireStep(z.boolean().parse(gate.data))
   if(gate.data)return
   const {data,error}=await client.from('tenants').select('id,name,activation,memberships(role)').order('name')
   if(error)throw error
   const list=schema.parse(data)
   const active=list.find(r=>r.id===id)
   let team:z.infer<typeof roster>=[]
   if(active?.memberships[0]?.role==='owner'){
     const response=await client.rpc('team_roster',{workspace:id}).throwOnError()
     team=roster.parse(response.data)
   }
   if(ticket!==generation.current)return
   setRows(list);select(active?.id??'');setMembers(team.filter(m=>m.pending))
 }
 async function run(task:()=>Promise<void>){
   if(locked.current)return
   locked.current=true;setBusy(true);setMessage('')
   try{await task()}catch(error){
     clearTeam();select('');setRows([])
     setMessage(error instanceof Error && error.message.includes('invite_rate_limited')?'Invitation limit reached. Try again in 10 minutes.':'Action failed. Check your session, permissions or invitation and refresh before retrying.')
   }finally{locked.current=false;setBusy(false)}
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
   function hide(){
     setForeground(false);clearTeam();setRows([]);setPassword('')
   }
   function expired(){
     if(Date.now()-lastActivity.current<ttl)return false
     setIdle(true);clearTeam();setRows([]);select('');setMessage('')
     return true
   }
   function resume(){
     setForeground(true)
     if(!idle&&!expired())void run(()=>refresh(selected))
   }
   const timer=idle?undefined:setInterval(expired,15000)
   if(Platform.OS==='web'){
     function visibility(){
       setOffline(!navigator.onLine)
       if(document.hidden||!navigator.onLine)hide()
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
   if(!data.session){setMessage('Open the confirmation link in local Mailpit at 127.0.0.1:54324, then sign in.');return}
   await verified()
 }
 function action(title:string,task:()=>Promise<void>,disabled=false){
   return <Button title={title} disabled={busy||disabled} onPress={()=>run(task)}/>
 }
 return <ScrollView onTouchStart={()=>{lastActivity.current=Date.now()}} keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:24,paddingTop:70,width:'100%',maxWidth:540,alignSelf:'center',gap:16}}>
 <Text style={{fontWeight:'700',color:'#086653'}}>LOCAL SUPABASE · TEST ACCOUNTS ONLY</Text>
 <Text style={{fontSize:28,fontWeight:'700',color:'#153631'}}>{current?.name??(user?'Your workspaces':'Sign in')}</Text>
 {!!message&&<Text accessibilityRole="alert">{message}</Text>}
 {!user?<>{retryRestore&&action('Retry saved session',restore)}<TextInput editable={!busy} accessibilityLabel="Email" autoCapitalize="none" keyboardType="email-address" style={field} placeholder="Test email" value={email} onChangeText={setEmail}/>
 <TextInput editable={!busy} accessibilityLabel="Password" secureTextEntry style={field} placeholder="Password" value={password} onChangeText={setPassword}/>
 {action('Sign in',()=>login(false),!email.trim()||!password)}
 {action('Create test account',()=>login(true),!email.trim()||!password)}
 <Button disabled={busy} title="Explore separate synthetic inbox" onPress={demo}/></>:<>
 {stepUp&&<StepUp hidden={offline||!foreground||idle} client={client} done={()=>run(()=>refresh(''))}/>}
 {offline||!foreground||idle?<View style={field}>
 <Text>{offline?'Offline. Workspace data is hidden until you reconnect.':idle?'Workspace hidden after 15 minutes of inactivity.':'Workspace hidden.'}</Text>
 {idle&&foreground&&!offline&&action('Reload workspace list',async()=>{
   lastActivity.current=Date.now();setIdle(false);await refresh('')
 })}
 </View>:<>
 <Text>{user}</Text>
 {stepUp?null:current?<><Text>{current.memberships[0]?.role} · {current.activation==='demo'?'Demo':'Review requested'} · Live messaging disabled</Text>
 {action('Switch workspace',()=>refresh(''))}
 <Access key={selected+'-'+current.memberships[0]?.role} client={client} workspace={selected} role={current.memberships[0]?.role} busy={busy} run={run} refresh={refresh}/>
 {owner&&<>
 {current.activation==='demo'&&action('Request activation',async()=>{
   await client.rpc('request_activation',{workspace:selected}).throwOnError()
   await refresh()
 })}
 <Text style={{fontSize:20,fontWeight:'600'}}>Agent invitations</Text>
 {!members.length&&<Text>No pending invitations.</Text>}
 {members.map(m=><View key={m.member_id} style={field}><Text>{m.address} · {m.pending?'Pending':'Agent'}</Text>
 {action(m.pending?'Cancel invitation':'Revoke agent access',async()=>{
   await client.rpc('remove_agent',{workspace:selected,target:m.member_id,pending:m.pending}).throwOnError()
   await refresh()
 })}</View>)}
 <Text>Up to 20 invitations per 10 minutes across your workspaces.</Text>
 <TextInput editable={!busy} accessibilityLabel="Agent email" autoCapitalize="none" keyboardType="email-address" style={field} placeholder="Agent email" value={recipient} onChangeText={address}/>
 {action('Create agent invitation',async()=>{
   display('')
   const ticket=generation.current
   const result=await client.rpc('invite_agent',{workspace:selected,recipient:recipient.trim()}).throwOnError()
   await refresh()
   if(generation.current===ticket+1)display(z.uuid().parse(result.data))
 },!recipient.trim())}
 {!!invite&&<View style={field}><Text>Copy before leaving. Only the invited account can use this code within 24 hours. No email was sent.</Text>
 <Text selectable style={{fontWeight:'600'}}>{invite}</Text></View>}
 </>}</>:<>
 {!busy&&!rows.length&&!message&&<Text>No active workspaces.</Text>}
 {rows.map(row=><View key={row.id} style={field}><Text>{row.name} · {row.memberships[0]?.role}</Text>
 {action('Open workspace',()=>refresh(row.id))}</View>)}
 <TextInput editable={!busy} accessibilityLabel="Workspace name" maxLength={80} style={field} placeholder="Workspace name" value={name} onChangeText={setName}/>
 {action('Create demo workspace',async()=>{
   const result=await client.rpc('create_workspace',{workspace_name:name.trim()}).throwOnError()
   await refresh(z.uuid().parse(result.data))
 },!name.trim())}
 <TextInput editable={!busy} autoCapitalize="none" accessibilityLabel="Invitation code" style={field} placeholder="Invitation code" value={code} onChangeText={enter}/>
 {action('Join as agent',async()=>{
   const result=await client.rpc('join_workspace',{code:z.uuid().parse(code.trim())}).throwOnError()
   await refresh(z.uuid().parse(result.data))
 },!code.trim())}
 </>}
 {action('Refresh',()=>refresh())}
 </>}
 {action('Sign out',async()=>{
   reset()
   const {error}=await client.auth.signOut({scope:'local'})
   await writes.current
   await vault?.clear()
   if(error)throw error
 })}
 </>}
 {busy&&<Text>Working…</Text>}
 </ScrollView>
}
