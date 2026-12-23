import {getDocumentAsync} from 'expo-document-picker'
import {Directory,File,Paths} from 'expo-file-system'
import {ImageManipulator,SaveFormat} from 'expo-image-manipulator'
import {shareAsync} from 'expo-sharing'
import type {Picked} from './files'

export type {Picked}
export const TOO_BIG='too_big'
// Android names CSV files differently depending on the app that made them.
const accepts={csv:['text/csv','text/comma-separated-values','application/csv','application/vnd.ms-excel','text/plain'],image:['image/jpeg','image/png'],attachment:['image/jpeg','image/png','application/pdf'],document:['text/plain','application/pdf']}
// Phone photos are usually larger than the limit. A smaller JPEG copy is made: 1600 points wide, then 1000 if needed.
// The size is limited while opening, so a very large photo does not fill the memory. A PNG stays a PNG if it fits, as it may be see-through.
async function smaller(uri:string,limit:number,png:boolean){
 const picture=await ImageManipulator.manipulate(uri,{maxWidth:1600,maxHeight:1600}).renderAsync()
 if(png){
   const made=new File((await picture.saveAsync({format:SaveFormat.PNG})).uri)
   try{if((made.size??Infinity)<=limit)return {data:await made.base64(),png}}finally{if(made.exists)made.delete()}
 }
 for(const side of [1600,1000]){
   const change=ImageManipulator.manipulate(picture)
   if(Math.max(picture.width,picture.height)>side)change.resize(picture.width>=picture.height?{width:side}:{height:side})
   const made=new File((await (await change.renderAsync()).saveAsync({compress:.75,format:SaveFormat.JPEG})).uri)
   try{if((made.size??Infinity)<=limit)return {data:await made.base64(),png:false}}finally{if(made.exists)made.delete()}
 }
 return null
}
export async function pickFile(kind:keyof typeof accepts,limit:number):Promise<Picked|null>{
 const result=await getDocumentAsync({type:accepts[kind]})
 if(result.canceled)return null
 const asset=result.assets[0],copy=new File(asset.uri)
 // The picker leaves a copy in the cache. It may hold personal data, so it never stays.
 try{
   if((asset.size??copy.size??0)>limit){
     const made=asset.mimeType?.startsWith('image/')?await smaller(asset.uri,limit,asset.mimeType==='image/png'):null
     if(!made)throw Error(TOO_BIG)
     return {name:asset.name.replace(/\.\w+$/,'')+(made.png?'.png':'.jpg'),type:made.png?'image/png':'image/jpeg',data:made.data}
   }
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
