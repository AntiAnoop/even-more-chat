import 'react-native-url-polyfill/auto'
import React,{useState} from 'react'
import {registerRootComponent} from 'expo'
import * as SecureStore from 'expo-secure-store'
import Root from '../shared/Root'
import Connect from './Connect'
import Inside from './Inside'
const key='crm.local.refresh'
const vault={
 read:()=>SecureStore.getItemAsync(key),
 save:(token:string)=>SecureStore.setItemAsync(key,token,{keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY}),
 clear:()=>SecureStore.deleteItemAsync(key)
}
// Only the phone test build has this. Every other build talks to this device alone.
function PhoneTest(){
 const [server,open]=useState(''),[inside,start]=useState(false)
 if(inside)return <Inside>{send=><Root publicKey="local-demo-only" vault={vault} server="http://inside.invalid" send={send}/>}</Inside>
 return server?<Root publicKey="local-demo-only" vault={vault} server={server}/>:<Connect open={open} inside={()=>start(true)}/>
}
// A build for a real server names it here. Without these the app only looks for a server on this device.
const server=process.env.EXPO_PUBLIC_SUPABASE_URL,name=process.env.EXPO_PUBLIC_APP_NAME,site=process.env.EXPO_PUBLIC_SITE_URL
const live=server?.startsWith('https://')&&name&&site?.startsWith('https://')?{server,about:{name,site:site.replace(/\/$/,'')}}:{}
function Mobile(){return <Root publicKey={process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY} vault={vault} {...live}/>}
registerRootComponent(process.env.EXPO_PUBLIC_PHONE_TEST==='1'?PhoneTest:Mobile)
