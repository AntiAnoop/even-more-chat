import {useEffect,useState} from 'react'
import {Keyboard} from 'react-native'
import {useSafeAreaInsets} from 'react-native-safe-area-context'
export {SafeAreaProvider as Safe} from 'react-native-safe-area-context'
// An open keyboard covers the system buttons, so nothing needs to stay clear of them then.
export function useSafe(){
 const edge=useSafeAreaInsets(),[typing,set]=useState(()=>Keyboard.isVisible())
 useEffect(()=>{
   const all=[Keyboard.addListener('keyboardDidShow',()=>set(true)),Keyboard.addListener('keyboardDidHide',()=>set(false))]
   return ()=>all.forEach(one=>one.remove())
 },[])
 return typing?{...edge,bottom:0}:edge
}
