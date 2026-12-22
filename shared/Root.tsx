import React,{useState} from 'react'
import {View,Text,TextInput,Button,ScrollView} from 'react-native'
import {createClient} from '@supabase/supabase-js'
import {z} from 'zod'
import App from './App'

const schema=z.array(z.object({id:z.uuid(),name:z.string(),activation:z.enum(['demo','requested']),memberships:z.array(z.object({role:z.enum(['owner','agent'])}))}))
export default function Root({publicKey}:{publicKey?:string}){
 const [demo,show]=useState(false)
 if(!publicKey)return <App/>
 if(demo)return <View style={{flex:1,paddingTop:40}}><Button title="Back to sign in" onPress={()=>show(false)}/><App/></View>
 return <Workspace publicKey={publicKey} demo={()=>show(true)}/>
}
function Workspace({publicKey,demo}:{publicKey:string,demo:()=>void}){
 const [client]=useState(()=>createClient('http://127.0.0.1:54321',publicKey,{
   auth:{persistSession:false,detectSessionInUrl:false,autoRefreshToken:false}
 }))
 const [email,setEmail]=useState(''),[password,setPassword]=useState('')
 const [user,setUser]=useState(''),[name,setName]=useState('')
 const [rows,setRows]=useState<z.infer<typeof schema>>([])
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
 async function refresh(){
   setRows([])
   const {data,error}=await client.from('tenants').select('id,name,activation,memberships(role)').order('name')
   if(error)throw error
   setRows(schema.parse(data))
 }
 async function run(task:()=>Promise<void>){
   setBusy(true);setMessage('')
   try{await task()}catch{setMessage('Could not complete this action. Check local services and sign-in, then refresh.')}
   finally{setBusy(false)}
 }
 async function login(register:boolean){
   const credentials={email:email.trim(),password}
   setPassword('')
   const {data,error}=register?await client.auth.signUp(credentials):await client.auth.signInWithPassword(credentials)
   if(error)throw error
   if(!data.session){setMessage('Check the local test mailbox for a confirmation link, then sign in.');return}
   const result=await client.auth.getUser()
   if(!result.data.user?.email_confirmed_at){
     await client.auth.signOut({scope:'local'})
     setMessage('Confirm your email before signing in.');return
   }
   setUser(credentials.email)
   await refresh()
 }
 const input={borderWidth:1,borderColor:'#abc5c0',padding:14,borderRadius:10,color:'#153631',backgroundColor:'white'}
 return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:24,paddingTop:70,width:'100%',maxWidth:540,alignSelf:'center',gap:16}}>
 <Text style={{fontWeight:'700',color:'#086653'}}>LOCAL SUPABASE · TEST ACCOUNTS ONLY</Text>
 <Text style={{fontSize:28,fontWeight:'700',color:'#153631'}}>{user?'Your workspaces':'Sign in'}</Text>
 {message&&<Text accessibilityRole="alert">{message}</Text>}
 {!user?<><TextInput accessibilityLabel="Email" autoCapitalize="none" keyboardType="email-address" style={input} placeholder="Test email" value={email} onChangeText={setEmail}/>
 <TextInput accessibilityLabel="Password" secureTextEntry style={input} placeholder="Password" value={password} onChangeText={setPassword}/>
 <Button disabled={busy||!email.trim()||!password} title="Sign in" onPress={()=>run(()=>login(false))}/>
 <Button disabled={busy||!email.trim()||!password} title="Create test account" onPress={()=>run(()=>login(true))}/>
 <Button disabled={busy} title="Explore separate synthetic inbox" onPress={demo}/></>:<>
 <Text>{user}</Text>
 {!busy&&!rows.length&&!message&&<Text>No active workspaces. Create one below.</Text>}
 {rows.map(row=><View key={row.id} style={input}><Text style={{fontWeight:'700'}}>{row.name}</Text>
 <Text>{row.memberships[0]?.role} · {row.activation==='demo'?'Demo':'Review requested'} · Live messaging disabled</Text>
 {row.memberships[0]?.role==='owner'&&row.activation==='demo'&&<Button disabled={busy} title="Request activation" onPress={()=>run(async()=>{
 await client.rpc('request_activation',{workspace:row.id}).throwOnError()
 await refresh()
 })}/>}</View>)}
 <TextInput accessibilityLabel="Workspace name" maxLength={80} style={input} placeholder="Workspace name" value={name} onChangeText={setName}/>
 <Button disabled={busy||!name.trim()} title="Create demo workspace" onPress={()=>run(async()=>{
 await client.rpc('create_workspace',{workspace_name:name.trim()}).throwOnError()
 setName('');await refresh()
 })}/>
 <Button disabled={busy} title="Refresh" onPress={()=>run(refresh)}/>
 <Button disabled={busy} title="Sign out" onPress={()=>run(async()=>{
 setUser('');setEmail('');setName('');setRows([])
 await client.auth.signOut({scope:'local'})
 })}/></>}
 {busy&&<Text>Working…</Text>}
 </ScrollView>
}