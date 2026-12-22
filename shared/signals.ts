import type {SupabaseClient} from '@supabase/supabase-js'

// Compare a fresh revision after subscription and each reconnect to close the
// gap between reading data and receiving realtime events. Never trust event data.
export function watchAccess(client:SupabaseClient,id:string,invalidate:()=>void){
 let stopped=false,checking=false,dirty=false
 let previous:string|null|undefined
 async function check(){
   if(stopped)return
   if(checking){dirty=true;return}
   checking=true
   try{
     const {data,error}=await client.from('access_signals').select('revision').eq('user_id',id).maybeSingle()
     if(stopped)return
     if(error)throw error
     const next:string|null=data?.revision??null
     const changed=previous!=null&&previous!==next
     previous=next
     if(changed)invalidate()
   }catch{
     if(!stopped){previous=undefined;invalidate()}
   }finally{
     checking=false
     if(dirty){dirty=false;void check()}
   }
 }
 void check()
 const channel=client.channel('access-'+id,{config:{postgres_changes_options:{wait:true}}})
   .on('postgres_changes',{event:'*',schema:'public',table:'access_signals',filter:'user_id=eq.'+id},()=>{void check()})
   .subscribe(state=>{if(state==='SUBSCRIBED')void check()})
 const timer=setInterval(()=>void check(),60000)
 return ()=>{stopped=true;clearInterval(timer);void client.removeChannel(channel)}
}