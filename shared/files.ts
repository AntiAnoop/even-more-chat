export type Picked={name:string,type:string,data:string}
export const TOO_BIG='too_big'
const accepts={csv:'.csv,text/csv',image:'image/jpeg,image/png',attachment:'image/jpeg,image/png,application/pdf'}
// Browser version. Phones use files.native.ts. CSV files come back as text, images as base64.
export function pickFile(kind:keyof typeof accepts,limit:number):Promise<Picked|null>{
 return new Promise((resolve,reject)=>{
   const input=document.createElement('input')
   input.type='file';input.accept=accepts[kind]
   input.oncancel=()=>resolve(null)
   input.onchange=()=>{
     const file=input.files?.[0]
     if(!file){resolve(null);return}
     if(file.size>limit){reject(Error(TOO_BIG));return}
     const reader=new FileReader()
     reader.onerror=()=>reject(Error('unreadable'))
     reader.onload=()=>resolve({name:file.name,type:file.type,data:kind==='csv'?String(reader.result):String(reader.result).split(',')[1]??''})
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
