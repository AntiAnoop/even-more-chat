import React from 'react'
import Svg,{Path} from 'react-native-svg'
import {icons,type IconName} from './icons'
export default function Icon({name,size=24,tint}:{name:IconName,size?:number,tint:string}){
 return <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><Path d={icons[name]} fill={tint}/></Svg>
}
