import {getDocumentAsync} from 'expo-document-picker'
import {Directory,File,Paths} from 'expo-file-system'
import {shareAsync} from 'expo-sharing'
import type {Picked} from './files'

export type {Picked}
export const TOO_BIG='too_big'
// Android names CSV files differently depending on the app that made them.
const accepts={csv:['text/csv','text/comma-separated-values','application/csv','application/vnd.ms-excel','text/plain'],image:['image/jpeg','image/png'],attachment:['image/jpeg','image/png','application/pdf']}
export async function pickFile(kind:keyof typeof accepts,limit:number):Promise<Picked|null>{
 const result=await getDocumentAsync({type:accepts[kind]})
 if(result.canceled)return null
 const asset=result.assets[0],copy=new File(asset.uri)
 // The picker leaves a copy in the cache. It may hold personal data, so it never stays.
 try{
   if((asset.size??copy.size??0)>limit)throw Error(TOO_BIG)
   return {name:asset.name,type:asset.mimeType??'',data:kind==='csv'?await copy.text():await copy.base64()}
 }finally{if(copy.exists)copy.delete()}
}
const exports=new Directory(Paths.cache,'exports')
// The receiving app may read the file late, so it is removed at the next export or start instead of straight away.
const clear=()=>{if(exports.exists)exports.delete()}
try{clear()}catch{/* Tried again before the next export */}
export async function saveFile(name:string,type:string,text:string|Uint8Array<ArrayBuffer>){
 clear();exports.create({intermediates:true})
 const file=new File(exports,name)
 await file.write(text)
 await shareAsync(file.uri,{mimeType:type,dialogTitle:name})
}
