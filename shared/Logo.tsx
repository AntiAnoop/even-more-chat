import React from 'react'
import {appName,logo} from './brand'
// Browser version. Phones use Logo.native.tsx.
export default function Logo({size}:{size:number}){
 return <svg role="img" aria-label={appName} width={size} height={size} viewBox="0 0 512 512" style={{flexShrink:0,display:'block'}}><rect width="512" height="512" rx="112" fill={logo.green}/><path d={logo.bubble} fill={logo.white}/><path d={logo.tick} fill="none" stroke={logo.green} strokeWidth={logo.thick} strokeLinecap="round" strokeLinejoin="round"/></svg>
}
