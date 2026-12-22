// Small CSV reader and writer: quotes, commas and line breaks inside cells.
export function parseCsv(text:string){
 const rows:string[][]=[]
 let row:string[]=[],cell='',quoted=false
 const input=text.replace(/^\uFEFF/,''),top=input.split(/[\r\n]/,1)[0]
 // Some spreadsheets separate cells with semicolons or tabs. The heading row decides.
 const mark=top.includes(',')?',':top.includes('\t')?'\t':top.includes(';')?';':','
 for(let i=0;i<input.length;i++){
   const c=input[i]
   if(quoted){
     if(c!=='"')cell+=c
     else if(input[i+1]==='"'){cell+='"';i++}
     else quoted=false
   }else if(c==='"'&&!cell)quoted=true
   else if(c===mark)row.push(cell),cell=''
   else if(c==='\n'||c==='\r'){
     if(c==='\r'&&input[i+1]==='\n')i++
     row.push(cell);rows.push(row);row=[];cell=''
   }else cell+=c
 }
 if(quoted)throw Error('A quoted cell is not closed')
 row.push(cell);rows.push(row)
 return rows.map(r=>r.map(c=>c.trim())).filter(r=>r.some(Boolean))
}
// Spreadsheets run cells that start like a formula, so those are neutralised.
const cell=(value:string)=>{
 const safe=/^[=+\-@\t\r]/.test(value)&&!/^\+\d{8,15}$/.test(value)&&!/^-?\d+(\.\d+)?$/.test(value)?"'"+value:value
 return /[",\r\n]/.test(safe)?'"'+safe.replace(/"/g,'""')+'"':safe
}
export const toCsv=(rows:string[][])=>rows.map(r=>r.map(cell).join(',')).join('\r\n')
