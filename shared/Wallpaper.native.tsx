import React from 'react'
import {StyleSheet} from 'react-native'
import Svg,{Defs,G,Path,Pattern,Rect} from 'react-native-svg'
import {doodles,tile} from './doodles'
export default function Wallpaper({tint}:{tint:string}){
 return <Svg pointerEvents="none" width="100%" height="100%" style={StyleSheet.absoluteFill}>
 <Defs><Pattern id="doodles" patternUnits="userSpaceOnUse" width={tile} height={tile}>
 {doodles.map(({path,x,y,turn})=><G key={x+' '+y} transform={`translate(${x} ${y}) rotate(${turn} 12 12)`}><Path d={path} fill="none" stroke={tint} strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round"/></G>)}</Pattern></Defs>
 <Rect width="100%" height="100%" fill="url(#doodles)"/></Svg>
}
