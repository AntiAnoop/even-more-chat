import React,{useState} from 'react'
import {Button,Text,TextInput,View} from 'react-native'
import type {SupabaseClient} from '@supabase/supabase-js'

export default function StepUp({client,done,hidden}:{hidden:boolean,client:SupabaseClient,done:()=>Promise<void>}){
 const [factor,setFactor]=useState('')
 const [secret,setSecret]=useState('')
 const [code,setCode]=useState('')
 const [error,warn]=useState('')
 const [busy,lock]=useState(false)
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
     if(verified){setFactor(verified.id);return}
     const result=await client.auth.mfa.enroll({factorType:'totp',issuer:'Local CRM'})
     if(result.error)throw result.error
     setFactor(result.data.id)
     setSecret(result.data.totp.secret)
   }catch{warn('Could not prepare verification. Check the local Auth service.')}
   finally{lock(false)}
 }
 async function verify(){
   lock(true);warn('');setCode('');setSecret('')
   try{
     const result=await client.auth.mfa.challengeAndVerify({factorId:factor,code})
     if(result.error)throw result.error
     setSecret('');setFactor('');await done()
   }catch{warn('Verification failed. Check the current six-digit code and try again.')}
   finally{lock(false)}
 }
 if(hidden)return null
 return <View style={{gap:12}}>
 <Text style={{fontWeight:'700',fontSize:20}}>Owner verification</Text>
 <Text>Use a time-based authenticator before opening workspace data. Use a disposable local test account.</Text>
 {!!error&&<Text accessibilityRole="alert">{error}</Text>}
 {!factor?<Button disabled={busy} title="Continue verification" onPress={start}/>:<>
 {!!secret&&<><Text>Add this setup key manually in your authenticator. It will hide in two minutes. Keep it private.</Text>
 <Text selectable style={{fontWeight:'bold'}}>{secret}</Text></>}
 <TextInput accessibilityLabel="Authenticator code" placeholder="Six-digit code" keyboardType="number-pad" secureTextEntry maxLength={6} editable={!busy} value={code} onChangeText={setCode} style={{padding:12,borderWidth:1,borderRadius:8}}/>
 <Button disabled={busy||!/^\d{6}$/.test(code)} title="Verify" onPress={verify}/>
 </>}
 </View>
}