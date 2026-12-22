import 'react-native-url-polyfill/auto'
import React from 'react'
import {registerRootComponent} from 'expo'
import * as SecureStore from 'expo-secure-store'
import Root from '../shared/Root'
const key='crm.local.refresh'
const vault={
 read:()=>SecureStore.getItemAsync(key),
 save:(token:string)=>SecureStore.setItemAsync(key,token,{keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY}),
 clear:()=>SecureStore.deleteItemAsync(key)
}
function Mobile(){return <Root publicKey={process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY} vault={vault}/>}
registerRootComponent(Mobile)