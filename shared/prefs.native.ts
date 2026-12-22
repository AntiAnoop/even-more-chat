import * as SecureStore from 'expo-secure-store'
const key='crm.language'
export const recall=()=>{try{return SecureStore.getItem(key)}catch{return null}}
export const remember=(value:string)=>{try{SecureStore.setItem(key,value)}catch{/* Locked device: ask again next time. */}}
export const announce=(_:string)=>{}
