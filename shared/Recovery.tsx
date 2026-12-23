import React,{useEffect,useState} from 'react'
import {Platform,Text} from 'react-native'
import {createClient,isAuthRetryableFetchError,type SupabaseClient} from '@supabase/supabase-js'
import {z} from 'zod'
import {Body,Card,Field,Heading,Muted,Notice,Row,Tap,color} from './ui'
import {say} from './say'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {saveFile} from './files'

const SIX=/^\d{6}$/
const byHand='Without your password, or without both your authenticator and a recovery code, the app cannot let you in. Someone would have to check who you are by hand, and that is not built yet.'
// The e-mail code opens a session of its own, in memory only. It never reaches the app's client, so it cannot
// open workspace data or be written to the phone's secure storage. It ends when the password is changed or the screen closes.
export function ResetPassword({server,carry,publicKey,start,back,done}:{server:string,carry?:typeof fetch,publicKey:string,start:string,back:()=>void,done:(email:string)=>void}){
 const [client]=useState(()=>createClient(server,publicKey,{auth:{persistSession:false,detectSessionInUrl:false,autoRefreshToken:false,storageKey:'crm-password-reset'},...carry?{global:{fetch:carry}}:{}}))
 const [email,setEmail]=useState(start.trim()),[sent,setSent]=useState(false),[opened,setOpened]=useState(false)
 const [code,setCode]=useState(''),[password,setPassword]=useState('')
 const [factor,setFactor]=useState(''),[pin,setPin]=useState('')
 const [busy,lock]=useState(false),[error,warn]=useState('')
 useEffect(()=>()=>{void client.auth.signOut({scope:'local'})},[client])
 async function run(task:()=>Promise<string>){
   lock(true);warn('')
   try{warn(await task())}catch{warn('Could not reach the server. Check your connection and try again.')}
   finally{lock(false)}
 }
 async function send(){
   const {error}=await client.auth.resetPasswordForEmail(email.trim())
   if(error?.code==='demo_only')return 'Password reset is not available in the demo. Any password works there.'
   if(error?.status===0)throw error
   // Some server answers happen only for real accounts, such as "asked too soon". They all look the same here.
   setSent(true);setCode('')
   return ''
 }
 async function finish(){
   if(!opened){
     const {error}=await client.auth.verifyOtp({email:email.trim(),token:code,type:'recovery'})
     if(isAuthRetryableFetchError(error))throw error
     if(error)return 'That code is wrong or too old. Check it, or ask for a new one.'
     setOpened(true);setCode('')
   }
   if(factor&&pin){
     const {error}=await client.auth.mfa.challengeAndVerify({factorId:factor,code:pin})
     setPin('')
     if(isAuthRetryableFetchError(error))throw error
     if(error)return 'That authenticator code did not work. Wait for the next one and try again.'
     setFactor('')
   }
   const {error}=await client.auth.updateUser({password})
   if(isAuthRetryableFetchError(error))throw error
   if(error?.code==='insufficient_aal'){
     const {data}=await client.auth.mfa.listFactors()
     const found=data?.totp[0]
     if(!found)return 'Could not check your authenticator. Try again.'
     setFactor(found.id)
     return ''
   }
   if(error?.code==='same_password')return 'That is already your password. Choose a new one, or go back and sign in with it.'
   if(error?.code==='weak_password')return 'That password is too easy to guess. Choose a longer one.'
   if(error)return 'Could not change the password. Go back and ask for a new code.'
   // Changing the password already ended every other session. This ends the temporary one too.
   const ended=await client.auth.signOut()
   if(ended.error)await client.auth.signOut({scope:'local'})
   setPassword('');done(email.trim())
   return ''
 }
 return <Card><Heading>Reset your password</Heading>
 {!!error&&<Notice>{error}</Notice>}
 {!sent?<><Body>We e-mail you a six-digit code. You need it to choose a new password.</Body>
 <Field label="Email" editable={!busy} autoCapitalize="none" autoComplete="email" keyboardType="email-address" value={email} onChangeText={setEmail}/>
 <Tap tone="primary" label="Send code" disabled={busy||!email.trim()} press={()=>void run(send)}/></>:<>
 {!opened?<><Body>If this address has an account, a code is on its way. It works for 15 minutes. Nothing after a few minutes? Check spam, then ask again.</Body>
 <Field label="Code from the e-mail" placeholder="Six-digit code" keyboardType="number-pad" autoComplete="one-time-code" maxLength={6} editable={!busy} value={code} onChangeText={setCode}/></>:
 <Body>Your e-mail code was accepted.</Body>}
 <Field label="New password" secureTextEntry autoComplete="new-password" editable={!busy} value={password} onChangeText={setPassword}/>
 <Muted>At least 8 characters. You will be signed out on every device.</Muted>
 {!!factor&&<><Body>This account uses two-step verification. Enter the code from your authenticator app too.</Body>
 <Field label="Authenticator code" placeholder="Six-digit code" keyboardType="number-pad" secureTextEntry maxLength={6} editable={!busy} value={pin} onChangeText={setPin}/>
 <Muted>{say('A recovery code does not work here, because it needs your password.')+' '+say(byHand)}</Muted></>}
 <Tap tone="primary" label="Change password" disabled={busy||password.length<8||(!opened&&!SIX.test(code))||(!!factor&&!SIX.test(pin))} press={()=>void run(finish)}/>
 {!opened&&<Tap label="Send a new code" disabled={busy} press={()=>void run(send)}/>}</>}
 <Tap tone="quiet" label="Back to sign in" disabled={busy} press={back}/></Card>
}

