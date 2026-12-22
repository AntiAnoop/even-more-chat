import React,{useState,useRef} from 'react'
import {Text} from 'react-native'
import {Body,Card,Field,Heading,Notice,Tap,color} from './ui'
import {UseRecoveryCode,type Attempt} from './Recovery'
import type {SupabaseClient} from '@supabase/supabase-js'

export default function StepUp({client,done,enrolled,hidden}:{hidden:boolean,enrolled:()=>void,client:SupabaseClient,done:()=>Promise<void>}){
 const [factor,setFactor]=useState('')
 const [secret,setSecret]=useState('')
 const [code,setCode]=useState('')
 const [error,warn]=useState('')
 const [busy,lock]=useState(false)
 const [fresh,setFresh]=useState(false),[lost,recover]=useState(false)
 const attempt=useRef<Attempt>({typed:'',sent:'',request:''})
 React.useEffect(()=>{
   if(hidden){setSecret('');setCode('');return}
   if(!secret)return
   const timer=setTimeout(()=>setSecret(''),120000)
   return ()=>clearTimeout(timer)
 },[secret,hidden])
 async function start(){
   lock(true);warn('')
   try{
     const list=await client.auth.mfa.listFactors()
     if(list.error)throw list.error
     const verified=list.data.totp.find(f=>f.status==='verified')
     if(verified){setFactor(verified.id);setFresh(false);return}
     const result=await client.auth.mfa.enroll({factorType:'totp',issuer:'Local CRM'})
     if(result.error)throw result.error
     setFactor(result.data.id);setFresh(true)
     setSecret(result.data.totp.secret)
   }catch{warn('Could not prepare verification. Check the local Auth service.')}
   finally{lock(false)}
 }
 async function verify(){
   lock(true);warn('');setCode('');setSecret('')
   try{
     const result=await client.auth.mfa.challengeAndVerify({factorId:factor,code})
     if(result.error)throw result.error
     setSecret('');setFactor('');if(fresh)enrolled();await done()
   }catch{warn('Verification failed. Check the current six-digit code and try again.')}
   finally{lock(false)}
 }
 if(hidden)return null
 return <Card>
 <Heading>Owner verification</Heading>
 <Body>Use an authenticator app before opening workspace data. Use a disposable test account.</Body>
 {!!error&&<Notice>{error}</Notice>}
 {lost?<UseRecoveryCode client={client} attempt={attempt} back={()=>{recover(false);setFactor('')}} done={()=>{recover(false);setFactor('');setCode('');void start()}}/>:!factor?<Tap tone="primary" disabled={busy} label="Continue verification" press={()=>void start()}/>:<>
 {!!secret&&<><Body>Add this setup key manually in your authenticator. It will hide in two minutes. Keep it private.</Body>
 <Text selectable style={{fontWeight:'bold',color:color.ink}}>{secret}</Text></>}
 <Field label="Authenticator code" placeholder="Six-digit code" keyboardType="number-pad" secureTextEntry maxLength={6} editable={!busy} value={code} onChangeText={setCode}/>
 <Tap tone="primary" disabled={busy||!/^\d{6}$/.test(code)} label="Verify" press={()=>void verify()}/>
 {!fresh&&<Tap tone="quiet" disabled={busy} label="Lost your authenticator?" press={()=>{warn('');recover(true)}}/>}
 </>}
 </Card>
}
