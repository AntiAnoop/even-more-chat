import {createContext,useContext} from 'react'
import type {SupabaseClient} from '@supabase/supabase-js'
import {z} from 'zod'
import {ownSection,type OwnSection} from './own'
import {packOf,sections,type SectionKey} from './packs'

// The business of the open workspace and the sections its owner chose. The server decides; this only draws it.
const row=z.object({key:z.string(),shown:z.boolean(),name:z.string().nullable()})
const answer=z.object({category:z.string().nullable(),subtype:z.string().nullable(),version:z.number(),sections:z.array(row)})
export type Section={key:SectionKey,shown:boolean,name:string|null}
export type Layout=Omit<z.infer<typeof answer>,'sections'>&{sections:Section[],own:OwnSection[]}
// A section this app does not know yet, from a newer server, is left out.
export async function loadLayout(client:SupabaseClient,workspace:string):Promise<Layout>{
 const [setup,mine]=await Promise.all([client.rpc('workspace_setup',{workspace}).throwOnError(),client.rpc('own_sections',{workspace}).throwOnError()]),found=answer.parse(setup.data)
 return {...found,own:z.array(ownSection).parse(mine.data),sections:found.sections.filter((s):s is Section=>Object.hasOwn(sections,s.key))}
}
const Here=createContext<Layout|null>(null)
export const LayoutProvider=Here.Provider
export function useLayout(){
 const layout=useContext(Here)
 return {pack:packOf(layout?.category),calls:layout?.category==='education',care:layout?.category==='clinic'||layout?.category==='salon',food:layout?.category==='food',finance:layout?.category==='finance',trade:layout?.category==='wholesale',own:layout?.own??[],on:(key:SectionKey)=>layout?.sections.find(s=>s.key===key)?.shown??true}
}