const answer=z.object({result:z.enum(['ok','wrong','locked']),left:z.number().optional()})
// Kept by the caller, so hiding the app does not forget a code whose answer was lost.
export type Attempt={typed:string,sent:string,request:string}
export function UseRecoveryCode({client,attempt,done,back}:{client:SupabaseClient,attempt:React.RefObject<Attempt>,done:()=>void,back:()=>void}){
 const [code,setCode]=useState(attempt.current.typed)
 // One code keeps one request, so trying again after a lost answer does not count as a wrong code.
 const {busy,problem,act,warn}=useAction(()=>warn('Sign in again with your password, then use the code.'))
 const use=()=>act(async()=>{
   const plain=code.replace(/[^A-Za-z0-9]/g,'').toUpperCase(),now=attempt.current
   if(now.sent!==plain)Object.assign(now,{sent:plain,request:requestId()})
   const {result,left}=answer.parse((await client.rpc('use_recovery_code',{code,request:now.request}).throwOnError()).data)
   if(result==='ok'){attempt.current={typed:'',sent:'',request:''};done();return}
   warn(result==='locked'?'Too many wrong codes. Wait an hour, then try again.':`That code did not work. It may be used already. Tries left this hour: ${left}`)
 })
 return <><Body>Enter one of your recovery codes. It removes your old authenticator and signs out your other devices. Then you set up a new authenticator.</Body>
 {!!problem&&<Notice>{problem}</Notice>}
 <Field label="Recovery code" placeholder="XXXX-XXXX-XXXX-XXXX" autoCapitalize="characters" autoCorrect={false} autoComplete="off" maxLength={40} editable={!busy} value={code} onChangeText={text=>{attempt.current.typed=text;setCode(text)}}/>
 <Tap tone="primary" label="Use recovery code" disabled={busy||code.replace(/[^A-Za-z0-9]/g,'').length!==16} press={()=>void use()}/>
 <Tap tone="quiet" label="Back to authenticator" disabled={busy} press={back}/>
 <Muted>{byHand}</Muted></>
}

// In the account area, and right after an authenticator was set up (with `done`).
// The caller keeps unsaved codes, so switching to a password manager does not lose them.
export function RecoveryCodes({client,codes,show,hidden=false,done}:{client:SupabaseClient,codes:string[],show:(codes:string[])=>void,hidden?:boolean,done?:()=>void}){
 const [sure,ask]=useState(false),[note,tell]=useState('')
 const left=useLoad(async()=>z.number().int().parse((await client.rpc('recovery_codes_left').throwOnError()).data),'')
 const {busy,problem,act,warn}=useAction(()=>warn('Sign in again with your authenticator first.'))
 const make=()=>act(async()=>{
   show(z.array(z.string()).length(10).parse((await client.rpc('create_recovery_codes').throwOnError()).data));ask(false);tell('')
 })
 const text=codes.join('\n')
 if(hidden)return null
 return <Card><Heading>Recovery codes</Heading>
 {!!problem&&<Notice>{problem}</Notice>}
 {codes.length?<><Body>Copy or save these now. They are shown only once. Keep them away from your phone. Each one works once.</Body>
 <Text selectable style={{fontSize:16,lineHeight:26,fontWeight:'600',color:color.ink}}>{text}</Text>
 {!!note&&<Muted>{note}</Muted>}
 <Row>{Platform.OS==='web'&&<Tap label="Copy" hint="Copy recovery codes" press={()=>{navigator.clipboard.writeText(text).then(()=>tell('Copied.'),()=>tell('Could not copy. Select the codes and copy them.'))}}/>}
 <Tap label="Save as a file" hint="Save recovery codes as a file" press={()=>{saveFile('recovery-codes.txt','text/plain',text+'\n').then(()=>tell('File ready. Keep it private.'),()=>tell('Could not save the file.'))}}/></Row>
 <Tap tone="primary" label="I have saved them" press={()=>{show([]);tell('');left.reload();done?.()}}/></>:<>
 <Body>If you lose your phone, a recovery code and your password let you in and set up a new authenticator.</Body>
 {left.failed?<Notice>Could not check your recovery codes. Refresh and try again.</Notice>:left.data===null?<Muted>Loading…</Muted>:
 <Muted>{left.data?`${left.data} of 10 codes left`:'You have no recovery codes.'}</Muted>}
 {sure?<><Notice tone="warn">Your old recovery codes will stop working.</Notice><Row><Tap tone="danger" label="Replace codes" disabled={busy} press={()=>void make()}/><Tap label="Keep old codes" disabled={busy} press={()=>ask(false)}/></Row></>:
 <Tap tone={done?'primary':'soft'} label={left.data?'Make new recovery codes':'Create recovery codes'} disabled={busy||left.data===null} press={()=>{if(left.data)ask(true);else void make()}}/>}
 {done&&<Tap tone="quiet" label="Not now" disabled={busy} press={done}/>}
 <Muted>{byHand}</Muted></>}
 </Card>
}
