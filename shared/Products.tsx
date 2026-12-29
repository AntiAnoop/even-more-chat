import React,{useRef,useState} from 'react'
import {Image,View} from 'react-native'
import {Photo,ProductLine,useTyped,type Shop} from './Order'
import Collections,{Asks,SoldOut,useShelf} from './Collections'
import Extras from './Extras'
import ProductChoices from './ProductChoices'
import ProductImport from './ProductImport'
import {Chips,Told,chipSize,useBar} from './Shell'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {TOO_BIG,pickFile} from './files'
import {useUnsaved} from './leave'
import {cleanBase64} from './picture'
import {fill,say} from './say'
import {goodSite,money,paiseOf,products,typed,wholeOf,type Product} from './shop'
import {useLayout} from './layout'
import {foodMarks} from './table'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Row,Search,Switch,Tap,color} from './ui'

const kinds=[['','All'],['in_stock','In stock'],['low','Running low'],['out','Out of stock'],['hidden','Hidden']] as const
export default function Products({client,workspace,role,denied}:Session & {denied:()=>void}){
 const editor=role==='owner'||role==='manager',{food}=useLayout()
 const {busy,problem,act}=useAction(denied),{text,type,search}=useTyped()
 const [kind,filter]=useState(''),[offset,skip]=useState(0),[open,show]=useState<{id:string,product?:Product}|null>(null),[importing,bring]=useState(false),[grouping,group]=useState(false),shelf=useShelf({client,workspace}),[sorting,sort]=useState<Product|null>(null),[adding,extra]=useState<Product|null>(null)
 const asked=[search,kind,offset].join('|')
 const list=useLoad(async()=>products.parse((await client.rpc('list_products',{workspace,search,kind,skip:offset}).throwOnError()).data),workspace+asked)
 const send=async(fn:string,args:Record<string,unknown>)=>{const done=await act(async()=>{await client.rpc(fn,{workspace,...args}).throwOnError()},{same:'Another product already has this code. Use a different code.'});list.reload();return done}
 useBar(open||importing||sorting||adding||grouping?{}:{refresh:()=>{list.reload();shelf.reload()},refreshLabel:'Refresh Products'})
 if(importing)return <ProductImport client={client} workspace={workspace} denied={denied} close={()=>{bring(false);list.reload()}}/>
 if(grouping&&editor)return <Collections client={client} workspace={workspace} denied={denied} close={()=>{group(false);filter('');skip(0);shelf.reload()}}/>
 if(adding&&editor)return <Extras client={client} workspace={workspace} p={adding} denied={denied} close={()=>{extra(null);shelf.reload()}}/>
 if(sorting&&editor)return <ProductChoices client={client} workspace={workspace} p={sorting} denied={denied} close={()=>{sort(null);show(null);list.reload()}}/>
 if(open&&editor)return <>{open.product&&<SoldOut client={client} workspace={workspace} product={open.product.id} denied={denied} changed={()=>{shelf.reload();list.reload()}}/>}<Editor extras={()=>extra(open.product!)} sort={()=>sort(open.product!)} key={open.id} client={client} workspace={workspace} id={open.id} start={open.product} busy={busy} problem={problem} close={()=>show(null)} save={async v=>{if(await send('save_product',v))show(null)}} remove={async p=>{if(await send('remove_product',{product:p.id,expected:p.version}))show(null)}}/></>
 if(open?.product)return <><Look client={client} workspace={workspace} p={open.product} close={()=>show(null)}/><SoldOut client={client} workspace={workspace} product={open.product.id} denied={denied} changed={()=>{shelf.reload();list.reload()}}/></>
 return <>{editor&&<Row><Tap tone="primary" label={food?'New dish':'New product'} press={()=>show({id:requestId()})}/><Tap label="Import from a file" press={()=>bring(true)}/><Tap label="Collections" press={()=>group(true)}/></Row>}
 <Muted>{editor?'Shown products can be sent in chats and put in orders. Hidden ones only your team sees.':'Send a product from a chat, with the plus button.'}</Muted>
 {!!problem&&<Told>{problem}</Told>}
 <Asks client={client} workspace={workspace} denied={denied} asks={shelf.data?.asks??[]} changed={shelf.reload}/>
 <Card style={{padding:6,borderRadius:26}}><Search label="Search products" placeholder="Name or code" maxLength={60} value={text} onChangeText={v=>{type(v);skip(0)}}/></Card>
 <View style={{marginHorizontal:-16}}><Chips>{kinds.map(([id,label])=><Tap key={id} style={chipSize} label={label} hint={'Show products: '+say(label)} selected={kind===id} press={()=>{filter(id);skip(0)}}/>)}{shelf.data?.collections.map(c=><Tap raw key={c.id} style={chipSize} label={c.name} hint={fill('Show products: *',c.name)} selected={kind==='in:'+c.id} press={()=>{filter('in:'+c.id);skip(0)}}/>)}</Chips></View>
 {list.failed?<><Notice>Could not load products.</Notice><Row><Tap label="Try again" hint="Load products again" press={list.reload}/></Row></>:!list.data?<Muted>Loading…</Muted>:<>
 {!list.data.length?<Empty icon="bag" title={search||kind?'No matching products':food?'No dishes yet':'No products yet'} help={search||kind?undefined:editor?food?'Add what you serve, with a price and a photo.':'Add what you sell, or import a list from a file.':'An owner or manager adds them.'}/>:
 <Card>{list.data.slice(0,20).map((p,i)=><View key={p.id} style={i?{borderTopWidth:1,borderColor:color.line,paddingTop:12}:undefined}><ProductLine client={client} workspace={workspace} p={p} gone={shelf.data?.sold_out.includes(p.id)}><Tap tone="quiet" label={editor?'Edit':'Open'} hint={(editor?'Edit ':'Open product ')+p.name} disabled={busy} press={()=>show({id:p.id,product:p})}/></ProductLine></View>)}</Card>}
 {(offset>0||list.data.length>20)&&<Row between>{offset>0?<Tap label="Previous" press={()=>skip(offset-20)}/>:<View/>}{list.data.length>20&&<Tap label="Next" press={()=>skip(offset+20)}/>}</Row>}</>}</>
}
function Look({client,workspace,p,close}:Shop & {p:Product,close:()=>void}){
 useBar({title:'Product',back:close,backLabel:'Back to Products'})
 return <Card><ProductLine client={client} workspace={workspace} p={p}/>{!!p.description&&<Body raw>{p.description}</Body>}{!!p.link&&<Muted raw>{p.link}</Muted>}</Card>
}
type Shot={type:string,data:string}|null|undefined
function Editor({client,workspace,id,start,busy,problem,close,save,remove,sort,extras}:Shop & {sort:()=>void,extras:()=>void,id:string,start?:Product,busy:boolean,problem:string,close:()=>void,save:(v:Record<string,unknown>)=>Promise<void>,remove:(p:Product)=>Promise<void>}){
 const [name,call]=useState(start?.name??''),[code,mark]=useState(start?.code??''),[about,write]=useState(start?.description??''),[price,cost]=useState(typed(start?.price??null)),[sale,cut]=useState(typed(start?.sale??null))
 const [counted,count]=useState(start?start.stock!==null:false),[stock,have]=useState(start?.stock?.toString()??''),[link,site]=useState(start?.link??''),[shown,put]=useState(start?.shown??true)
 // undefined: the picture stays as it is. null: it is taken away.
 const [photo,shoot]=useState<Shot>(undefined),[note,tell]=useState(''),[asking,ask]=useState(false),{food,trade}=useLayout(),[mark2,veg]=useState(start?.food??''),[pack,wrap]=useState(start?.pack??''),[least,atLeast]=useState(start?.minimum?.toString()??''),[steps,step]=useState(start?.tiers.map(t=>({from:String(t.from),price:typed(t.price)}))??[])
 const now=JSON.stringify([pack,least,steps,mark2,name,code,about,price,sale,counted,stock,link,shown,photo?photo.data.length:photo]),first=useRef(now).current
 useUnsaved(now!==first)
 const p=paiseOf(price),s=paiseOf(sale),n=counted?wholeOf(stock,1000000):null,good=goodSite(link.trim(),500)
 const tooHigh=!!p&&p>1e9||!!s&&s>1e9,wrongPrice=p===undefined||p!==null&&p>1e9,wrongSale=s===undefined||s!==null&&!wrongPrice&&p!==null&&s>=p!,tiers=steps.map(t=>({from:wholeOf(t.from,99999),price:paiseOf(t.price)})),few=wholeOf(least,99999),wrongSteps=trade&&(few===undefined||few===0||tiers.some((t,i)=>!t.from||t.price==null||t.from<=(i?tiers[i-1].from??0:1)||t.price>=(i?tiers[i-1].price??0:s??p??0))),ok=!wrongSteps&&!!name.trim()&&p!==null&&!wrongPrice&&!wrongSale&&good&&(!counted||typeof n==='number')
 useBar({title:food?start?'Edit dish':'New dish':start?'Edit product':'New product',back:close,backLabel:'Back to Products',locked:busy})
 const choose=async()=>{
   tell('')
   try{
     const file=await pickFile('image',1024*1024);if(!file)return
     if(!/^(\/9j\/|iVBORw0KGgo)/.test(file.data))throw Error('type')
     // Place, time and camera are taken out of photos before they leave this device.
     shoot({type:file.data.startsWith('/9j/')?'image/jpeg':'image/png',data:cleanBase64(file.data)})
   }catch(error){tell(error instanceof Error&&error.message===TOO_BIG?'This file is larger than 1 MB. Choose a smaller one.':'Use a JPEG or PNG picture. This one may be damaged.')}
 }
 const has=photo!==undefined?!!photo:!!start?.photo
 return <>{!!problem&&<Told>{problem}</Told>}
 <Card><Field label={food?'Dish name':'Product name'} maxLength={100} editable={!busy} value={name} onChangeText={call}/>
 <View style={{flexDirection:'row',gap:12}}><View style={{flex:1}}><Field label="Price" placeholder="₹1,299" keyboardType="decimal-pad" maxLength={16} editable={!busy} value={price} onChangeText={cost}/></View><View style={{flex:1}}><Field label="Sale price (optional)" keyboardType="decimal-pad" maxLength={16} editable={!busy} value={sale} onChangeText={cut}/></View></View>
 {food&&<><Body strong>Is it veg?</Body><Row>{[...foodMarks,['','Not marked','warn'] as const].map(([id,label])=><Tap key={id} label={label} selected={mark2===id} disabled={busy} press={()=>veg(id)}/>)}</Row></>}
 {tooHigh?<Muted raw>{fill('The highest price is *.',money(1e9))}</Muted>:wrongPrice||s===undefined?<Muted>Enter an amount in rupees, for example 1299 or 1299.50.</Muted>:wrongSale?<Muted>The sale price must be lower than the price.</Muted>:p!==null&&s!==null&&<Muted raw>{fill('Customers see * instead of *.',money(s!),money(p!))}</Muted>}
 {trade&&<View style={{gap:10}}><Body strong>Pack and price by quantity</Body><Field label="Pack (optional)" placeholder="Box of 24" maxLength={40} editable={!busy} value={pack} onChangeText={wrap}/><Field label="Smallest order (pieces, optional)" keyboardType="number-pad" maxLength={5} editable={!busy} value={least} onChangeText={atLeast}/>
 {steps.map((t,i)=><View key={i} style={{gap:8}}><View style={{flexDirection:'row',gap:12}}><View style={{flex:1}}><Field label={fill('From how many, step *',String(i+1))} keyboardType="number-pad" maxLength={5} editable={!busy} value={t.from} onChangeText={from=>step(steps.map((x,j)=>j===i?{...x,from}:x))}/></View><View style={{flex:1}}><Field label={fill('Price of one, step *',String(i+1))} keyboardType="decimal-pad" maxLength={13} editable={!busy} value={t.price} onChangeText={v=>step(steps.map((x,j)=>j===i?{...x,price:v}:x))}/></View></View><Row><Tap tone="quiet" label="Remove" hint={fill('Remove step *',String(i+1))} disabled={busy} press={()=>step(steps.filter((_,j)=>j!==i))}/></Row></View>)}
 {wrongSteps&&<Muted>Each step needs more pieces and a lower price than the one before.</Muted>}{steps.length<5&&<Row><Tap label="Add a lower price for more" disabled={busy} press={()=>step([...steps,{from:'',price:''}])}/></Row>}</View>}
 {start?.choices?<Muted>Each size and colour has its own stock.</Muted>:<Switch label="Count the stock" help="Confirming an order takes items out. Leave it off if you always have enough." on={counted} set={count} disabled={busy}/>}
 {counted&&<><Field label="How many you have" keyboardType="numeric" maxLength={9} editable={!busy} value={stock} onChangeText={have}/>{typeof n!=='number'&&<Muted>{n===null?'Write how many you have, or turn off counting.':'Write a whole number, up to 1000000.'}</Muted>}</>}
 <Field label="Code (optional)" placeholder="HD-01" autoCapitalize="none" maxLength={40} editable={!busy} value={code} onChangeText={mark}/><Muted>Your own short code. A file import finds the product by it.</Muted>
 <Field label="Description (optional)" multiline maxLength={1000} editable={!busy} value={about} onChangeText={write} style={{minHeight:96,textAlignVertical:'top'}}/>
 <Field label="Link (optional)" placeholder="https://" autoCapitalize="none" keyboardType="url" maxLength={500} editable={!busy} value={link} onChangeText={site}/>{!good&&<Muted>The link must start with https://.</Muted>}
 <Switch label="Shown" help="Turn this off to keep it for later." on={shown} set={put} disabled={busy}/></Card>
 <Card><Heading>Sizes and colours</Heading><Muted>{!start?'Save the product first, then open it again to add sizes and colours.':now!==first?'Save your changes first.':food?'For half and full plates, or small and large. Each can have its own price and stock.':'For clothes, shoes and anything that comes in more than one kind. Each has its own stock.'}</Muted>{start&&<Row><Tap label={start.choices?'Change sizes and colours':'Add sizes and colours'} disabled={busy||now!==first} press={sort}/></Row>}</Card>
 {start&&<Card><Heading>Extras</Heading><Muted>{now!==first?'Save your changes first.':'Such as extra cheese, less spicy or gift wrap. Your team picks them in an order.'}</Muted><Row><Tap label="Add or change extras" disabled={busy||now!==first} press={extras}/></Row></Card>}
 <Card><Heading>Picture</Heading>{has&&<View style={{width:240,maxWidth:'100%'}}>{photo?<Image source={{uri:`data:${photo.type};base64,${photo.data}`}} accessible accessibilityLabel={say('Chosen picture')} resizeMode="cover" style={{width:'100%',aspectRatio:1.3,borderRadius:8,backgroundColor:color.soft}}/>:
 <Photo client={client} fn="product_photo" args={{workspace,product:id}} of={start!.photo!} label={fill('Picture of *',start!.name)}/>}</View>}
 <Muted>A JPEG or PNG. Large photos are made smaller.</Muted>{!!note&&<Notice>{note}</Notice>}
 <Row><Tap label={has?'Choose another picture':'Choose a picture'} disabled={busy} press={()=>void choose()}/>{has&&<Tap tone="quiet" label="Remove picture" disabled={busy} press={()=>shoot(start?.photo?null:undefined)}/>}</Row></Card>
 <Row><Tap tone="primary" label={food?'Save dish':'Save product'} disabled={busy||!ok} press={()=>void save({product:id,expected:start?.version??null,product_name:name.trim(),code:code.trim()||null,about:about.trim(),price:p,sale:s,stock:n,link:link.trim()||null,shown,photo:photo?.data??null,clear_photo:photo===null,...(food?{food:mark2||null}:{}),...(trade?{trade:{pack:pack.trim(),minimum:few,tiers}}:{})})}/>{start&&!asking&&<Tap tone="quiet" label="Remove product" disabled={busy} press={()=>ask(true)}/>}</Row>
 {asking&&start&&<Card><Body>Remove this product? Orders that have it stay as they are.</Body><Row><Tap tone="danger" label="Yes, remove product" disabled={busy} press={()=>void remove(start)}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></Card>}</>
}
