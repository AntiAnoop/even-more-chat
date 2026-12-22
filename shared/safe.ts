import type {ReactNode} from 'react'
// Browsers already keep pages clear of the screen edges. Phones use safe.native.ts.
export const Safe=({children}:{children:ReactNode})=>children
export const useSafe=()=>({top:0,bottom:0,left:0,right:0})
