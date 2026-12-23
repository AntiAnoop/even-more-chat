declare module '*.wasm?inline'{const uri:string;export default uri}
declare module '*.data?inline'{const uri:string;export default uri}
interface ImportMeta{glob<T>(path:string,options:{query:string,import:string,eager:true}):Record<string,T>}
