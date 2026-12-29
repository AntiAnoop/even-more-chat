import React from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {useLoad,type Session} from './data'
import {fill,say} from './say'
import {money,returnReasons} from './shop'
import {Body,Card,Heading,Muted,Notice,Row} from './ui'

export const salesTotals=z.object({orders:z.number(),counted:z.number(),sales:z.number(),discount:z.number(),refunds:z.number(),products:z.array(z.object({name:z.string(),pieces:z.number(),money:z.number()})),coupons:z.array(z.object({code:z.string(),orders:z.number(),given:z.number(),sales:z.number()})),reasons:z.array(z.object({reason:z.string(),returns:z.number()}))})
// Sales by product and by coupon, and why things came back (098_sales_report.sql).
export default function SalesReport({client,workspace,days,round}:Pick<Session,'client'|'workspace'> & {days:number,round:number}){
 const t=useLoad(async()=>salesTotals.parse((await client.rpc('sales_report',{workspace,days}).throwOnError()).data),[workspace,days,round].join(' ')),d=t.data
 const list=(title:string,rows:[string,string][])=>rows.length>0&&<View key={title} style={{gap:4,paddingTop:8}}><Body strong>{title}</Body>{rows.map(([name,value],i)=><Row between key={name+i}><View style={{flex:1}}><Body raw>{name}</Body></View><Body raw>{value}</Body></Row>)}</View>
 return <Card><Heading>Sales</Heading>{t.failed?<Notice>Could not load the sales report.</Notice>:!d?<Muted>Loading…</Muted>:!d.orders?<Muted>No orders in this period.</Muted>:<>
 {([['All orders',String(d.orders)],['Total sales',money(d.sales)],['Average order',money(d.counted?Math.round(d.sales/d.counted/100)*100:0)],['Discounts given',money(d.discount)],['Refunds on these sales',money(d.refunds)]] as const).map(([label,value])=><Row between key={label}><Body>{label}</Body><Body strong raw>{value}</Body></Row>)}
 {list('By product',d.products.map(p=>[p.name,p.pieces+' · '+money(p.money)]))}
 {list('By coupon',d.coupons.map(c=>[c.code,fill('* orders · * sales · * off',String(c.orders),money(c.sales),money(c.given))]))}
 {list('Why things came back',d.reasons.map(r=>[say(returnReasons.find(x=>x[0]===r.reason)?.[1]??r.reason),String(r.returns)]))}
 <Muted>Sales leave out cancelled orders and orders that came back completely. Product amounts are before discounts and delivery.</Muted></>}</Card>
}
