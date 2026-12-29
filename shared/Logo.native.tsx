import React from 'react'
import Svg,{Path,Rect} from 'react-native-svg'
import {appName,logo} from './brand'
export default function Logo({size}:{size:number}){
 return <Svg accessible accessibilityRole="image" accessibilityLabel={appName} width={size} height={size} viewBox="0 0 512 512"><Rect width="512" height="512" rx="112" fill={logo.green}/><Path d={logo.bubble} fill={logo.white}/><Path d={logo.tick} fill="none" stroke={logo.green} strokeWidth={logo.thick} strokeLinecap="round" strokeLinejoin="round"/></Svg>
}
