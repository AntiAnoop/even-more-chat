import {randomUUID} from 'node:crypto'
import {people,type buildDemo} from './demo-core.ts'

// A small picture in four colours, made here byte by byte, so nothing is downloaded and it also works inside a phone.
type Paint=(x:number,y:number)=>0|1|2|3
export function drawn(colors:string[],paint:Paint,wide=104,high=80){
 const row=wide/4,raw=new Uint8Array(high*(row+1))
 for(let y=0;y<high;y++)for(let x=0;x<wide;x++)raw[y*(row+1)+1+(x>>2)]|=paint(x,y)<<(6-2*(x&3))
 const number=(n:number)=>[n>>>24,n>>>16&255,n>>>8&255,n&255]
 const crc=(b:number[])=>{let c=-1;for(const x of b){c^=x;for(let i=0;i<8;i++)c=c&1?c>>>1^0xedb88320:c>>>1}return ~c>>>0}
 const part=(name:string,data:number[])=>{const body=[...[...name].map(c=>c.charCodeAt(0)),...data];return [...number(data.length),...body,...number(crc(body))]}
 let a=1,b=0;for(const x of raw){a=(a+x)%65521;b=(b+a)%65521}
 // One block without compression: the picture is tiny anyway.
 const size=raw.length,packed=[0x78,1,1,size&255,size>>8,~size&255,~size>>8&255,...raw,b>>8,b&255,a>>8,a&255]
 const bytes=[137,80,78,71,13,10,26,10,...part('IHDR',[...number(wide),...number(high),2,3,0,0,0]),...part('PLTE',colors.flatMap(c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)))),...part('IDAT',packed),...part('IEND',[])]
 return btoa(String.fromCharCode(...bytes))
}
const within=(x:number,y:number,l:number,t:number,r:number,b:number)=>x>=l&&x<r&&y>=t&&y<b
const kit=()=>drawn(['#e8f1ec','#1b8755','#ffffff','#0f5a38'],(x,y)=>within(x,y,30,10,74,70)?within(x,y,38,20,66,24)||within(x,y,38,29,60,31)||within(x,y,38,35,62,37)?2:x<34?3:1:0)
const hoodie=()=>drawn(['#eef0f6','#3f51a3','#2c3a7a','#ffffff'],(x,y)=>(x-52)**2+(y-20)**2<64?2:within(x,y,34,20,70,70)?within(x,y,42,48,62,60)?2:(x===49||x===55)&&y<40&&y>27?3:1:y>=22&&y<62&&(Math.abs(x-52)<30-(62-y)/8)&&Math.abs(x-52)>=18?1:0)
const books=()=>drawn(['#fbf1e4','#c4532d','#e9a23b','#ffffff'],(x,y)=>within(x,y,24,14,56,64)?x<28?3:1:within(x,y,46,22,80,70)?x<50?3:2:0)
const bottle=()=>drawn(['#e6f4f7','#028377','#0b5f57','#ffffff'],(x,y)=>within(x,y,46,8,58,16)?2:within(x,y,40,18,64,72)?within(x,y,40,36,64,50)?3:1:0)

// Made-up data for `npm run demo`: five products, three orders and a cart somebody left.
export async function showShop(demo:Awaited<ReturnType<typeof buildDemo>>){
 const {db,call,workspace:w}=demo,{owner,agent}=people,ids:string[]=[]
 const lead=async(name:string)=>(await db.query<{id:string,phone:string}>('select id,phone from public.leads where tenant_id=$1 and name=$2',[w,name])).rows[0]
 const goods:[string,string,string,number,number|null,number|null,boolean,string|null][]=[
  ['Prospectus kit','KIT-01','The printed prospectus, the form and a list of dates, in one folder.',49900,null,40,true,kit()],['Campus hoodie','HD-01','Warm cotton hoodie. Sizes S to XL, tell us yours.',129900,99900,3,true,hoodie()],
  ['Notebook set','NB-03','Three ruled notebooks of 200 pages.',34950,null,null,true,books()],['Steel bottle','BT-01','Keeps water cold for a day. 750 ml.',59900,null,0,true,bottle()],['Exam guide 2027','GD-27','Goes on sale in March.',25000,null,100,false,null]]
 for(const [name,code,about,price,sale,stock,shown,photo] of goods){const id=randomUUID();ids.push(id);await call(owner,'save_product($1,$2,null,$3,$4,$5,$6,$7,$8,$9,$10,$11,false)',[w,id,name,code,about,price,sale,stock,shown?'https://example.com/shop/'+code.toLowerCase():null,shown,photo])}
 const buy=async(name:string,items:[number,number][],delivery:number,agreed:number,address:string,moves:string[],paid:string|null)=>{
   const id=randomUUID();await call(agent,'save_order($1,$2,$3,null,$4,$5,0,$6,$7,$8)',[w,(await lead(name)).id,id,JSON.stringify(items.map(([n,quantity])=>({product:ids[n],quantity}))),delivery,address,'',agreed])
   let version=0;if(paid)await call(agent,'mark_order_paid($1,$2,$3,$4)',[w,id,version++,paid])
   for(const to of moves)await call(agent,'move_order($1,$2,$3,$4,true)',[w,id,version++,to])
   return {id,version}
 }
 const first=await buy('Arjun Example',[[0,1]],4900,54800,'12 Example Road, Pune 411001',['confirmed','packed','shipped'],'paid')
 await call(agent,'save_delivery($1,$2,$3,$4,$5,$6,$7)',[w,first.id,first.version,'12 Example Road, Pune 411001','','Example Couriers','https://example.com/track/1001'])
 await buy('Mira Example',[[2,2],[0,1]],0,119800,'4 Sample Lane, Pune 411004',['confirmed'],'cod');await buy('Sana Example',[[1,1]],4900,104800,'',[],null)
 const sana=await lead('Sana Example')
 await db.query("select crm_fake.receive_cart($1,'demo-cart','Sana Example',$2,clock_timestamp()-interval '3 hours',$3,'https://example.com/cart/demo')",[w,sana.phone,JSON.stringify([{name:'Notebook set',code:'NB-03',quantity:2,price:34950},{name:'Prospectus kit',code:'KIT-01',quantity:1,price:49900}])])
 await db.query('select crm_fake.cart_events()')
}
