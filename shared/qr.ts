// QR codes without a package: byte mode, error level M, versions 1 to 12. Runs in the browser, on phones (Hermes) and in node.
// Per version: data bytes, check bytes per block, blocks, middle and last alignment centre.
const versions=[[16,10,1,0],[28,16,1,18],[44,26,1,22],[64,18,2,26],[86,24,2,30],[108,16,4,34],[124,18,4,22,38],[154,22,4,24,42],[182,22,5,26,46],[216,26,5,28,50],[254,30,5,30,54],[290,22,8,32,58]]
const utf8=(text:string)=>{const out:number[]=[]
 for(const ch of text){let c=ch.codePointAt(0)!;if(c>=0xd800&&c<0xe000)c=0xfffd
  if(c<0x80)out.push(c);else if(c<0x800)out.push(0xc0|c>>6,0x80|c&63);else if(c<0x10000)out.push(0xe0|c>>12,0x80|c>>6&63,0x80|c&63);else out.push(0xf0|c>>18,0x80|c>>12&63,0x80|c>>6&63,0x80|c&63)}
 return out}
const times=(a:number,b:number)=>{let r=0;for(let i=7;i>=0;i--){r=r<<1^(r>>7)*0x11d;r^=(b>>i&1)*a}return r}
const checkBytes=(data:number[],count:number)=>{
 const by:number[]=Array(count).fill(0);by[count-1]=1
 for(let i=0,root=1;i<count;i++,root=times(root,2))for(let j=0;j<count;j++){by[j]=times(by[j]!,root);if(j+1<count)by[j]!^=by[j+1]!}
 const rest:number[]=Array(count).fill(0)
 for(const b of data){const f=b^rest.shift()!;rest.push(0);for(let i=0;i<count;i++)rest[i]!^=times(by[i]!,f)}
 return rest}
const masks:((x:number,y:number)=>boolean)[]=[(x,y)=>(x+y)%2===0,(_,y)=>y%2===0,x=>x%3===0,(x,y)=>(x+y)%3===0,(x,y)=>(Math.floor(x/3)+Math.floor(y/2))%2===0,(x,y)=>x*y%2+x*y%3===0,(x,y)=>(x*y%2+x*y%3)%2===0,(x,y)=>((x+y)%2+x*y%3)%2===0]
const penalty=(m:boolean[][])=>{const n=m.length;let score=0,dark=0
 const lines=m.map(r=>r.map(Number).join(''));for(let x=0;x<n;x++)lines.push(m.map(r=>+r[x]!).join(''))
 for(const line of lines){for(const run of line.match(/0{5,}|1{5,}/g)??[])score+=run.length-2
  const wide=`0000${line}0000`;for(const p of ['00001011101','10111010000'])for(let i=wide.indexOf(p);i>=0;i=wide.indexOf(p,i+1))score+=40}
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){const c=m[y]![x]!;if(c)dark++;if(x&&y&&c===m[y-1]![x]&&c===m[y]![x-1]&&c===m[y-1]![x-1])score+=3}
 return score+Math.floor(Math.abs(dark*20-n*n*10)/(n*n))*10}

export function qr(text:string):boolean[][]{
 const bytes=utf8(text),at=versions.findIndex((v,i)=>bytes.length+(i<9?2:3)<=v[0]!)
 if(at<0)throw new Error('This text is too long for a QR code')
 const [room,check,blocks,...centres]=versions[at]! as [number,number,number,...number[]],version=at+1,n=17+4*version
 const bits:number[]=[],put=(value:number,length:number)=>{for(let i=length-1;i>=0;i--)bits.push(value>>i&1)}
 put(4,4);put(bytes.length,version<10?8:16);for(const b of bytes)put(b,8);put(0,4)
 const data:number[]=[];for(let i=0;i<bits.length;i+=8)data.push(parseInt(bits.slice(i,i+8).join(''),2))
 for(let pad=0xec;data.length<room;pad^=0xec^0x11)data.push(pad)
 // Shorter blocks come first; bytes are then taken from each block in turn.
 const short=Math.floor(room/blocks),shorts=blocks-room%blocks,parts:number[][]=[];for(let i=0,from=0;i<blocks;i++){const to=from+short+(i<shorts?0:1);parts.push(data.slice(from,to));from=to}
 const checks=parts.map(p=>checkBytes(p,check)),all:number[]=[]
 for(let i=0;i<=short;i++)for(const p of parts)if(i<p.length)all.push(p[i]!)
 for(let i=0;i<check;i++)for(const c of checks)all.push(c[i]!)
 const grid:boolean[][]=Array.from({length:n},()=>Array(n).fill(false)),fixed:boolean[][]=Array.from({length:n},()=>Array(n).fill(false))
 const set=(x:number,y:number,dark:boolean)=>{if(x>=0&&y>=0&&x<n&&y<n){grid[y]![x]=dark;fixed[y]![x]=true}}
 for(let i=0;i<n;i++){set(6,i,i%2===0);set(i,6,i%2===0)}
 for(const [cx,cy] of [[3,3],[n-4,3],[3,n-4]] as const)for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){const d=Math.max(Math.abs(dx),Math.abs(dy));set(cx+dx,cy+dy,d!==2&&d!==4)}
 const spots=version>1?[6,...centres]:[],last=n-7
 for(const cx of spots)for(const cy of spots)if(!(cx===6&&cy===6||cx===6&&cy===last||cx===last&&cy===6))for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)set(cx+dx,cy+dy,Math.max(Math.abs(dx),Math.abs(dy))!==1)
 if(version>6){let rest=version;for(let i=0;i<12;i++)rest=rest<<1^(rest>>11)*0x1f25
  const word=version<<12|rest;for(let i=0;i<18;i++){const a=n-11+i%3,b=Math.floor(i/3),dark=(word>>i&1)===1;set(a,b,dark);set(b,a,dark)}}
 // Level M is 00, so only the mask number is in the format word.
 const format=(mask:number)=>{let rest=mask;for(let i=0;i<10;i++)rest=rest<<1^(rest>>9)*0x537
  const word=(mask<<10|rest)^0x5412,bit=(i:number)=>(word>>i&1)===1
  for(let i=0;i<6;i++)set(8,i,bit(i));set(8,7,bit(6));set(8,8,bit(7));set(7,8,bit(8));for(let i=9;i<15;i++)set(14-i,8,bit(i))
  for(let i=0;i<8;i++)set(n-1-i,8,bit(i));for(let i=8;i<15;i++)set(8,n-15+i,bit(i));set(8,n-8,true)}
 format(0)
 let k=0;for(let right=n-1;right>0;right-=2){if(right===6)right=5
  for(let step=0;step<n;step++)for(const x of [right,right-1]){const y=(right+1&2)===0?n-1-step:step;if(!fixed[y]![x]&&k<all.length*8){grid[y]![x]=(all[k>>3]!>>7-(k&7)&1)===1;k++}}}
 let best:boolean[][]=[],least=Infinity
 masks.forEach((mask,i)=>{format(i);const tried=grid.map((row,y)=>row.map((c,x)=>c!==(!fixed[y]![x]&&mask(x,y)))),score=penalty(tried);if(score<least){least=score;best=tried}})
 return best}

