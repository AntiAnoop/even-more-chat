// A file of two kilobytes can unpack to gigabytes. The PDF reader gets these instead of the arrays of the computer: they count what is
// asked for, and refuse once it is too much. Its own way of unpacking then works through them; the faster ones of the computer, which count nothing, are taken away.
export const room=16e6
let taken=0
export const start=()=>{taken=0},over=()=>taken>room
type Maker=new(...args:unknown[])=>object
const counted=<T extends {BYTES_PER_ELEMENT?:number}>(kind:T):T=>new Proxy(kind,{construct(target,args,made){
 const first=args[0] as number|{length?:number}|undefined,length=typeof first==='number'?first:first instanceof ArrayBuffer?0:Number(first?.length??0)
 taken+=(length||0)*(kind.BYTES_PER_ELEMENT??1)
 if(taken>room)throw RangeError('This file unpacks to too much.')
 return Reflect.construct(target as unknown as Maker,args,made===limited[(kind as unknown as {name:string}).name]?target as unknown as Maker:made)
}} as ProxyHandler<T & object>) as T
const limited:Record<string,unknown>={}
for(const kind of [ArrayBuffer,Uint8Array,Uint8ClampedArray,Uint16Array,Uint32Array,Int8Array,Int16Array,Int32Array,Float32Array,Float64Array])limited[kind.name]=counted(kind as {BYTES_PER_ELEMENT?:number})
export const tools:Record<string,unknown>={...limited,DecompressionStream:undefined,WebAssembly:undefined}
