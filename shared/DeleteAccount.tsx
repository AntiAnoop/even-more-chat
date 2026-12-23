import React,{useState} from 'react'
import type {SupabaseClient} from '@supabase/supabase-js'
import {Card,Field,Heading,Muted,Notice,Row,Tap} from './ui'

const why:Record<string,string>={close_workspace_first:'You own a workspace. Close it first, under Workspace data. You can delete your account after its data is gone, 30 days later.',
 operator_account:'This account approves customers. Remove that role on the server first.'}
export default function DeleteAccount({client,email,done}:{client:SupabaseClient,email:string,done:()=>void}){
 const [asking,ask]=useState(false),[typed,type]=useState(''),[busy,lock]=useState(false),[problem,warn]=useState('')
 const remove=async()=>{
   lock(true);warn('')
   const {error}=await client.rpc('delete_my_account',{typed})
   lock(false)
   if(!error)return done()
   warn(why[error.message]??'Your account was not deleted. Check your connection and try again.')
 }
 if(!asking)return <Tap tone="quiet" label="Delete my account" press={()=>ask(true)}/>
 return <Card><Heading>Delete my account</Heading><Muted>You lose access to every workspace, and your email address is removed. Leads and notes stay with the workspace. This cannot be undone.</Muted>
 {!!problem&&<Notice>{problem}</Notice>}
 <Field label="Type your email address to confirm" autoCapitalize="none" autoCorrect={false} keyboardType="email-address" editable={!busy} value={typed} onChangeText={type}/>
 <Row><Tap tone="danger" label={busy?'Deleting…':'Delete for ever'} disabled={busy||typed.trim().toLowerCase()!==email.toLowerCase()} press={()=>void remove()}/><Tap label="Keep my account" disabled={busy} press={()=>{ask(false);type('');warn('')}}/></Row></Card>
}
