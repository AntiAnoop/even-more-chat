import {useState,useEffect,useCallback,useRef} from 'react'
import type {SupabaseClient} from '@supabase/supabase-js'
import {isWorking,useWorking,working} from './working'

export type Session={client:SupabaseClient,workspace:string,role:string}
// The request got no answer at all, so nobody refused it. Every answer from the server, also an odd one, counts as a refusal.
export const lost=(error:unknown)=>error instanceof TypeError||error instanceof Error&&error.name==='AuthRetryableFetchError'
// Loads on mount and when `key` changes. A failed load hides earlier data,
// because access may have been withdrawn. keep: data stays, marked old, when there was only no answer.
export function useLoad<T>(load:()=>Promise<T>,key:string,keep=false){
 const [state,set]=useState<{data:T|null,failed:boolean,lost:boolean,old:boolean,loading:boolean,of:string}>({data:null,failed:false,lost:false,old:false,loading:true,of:key})
 const [round,again]=useState(0)
 useEffect(()=>{
   let active=true
   set(s=>({...s,failed:false,loading:true}))
   load().then(data=>{if(active)set({data,failed:false,lost:false,old:false,loading:false,of:key})},error=>{if(active)set(s=>keep&&lost(error)&&s.data!==null&&s.of===key?{...s,old:true,loading:false}:{data:null,failed:true,lost:lost(error),old:false,loading:false,of:key})})
   return ()=>{active=false}
   // `key` lists every input used by `load`.
 },[key,round])
 // Opened while a change was still being saved: load again, so it shows.
 const saving=useWorking(),early=useRef(isWorking())
 useEffect(()=>{if(!saving&&early.current){early.current=false;again(n=>n+1)}},[saving])
 return {...state,reload:useCallback(()=>again(n=>n+1),[])}
}
// Runs one server command at a time and explains the result in plain words.
// words: a better explanation when someone else changed it first, when it is there already, or when no answer came back.
export function useAction(denied:()=>void){
 const [busy,lock]=useState(false),[problem,warn]=useState('')
 async function act(task:()=>Promise<void>,words:{changed?:string,same?:string,lost?:string,planned?:string}={}):Promise<boolean>{
   if(busy)return false
   lock(true);working(1);warn('')
   try{await task();return true}catch(error){
     const code=error instanceof Object&&'code' in error?String(error.code):''
     if(code==='42501'){denied();return false}
     warn(words.lost&&lost(error)?words.lost:code==='P0001'?words.changed??'Someone else changed this first. The latest version is shown. Check it and try again.':
       code==='23503'?'Some leads still use a stage you removed. Choose where they should go.':
       code==='23505'?words.same??'Two items have the same name. Use different names.':
       code==='55000'?'This workspace is closed. Reopen it in Data and closing first.':
       code==='VS002'?words.planned??'Move or cancel the planned visits to this project first.':
       code==='RM001'?'Not enough rooms are free on these nights. Choose other days or another room.':
       code==='RM002'?'Guests have this room booked. Move or cancel those bookings first.':
       code==='RM003'?'Too many guests for these rooms. Add a room.':
       code==='BK001'?'That date is already taken. Choose another date.':
       code==='BK002'?'The customer has not accepted this quote. Mark it accepted first, or only hold the date.':
       code==='BK003'?'This quote already has a booking.':
       code==='DR001'?'No test car is free at this time. Choose another time.':
       code==='TB001'?'All tables of this size are taken at this time. Choose another table or time.':
       code==='TB002'?'This table is too small for so many guests.':
       code==='TB003'?'This table still has bookings. Move or cancel them first.':
       code==='TB004'?'There is not enough of a dish, or no dish on the menu yet. Check the menu.':
       code==='TB005'?'The bill for this table is already made. Reopen the table first.':
       code==='TB006'?'This table is in use. Finish its bill first.':
       code==='TB007'?'An order still has to be accepted, or there is nothing on the bill yet.':
       code==='DR002'?'This person is busy at this time. Choose another time or person.':
       code==='IT001'?'Something here is on hold, booked or sold. Open it again first.':
       code==='AP001'?'This batch is full. Choose another batch, or add seats to it.':
       code==='AP002'?'Students have applied here, so it cannot be deleted.':
       code==='AP003'?'This student already has an application for this course.':
       code==='PY002'?'That is more than what the customer paid and has not got back yet.':
       code==='PY003'?'Money is recorded here. Take back the entry or finish the refund first.':
       code==='AP004'?'This is the number of the person you already chat with. Write the other person’s number.':
       code==='CS001'?'Another section already has this name.':
       code==='CS002'?'There are still entries in this section. Hide it instead.':
       code==='CL001'?'People are booked in this class. Free their seats or tell them first.':
       code==='CL002'?'This class is full now. Choose another day or class.':
       code==='SC001'?'This section is hidden. The owner can add it again under Sections in More.':
       code==='RS001'?'Sending is paused for this workspace. The owner can see why in More.':
       code==='RS002'?'All five places are taken.':
       code==='55006'?'A message to this person is still being sent. Try again in a minute.':
       code==='54000'?'The limit is reached. Nothing was added.':
       code==='22023'||code==='23514'?'Some details are not valid. Check them and try again.':
       'Could not confirm the change. Check the latest version before trying again.')
     return false
   }finally{lock(false);working(-1)}
 }
 return {busy,problem,act,warn}
}
