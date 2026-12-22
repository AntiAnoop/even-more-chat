import React,{useEffect,useRef} from 'react'
import {AccessibilityInfo,Animated,Easing,Platform,type StyleProp,type ViewStyle} from 'react-native'

// Short, quiet movement. Nobody who asked their device for less motion gets any.
const web=Platform.OS==='web'
// react-native-web looks for `global` when an animation is cut short, and browsers do not have it.
if(web)Object.assign(globalThis,{global:globalThis})
let still=web&&typeof matchMedia!=='undefined'&&matchMedia('(prefers-reduced-motion: reduce)').matches
if(!web)void AccessibilityInfo.isReduceMotionEnabled().then(on=>{still=on})
// Colour changes fade in the browser. Phones have the ripple instead.
export const ease=(web&&!still?{transitionProperty:'background-color, border-color, opacity',transitionDuration:'150ms',transitionTimingFunction:'ease-out'}:{}) as ViewStyle
// Pressable reports hovering on the web only.
export const over=(state:object)=>!!(state as {hovered?:boolean}).hovered
// Slides and fades its content in once, when it first appears.
export function Enter({x=0,y=0,run=true,style,children}:{x?:number,y?:number,run?:boolean,style?:StyleProp<ViewStyle>,children:React.ReactNode}){
 const move=useRef(run&&!still).current,at=useRef(new Animated.Value(move?0:1)).current
 useEffect(()=>{
   if(!move)return
   const show=Animated.timing(at,{toValue:1,duration:250,easing:Easing.bezier(.1,1,.36,1),useNativeDriver:!web})
   show.start()
   return ()=>show.stop()
 },[at,move])
 const shift=(from:number)=>at.interpolate({inputRange:[0,1],outputRange:[from,0]})
 return <Animated.View style={[style,move&&{opacity:at,transform:[{translateX:shift(x)},{translateY:shift(y)}]}]}>{children}</Animated.View>
}
