// Takes off the mark that the export puts before a cell that looks like a formula.
const plain=(cell:string)=>/^'\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/.test(cell)?cell.slice(1).trim():cell
// Small CSV reader and writer: quotes, commas and line breaks inside cells.
// at: the row number each row has in a spreadsheet. Empty rows are left out but still counted.
export function readCsv(text:string){
 const rows:string[][]=[]
 let row:string[]=[],cell='',quoted=false
 const input=text.replace(/^\uFEFF/,''),top=input.split(/[\r\n]/,1)[0].replace(/"[^"]*"/g,''),count=(c:string)=>top.split(c).length
 // Some spreadsheets separate cells with semicolons or tabs. The heading row decides.
 const mark=[',','\t',';'].reduce((best,c)=>count(c)>count(best)?c:best)
 for(let i=0;i<input.length;i++){
   const c=input[i]
   if(quoted){
     if(c!=='"')cell+=c
     else if(input[i+1]==='"'){cell+='"';i++}
     else quoted=false
   }else if(c==='"'&&!cell.trim()){quoted=true;cell=''}
   else if(c===mark)row.push(cell),cell=''
   else if(c==='\n'||c==='\r'){
     if(c==='\r'&&input[i+1]==='\n')i++
     row.push(cell);rows.push(row);row=[];cell=''
   }else cell+=c
 }
 if(quoted)throw Error('A quoted cell is not closed')
 row.push(cell);rows.push(row)
 const kept=rows.map((r,i)=>({cells:r.map(c=>plain(c.trim())),at:i+1})).filter(r=>r.cells.some(Boolean))
 return {rows:kept.map(r=>r.cells),at:kept.map(r=>r.at)}
}
export const parseCsv=(text:string)=>readCsv(text).rows
// Spreadsheets run cells that start like a formula, so those are neutralised.
// Also after spaces and as full-width signs. A cell with a separator of another country's spreadsheet is quoted, so it stays one cell.
const cell=(value:string)=>{
 const safe=/^\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20\t\r]/.test(value)&&!/^\+\d{8,15}$/.test(value)&&!/^-?\d+(\.\d+)?$/.test(value)?"'"+value:value
 return /[",;\t\r\n]/.test(safe)?'"'+safe.replace(/"/g,'""')+'"':safe
}
export const toCsv=(rows:string[][])=>rows.map(r=>r.map(cell).join(',')).join('\r\n')
