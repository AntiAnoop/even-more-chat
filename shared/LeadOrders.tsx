import type {SupabaseClient} from '@supabase/supabase-js'

// The orders of one person, on the lead page.
export default function LeadOrders(_:{client:SupabaseClient,workspace:string,lead:string,writer:boolean,denied:()=>void}){return null}
