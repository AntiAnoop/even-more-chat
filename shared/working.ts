import {useSyncExternalStore} from 'react'

// Changes being saved right now. The button that started one shows it, and a page opened meanwhile loads once more when it is done.
let running=0
const heard=new Set<()=>void>(),hear=(f:()=>void)=>{heard.add(f);return ()=>{heard.delete(f)}}
export const isWorking=()=>running>0
export const working=(by:1|-1)=>{running+=by;heard.forEach(f=>f())}
export const useWorking=()=>useSyncExternalStore(hear,isWorking,isWorking)
