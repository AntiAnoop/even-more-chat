import type {SupabaseClient} from '@supabase/supabase-js'
export default function LeadVisits(_:{client:SupabaseClient,workspace:string,lead:string,name:string,writer:boolean,denied:()=>void,changed:()=>void}){return null}
