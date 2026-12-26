import React from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {useLoad,type Session} from './data'
import {fill} from './say'
import {money} from './shop'
import {Body,Card,Heading,Muted,Notice} from './ui'

const sums=z.object({orders:z.number(),sold:z.number(),owed:z.number()}),named=sums.extend({name:z.string().nullable()}),report=z.object({others:sums,areas:z.array(named),dealers:z.array(named.extend({name:z.string(),area:z.string().nullable()}))})
export default function DealerReport({client,workspace,days,round}:Pick<Session,'client'|'workspace'> & {days:number,round:number}){
 const t=useLoad(async()=>report.parse((await client.rpc('dealer_report',{workspace,days}).throwOnError()).data),[workspace,days,round].join(' ')),d=t.data
 const line=(key:string,name:string,x:z.infer<typeof sums>)=><View key={key} style={{gap:2,paddingTop:6}}><Body raw>{name}</Body><Muted raw>{[fill('Orders: *, *',String(x.orders),money(x.sold)),x.owed>0&&fill('Overdue *',money(x.owed))].filter(Boolean).join(' · ')}</Muted></View>
 return <Card><Heading>Sales and overdue money by dealer</Heading>{t.failed?<Notice>Could not load the dealer report.</Notice>:!d?<Muted>Loading…</Muted>:!d.dealers.length&&!d.others.orders&&!d.others.owed?<Muted>No orders in this time, and nothing is overdue.</Muted>:<>
 {d.dealers.map((x,i)=>line('d'+i,[x.name,x.area].filter(Boolean).join(' · '),x))}{(d.others.orders>0||d.others.owed>0)&&line('o',fill('People without a company'),d.others)}
 {!!d.areas.length&&<View style={{gap:4,paddingTop:10}}><Body strong>By area</Body>{d.areas.map((x,i)=>line('a'+i,x.name??fill('No area written'),x))}</View>}<Muted>Overdue is what is late today. Orders are from the days chosen above.</Muted></>}</Card>
}
