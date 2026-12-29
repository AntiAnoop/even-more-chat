import {randomUUID} from 'node:crypto'
import {starter} from '../shared/crm.ts'
import {packOf} from '../shared/packs.ts'
import {people,type buildDemo} from './demo-core.ts'

// Only for `npm run demo` and the phone demo: a café for trying table orders (docs/DINE_IN.md), apart from the other workspaces.
export const cafeName='Test Café'
const menu:[string,number,string][]=[['Masala dosa',9000,'Crisp dosa, potato masala, chutneys.'],['Ghee roast',11000,'Extra crisp, roasted in ghee.'],['Steamed idli',5000,'Three idlis, coconut chutney.'],['Idli vada',7000,'Idlis, one vada, hot sambar.'],['Samosa',4000,'Two pieces, mint chutney.'],['Samosa chaat',8000,'Samosa, chole, curd, onion.'],['Paneer tikka',18000,'Char-grilled with peppers.'],['Pav bhaji',12000,'Buttered pav, spiced mash.'],['Veg biryani',16000,'Served with raita.'],['Filter coffee',3000,'Strong, in a steel tumbler.'],['Lime soda',6000,'Sweet, salted or both.']]
export async function showCafe({call}:Pick<Awaited<ReturnType<typeof buildDemo>>,'call'>){
 const {owner,agent}=people,pack=packOf('food')!
 const w=await call(owner,'start_business($1,$2,$3,$4,$5,$6,$7)',[cafeName,'food','Restaurant',JSON.stringify(starter(pack.name)),JSON.stringify(pack.fields),pack.starts,'Asia/Kolkata'])
 await call(agent,'join_workspace($1)',[await call(owner,'invite_agent($1,$2)',[w,agent])])
 const dishes=new Map<string,{id:string,price:number}>()
 for(const [name,price,about] of menu){const id=randomUUID();dishes.set(name,{id,price});await call(owner,"save_product($1,$2,null,$3,null,$4,$5,null,null,null,true,null,false,'veg')",[w,id,name,about,price])}
 await call(owner,'add_dine_tables($1,$2)',[w,['1','2','3','4','5','6','7','8']]);await call(owner,"save_dine_settings($1,null,5,'29ABCDE1234F1Z5')",[w])
 type Bill={id:string,version:number}
 const table=async(name:string)=>(await call<{tables:{id:string,name:string,bill:Bill|null}[]}>(owner,'table_floor($1)',[w])).tables.find(t=>t.name===name)!
 const order=async(at:string,items:[string,number][],note='')=>call(owner,'add_table_order($1,$2,$3,$4,$5,$6)',[w,(await table(at)).id,randomUUID(),JSON.stringify(items.map(([name,quantity])=>({product:dishes.get(name)!.id,quantity}))),note,items.reduce((sum,[name,n])=>sum+dishes.get(name)!.price*n,0)])
 const bill=async(at:string,step:string,how:string|null=null)=>{const {id,version}=(await table(at)).bill!;await call(owner,'move_table_bill($1,$2,$3,$4,$5)',[w,id,version,step,how])}
 // One table in each state, and five that are free. One bill is paid already.
 await order('3',[['Samosa',1],['Filter coffee',2]]);await bill('3','bill');await bill('3','paid','upi')
 await call(owner,'practice_table_order($1,$2,$3)',[w,(await table('2')).id,randomUUID()])
 await order('4',[['Masala dosa',2],['Filter coffee',2]],'Less spicy')
 await order('6',[['Paneer tikka',1],['Veg biryani',2],['Lime soda',2]]);await bill('6','bill')
 return w
}
