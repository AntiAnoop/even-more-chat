import {useEffect,useRef} from 'react'
import {Platform} from 'react-native'

// The browser's Back button closes the open page, like the arrow in the app, instead of leaving the app.
// The browser history gets one entry for each open page. It holds only how many are open, never which.
const web=Platform.OS==='web',steps:(()=>void)[]=[]
const depth=()=>Number(window.history.state?.open)||0
let own=false,timer:ReturnType<typeof setTimeout>|undefined
function settle(){
 // A covered page has closed nothing.
 if(own||document.hidden)return
 const extra=depth()-steps.length
 if(extra>0){own=true;window.history.go(-extra)}
 else for(let n=depth()+1;n<=steps.length;n++)window.history.pushState({open:n},'')
}
const soon=()=>{clearTimeout(timer);timer=setTimeout(settle,50)}
if(web)window.addEventListener('popstate',()=>{
 const mine=own;own=false
 if(!mine&&depth()<steps.length)steps.at(-1)?.()
 soon()
})
// first: this step is taken last, after every open page is closed.
export function useBack(go:(()=>void)|false|undefined,first=false){
 const now=useRef(go),on=!!go;now.current=go
 useEffect(()=>{
   if(!web||!on)return
   const step=()=>{if(now.current)now.current()}
   if(first)steps.unshift(step);else steps.push(step)
   soon()
   return ()=>{steps.splice(steps.indexOf(step),1);soon()}
 },[on,first])
}
