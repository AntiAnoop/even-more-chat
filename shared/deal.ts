export const rupees=(n:number)=>'₹'+n.toLocaleString('en-IN')
// "45,000" and "₹45000" are accepted. Null is empty, undefined is not an amount.
export function amountOf(text:string){
 const clean=text.replace(/[₹,\s]/g,'')
 return !clean?null:/^\d{1,10}$/.test(clean)&&Number(clean)<=1e9?Number(clean):undefined
}
export const goodDate=(text:string)=>{const d=new Date(text+'T00:00:00Z');return /^20\d\d-\d\d-\d\d$/.test(text)&&!Number.isNaN(d.getTime())&&d.toISOString().startsWith(text)}
