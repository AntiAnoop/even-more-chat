import React from 'react'
import {icons,type IconName} from './icons'
// Browser version. Phones use Icon.native.tsx.
export default function Icon({name,size=24,tint}:{name:IconName,size?:number,tint:string}){
 return <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" style={{flexShrink:0,display:'block'}}><path d={icons[name]} fill={tint}/></svg>
}