// Seven rows of five dots, only the letters of PRACTICE ONLY.
const letters:Record<string,number[]>={' ':[0,0,0,0,0,0,0],A:[14,17,17,31,17,17,17],C:[14,17,16,16,16,17,14],E:[31,16,16,30,16,16,31],I:[14,4,4,4,4,4,14],L:[16,16,16,16,16,16,31],N:[17,25,25,21,19,19,17],O:[14,17,17,17,17,17,14],P:[30,17,17,30,16,16,16],R:[30,17,17,30,20,18,17],T:[31,4,4,4,4,4,4],Y:[17,17,10,4,4,4,4]}
const word32=(v:number)=>[v>>>24,v>>>16&255,v>>>8&255,v&255]
const crcTable=Array.from({length:256},(_,i)=>{let c=i;for(let k=0;k<8;k++)c=c&1?c>>>1^0xedb88320:c>>>1;return c})
const chunk=(name:string,data:number[])=>{const body=[...name].map(c=>c.charCodeAt(0)).concat(data);let c=-1;for(const b of body)c=c>>>8^crcTable[(c^b)&255]!;return word32(data.length).concat(body,word32(~c))}
const abc='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const base64=(b:number[])=>{const out:string[]=[];for(let i=0;i<b.length;i+=3){const v=b[i]!<<16|(b[i+1]??0)<<8|(b[i+2]??0);out.push(abc[v>>18]!+abc[v>>12&63]!+(i+1<b.length?abc[v>>6&63]!:'=')+(i+2<b.length?abc[v&63]!:'='))}return out.join('')}

export function qrPicture(text:string,banner:string):string{
 const code=qr(text),quiet=4,wide=code.length+2*quiet,rows:number[][]=[],blank:number[]=Array(wide).fill(255)
 // One module is 8 pixels, which at one bit a pixel is exactly one byte.
 const add=(row:number[],times:number)=>{for(let i=0;i<times;i++)rows.push(row)}
 const edge:number[]=Array(quiet).fill(255)
 add(blank,quiet*8);for(const line of code)add([...edge,...line.map(d=>d?0:255),...edge],8);add(blank,quiet*8)
 const words=banner.trim().toUpperCase().split(/\s+/).filter(Boolean)
 for(const c of words.join(''))if(!letters[c])throw new Error(`The banner cannot show "${c}"`)
 if(words.length){
  const fits=(lines:string[])=>Math.floor((wide*8-32)/(6*Math.max(...lines.map(l=>l.length))-1))
  // A small code is too narrow for one readable line.
  const one=[words.join(' ')],lines=fits(one)<4?words:one,dot=Math.min(fits(lines),8)
  if(dot<2)throw new Error('The banner is too long')
  for(const l of lines){const left=Math.floor((wide*8-dot*(6*l.length-1))/2)
   for(let r=0;r<7;r++){const row=blank.slice();[...l].forEach((c,i)=>{for(let d=0;d<5;d++)if(letters[c]![r]!>>4-d&1)for(let p=0;p<dot;p++){const x=left+(i*6+d)*dot+p;row[x>>3]!&=~(128>>(x&7))}});add(row,dot)}
   add(blank,dot*2)}
  add(blank,16)}
 const raw:number[]=[];for(const row of rows){raw.push(0);for(const b of row)raw.push(b)}
 let a=1,b=0;for(const v of raw){a=(a+v)%65521;b=(b+a)%65521}
 const packed=[0x78,1];for(let i=0;i<raw.length;i+=65535){const part=raw.slice(i,i+65535),n=part.length;packed.push(i+n>=raw.length?1:0,n&255,n>>8,~n&255,~n>>8&255);for(const v of part)packed.push(v)}
 return base64([137,80,78,71,13,10,26,10].concat(chunk('IHDR',[...word32(wide*8),...word32(rows.length),1,0,0,0,0]),chunk('IDAT',packed.concat(b>>8,b&255,a>>8,a&255)),chunk('IEND',[])))}
