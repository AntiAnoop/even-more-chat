// Removes what a photo file says about its owner: place, time, camera and comments. The picture itself is not changed.
const text=(b:Uint8Array,at:number,n:number)=>String.fromCharCode(...b.subarray(at,at+n))
const keep=new Set(['IHDR','PLTE','tRNS','gAMA','cHRM','sRGB','iCCP','sBIT','bKGD','pHYs','acTL','fcTL','fdAT','IDAT','IEND'])
function joined(parts:Uint8Array[]){
 const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0
 for(const p of parts){out.set(p,at);at+=p.length}
 return out
}
// Phones store photos sideways and note which way is up, so that one value must survive.
function turned(b:Uint8Array,start:number,end:number){
 if(text(b,start,4)!=='Exif')return 1
 const tiff=start+6,little=text(b,tiff,2)==='II',v=new DataView(b.buffer,b.byteOffset,b.byteLength)
 if(tiff+8>end)return 1
 const dir=tiff+v.getUint32(tiff+4,little)
 if(dir+2>end)return 1
 for(let i=0,n=v.getUint16(dir,little);i<n&&dir+14+i*12<=end;i++)
   if(v.getUint16(dir+2+i*12,little)===0x112){const way=v.getUint16(dir+10+i*12,little);return way>=2&&way<=8?way:1}
 return 1
}
const upright=(way:number)=>new Uint8Array([255,0xe1,0,34,69,120,105,102,0,0,77,77,0,42,0,0,0,8,0,1,1,0x12,0,3,0,0,0,1,0,way,0,0,0,0,0,0])
// Throws when the file is damaged or is not a JPEG or PNG.
export function clean(b:Uint8Array){
 const v=new DataView(b.buffer,b.byteOffset,b.byteLength),damaged=()=>Error('damaged_picture')
 if(b.length>8&&text(b,1,3)==='PNG'){
   const parts=[b.subarray(0,8)]
   for(let at=8;;){
     if(at+12>b.length)throw damaged()
     const size=v.getUint32(at),name=text(b,at+4,4),next=at+12+size
     if(next>b.length||(at===8&&name!=='IHDR'))throw damaged()
     if(keep.has(name))parts.push(b.subarray(at,next))
     if(name==='IEND')return joined(parts)
     at=next
   }
 }
 if(b[0]!==255||b[1]!==0xd8)throw damaged()
 const parts:Uint8Array[]=[];let way=1
 for(let at=2;;){
   if(at+4>b.length||b[at]!==255)throw damaged()
   const mark=b[at+1]
   if(mark===255){at++;continue}
   const next=at+2+v.getUint16(at+2)
   if(next<at+4||next>b.length)throw damaged()
   if(mark===0xda){
     // Ends at the first end marker. Some phones hide a video after it.
     let end=0;for(let i=next;i+1<b.length;i++)if(b[i]===255&&b[i+1]===0xd9){end=i+2;break}
     if(!end)throw damaged()
     return joined([b.subarray(0,2),...(way>1?[upright(way)]:[]),...parts,b.subarray(at,end)])
   }
   // Colour information stays: APP0, the ICC profile in APP2 and Adobe's APP14. Other APP blocks and comments go.
   const icc=mark===0xe2&&text(b,at+4,11)==='ICC_PROFILE'
   if(mark===0xe1&&way===1)way=turned(b,at+4,next)
   if(!(mark>=0xe1&&mark<=0xef&&mark!==0xee&&!icc)&&mark!==0xfe)parts.push(b.subarray(at,next))
   at=next
 }
}
export function cleanBase64(data:string){
 const raw=atob(data),b=new Uint8Array(raw.length)
 for(let i=0;i<raw.length;i++)b[i]=raw.charCodeAt(i)
 const out=clean(b);let s=''
 for(let i=0;i<out.length;i+=8192)s+=String.fromCharCode(...out.subarray(i,i+8192))
 return btoa(s)
}
