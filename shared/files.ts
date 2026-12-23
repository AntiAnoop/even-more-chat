export type Picked={name:string,type:string,data:string}
export const TOO_BIG='too_big'
const accepts={csv:'.csv,text/csv',image:'image/jpeg,image/png',attachment:'image/jpeg,image/png,application/pdf'}
// Photos are usually larger than the limit. A smaller JPEG copy is made: 1600 points wide, then 1000 if needed.
async function smaller(file:File,limit:number):Promise<File|null>{
 const picture=await createImageBitmap(file).catch(()=>null)
 if(!picture)return null
 for(const side of [1600,1000]){
   const scale=Math.min(1,side/Math.max(picture.width,picture.height)),canvas=document.createElement('canvas')
   canvas.width=Math.max(1,Math.round(picture.width*scale));canvas.height=Math.max(1,Math.round(picture.height*scale))
   canvas.getContext('2d')?.drawImage(picture,0,0,canvas.width,canvas.height)
   const copy=await new Promise<Blob|null>(done=>canvas.toBlob(done,'image/jpeg',.75))
   if(copy&&copy.size<=limit)return new File([copy],file.name.replace(/\.\w+$/,'')+'.jpg',{type:'image/jpeg'})
 }
 return null
}
// Browser version. Phones use files.native.ts. CSV files come back as text, images as base64.
export function pickFile(kind:keyof typeof accepts,limit:number):Promise<Picked|null>{
 return new Promise((resolve,reject)=>{
   const input=document.createElement('input')
   input.type='file';input.accept=accepts[kind]
   input.oncancel=()=>resolve(null)
   input.onchange=async()=>{
     let file=input.files?.[0]??null
     if(!file){resolve(null);return}
     if(file.size>limit)file=file.type.startsWith('image/')?await smaller(file,limit):null
     if(!file){reject(Error(TOO_BIG));return}
     const {name,type}=file
     const reader=new FileReader()
     reader.onerror=()=>reject(Error('unreadable'))
     reader.onload=()=>resolve({name,type,data:kind==='csv'?String(reader.result):String(reader.result).split(',')[1]??''})
     if(kind==='csv')reader.readAsText(file)
     else reader.readAsDataURL(file)
   }
   input.click()
 })
}
// `text` is plain text. A picture or PDF comes as bytes.
export async function saveFile(name:string,type:string,text:string|Uint8Array<ArrayBuffer>){
 const link=document.createElement('a')
 link.href=URL.createObjectURL(new Blob([text],{type}));link.download=name;link.click()
 setTimeout(()=>URL.revokeObjectURL(link.href),10000)
}
