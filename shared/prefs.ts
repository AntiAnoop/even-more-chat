// Remembered on this device only. Holds the language, never account or customer data.
const key='crm.language'
export const recall=()=>{try{return localStorage.getItem(key)}catch{return null}}
export const remember=(value:string)=>{try{localStorage.setItem(key,value)}catch{/* Private browsing: ask again next time. */}}
export const announce=(language:string)=>{document.documentElement.lang=language}
