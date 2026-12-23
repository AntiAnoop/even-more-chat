import {over,start} from './pdf-limit.ts'

// Takes the words out of a PDF. Nothing in the file runs: no scripts, no forms, no pictures, no addresses it names.
export type Read={text:string,pages:number,cut:boolean}|{problem:'damaged'|'locked'|'large'}
export const most={pages:50,letters:100000}
export async function pdfText(bytes:Uint8Array,until:number):Promise<Read|{problem:'slow'}>{
 let file:{numPages:number,getPage:(n:number)=>Promise<{getTextContent:()=>Promise<{items:unknown[]}>,cleanup:()=>unknown}>,destroy?:()=>unknown,loadingTask?:{destroy:()=>Promise<void>}}|undefined
 try{
   start()
   const {getDocument}=await import('unpdf/pdfjs')
   file=await getDocument({data:bytes,verbosity:0,disableFontFace:true,useSystemFonts:false,enableXfa:false,maxImageSize:1,disableAutoFetch:true,disableStream:true}).promise as unknown as NonNullable<typeof file>
   let text='',n=0
   for(;n<Math.min(file.numPages,most.pages)&&text.length<=most.letters;n++){
     if(Date.now()>until)return {problem:'slow'}
     const page=await file.getPage(n+1)
     for(const item of (await page.getTextContent()).items as {str?:string,hasEOL?:boolean}[])text+=(item.str??'')+(item.hasEOL?'\n':'')
     text+='\n\n';page.cleanup()
   }
   // The reader goes on after an error inside a page, so words may be missing.
   if(over())return {problem:'large'}
   text=text.normalize('NFC').replace(/\0/g,'').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,'').replace(/[ \t]+/g,' ').replace(/ ?\n ?/g,'\n').replace(/\n{3,}/g,'\n\n').trim()
   return {text:text.slice(0,most.letters),pages:file.numPages,cut:n<file.numPages||text.length>most.letters}
 }catch(error){return {problem:over()?'large':error instanceof Error&&error.name==='PasswordException'?'locked':'damaged'}}
 finally{await file?.loadingTask?.destroy().catch(()=>{})}
}
