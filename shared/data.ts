import {Platform,Share} from 'react-native'
import {useState,useEffect,useCallback} from 'react'
import type {SupabaseClient} from '@supabase/supabase-js'

export type Session={client:SupabaseClient,workspace:string,role:string}
// Loads on mount and when `key` changes. A failed load hides earlier data,
// because access may have been withdrawn.
export function useLoad<T>(load:()=>Promise<T>,key:string){
 const [state,set]=useState<{data:T|null,failed:boolean,loading:boolean}>({data:null,failed:false,loading:true})
 const [round,again]=useState(0)
 useEffect(()=>{
   let active=true
   set(s=>({...s,failed:false,loading:true}))
   load().then(data=>{if(active)set({data,failed:false,loading:false})},()=>{if(active)set({data:null,failed:true,loading:false})})
   return ()=>{active=false}
   // `key` lists every input used by `load`.
 },[key,round])
 return {...state,reload:useCallback(()=>again(n=>n+1),[])}
}
// Runs one server command at a time and explains the result in plain words.
export function useAction(denied:()=>void){
 const [busy,lock]=useState(false),[problem,warn]=useState('')
 async function act(task:()=>Promise<void>):Promise<boolean>{
   if(busy)return false
   lock(true);warn('')
   try{await task();return true}catch(error){
     const code=error instanceof Object&&'code' in error?String(error.code):''
     if(code==='42501'){denied();return false}
     warn(code==='P0001'?'Someone else changed this first. The latest version is shown. Check it and try again.':
       code==='23503'?'Some leads still use a stage you removed. Choose where they should go.':
       code==='23505'?'Two items have the same name. Use different names.':
       code==='55000'?'This workspace is closed. Reopen it in Data and closing first.':
       code==='55006'?'A message to this person is still being sent. Try again in a minute.':
       code==='22023'||code==='23514'?'Some details are not valid. Check them and try again.':
       'Could not confirm the change. Check the latest version before trying again.')
     return false
   }finally{lock(false)}
 }
 return {busy,problem,act,warn}
}
// Downloads in a browser and opens the share sheet on a phone.
export async function saveFile(name:string,type:string,text:string){
 if(Platform.OS!=='web'){await Share.share({message:text.replace(/^\uFEFF/,'')});return}
 const link=document.createElement('a')
 link.href=URL.createObjectURL(new Blob([text],{type}));link.download=name;link.click()
 setTimeout(()=>URL.revokeObjectURL(link.href),10000)
}
