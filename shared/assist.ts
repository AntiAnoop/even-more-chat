import type {SupabaseClient} from '@supabase/supabase-js'
import {z} from 'zod'
import {say} from './say'

export const sources=z.array(z.object({kind:z.string(),title:z.string()}))
export const found=z.object({state:z.enum(['waiting','done','handed','failed','dropped']),reason:z.string().nullable(),answer:z.string().nullable(),sources,other:z.boolean()})
export type Found=z.infer<typeof found>
// Why the assistant leaves something to a person, or why an answer was not sent.
const reasons:Record<string,string>={
 person:'They ask for a person.',self_harm:'They may be in danger. Reply yourself, right away.',threat:'It sounds like a threat.',legal:'It is about something legal.',health:'It is about health.',complaint:'It is a complaint.',refund:'It is about getting money back.',payment:'It is about a payment.',order:'It is about their own order or booking.',safety:'Someone may be treated badly or feel unsafe. Reply yourself, right away.',
 minor:'It has personal details of a child.',
 file:'They sent a file, which the assistant cannot read.',no_source:'Nothing you taught the assistant answers this.',two_misses:'They asked the same thing again.',hours:'It was outside the hours you chose.',cap:'The daily limit of the assistant was reached.',chat_cap:'It already answered five times in an hour here. Another machine may be writing.',automation:'An automation is running in this chat.',earlier:'They wrote something before this that the assistant cannot answer.',late:'It was too late to answer.',
 trouble:'Something went wrong while the assistant was working.',limit:'This workspace reached its daily message limit.',cannot_send:'Nothing could be sent to this chat.',sources_changed:'The text it used was changed or turned off.',
 switched_off:'The assistant was turned off.',stopped:'They sent STOP.',person_replied:'Someone in your team replied first.',assigned:'The chat was given to someone in your team.',by_hand:'The assistant is off in this chat.',newer_message:'They wrote again. Only the latest message counts.',not_sent:'The answer could not be sent.',
 no_message:'There is no message to work with.',busy:'Many questions are waiting. Try again in a minute.',slow:'This takes longer than usual. Try again in a moment.'}
export const why=(reason:string|null)=>reason?.startsWith('check_')?'The answer did not pass the safety checks.':reasons[reason??'']??reasons.trouble
export const tongue=()=>say('Chats')==='Chats'?'en':'hi'
const rest=(ms:number)=>new Promise(done=>setTimeout(done,ms))
// Asks once and waits for the result. The same request counts once, so trying again after a lost connection is safe.
export async function askAssistant(client:SupabaseClient,args:{workspace:string,thread:string|null,request:string,kind:'suggest'|'summary'|'test',words:string|null,instead:string|null},still:()=>boolean):Promise<Found>{
 const none=(reason:string):Found=>({state:'failed',reason,answer:null,sources:[],other:false})
 const {error}=await client.rpc('ask_assistant',{...args,lang:tongue()})
 if(error){if(error.code==='54000')return none('busy');throw error}
 for(let i=0;i<40&&still();i++){
   const now=found.parse((await client.rpc('assistant_result',{workspace:args.workspace,request:args.request}).throwOnError()).data)
   if(now.state!=='waiting')return now
   await rest(i<6?400:1000)
 }
 return none('slow')
}
