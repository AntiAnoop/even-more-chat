import React,{useEffect,useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {From,Quote} from './ChatAssist'
import {askAssistant,sources,why,type Found} from './assist'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {TOO_BIG,pickFile} from './files'
import {leaving,useUnsaved} from './leave'
import {Told,useBar} from './Shell'
import {Body,Card,Choice,Empty,Field,Heading,Muted,Notice,Pill,Row,Search,Tap,when} from './ui'
import {fill,say} from './say'

const brand=z.object({name:z.string(),about:z.string(),tone:z.enum(['friendly','formal','short']),languages:z.array(z.string()),always:z.array(z.string()),never:z.array(z.string())})
const entry=z.object({id:z.uuid(),kind:z.enum(['answer','fact','document']),title:z.string(),preview:z.string(),on:z.boolean(),version:z.number(),state:z.enum(['ready','waiting','failed']),problem:z.string().nullable(),cut:z.boolean(),pages:z.number().nullable(),format:z.string(),held:z.number()})
const setup=z.object({person:z.uuid().nullable(),cap:z.number(),hours:z.enum(['any','open','closed']),opens:z.number(),closes:z.number(),notice:z.string().nullable()})
const overview=z.object({mode:z.enum(['off','suggest','answer']),version:z.number(),brand,brand_version:z.number(),name:z.string(),keep_days:z.number(),setup,answers:z.boolean(),person_ok:z.boolean(),people:z.array(z.object({id:z.uuid(),name:z.string()})),size:z.number(),entries:z.array(entry)})
const activity=z.object({answered:z.number(),handed:z.number(),suggested:z.number(),used:z.number(),edited:z.number(),tokens:z.number(),questions:z.array(z.object({id:z.uuid(),question:z.string(),n:z.number()})),
 recent:z.array(z.object({id:z.uuid(),kind:z.enum(['suggest','reply']),state:z.enum(['done','handed','dropped','failed']),reason:z.string().nullable(),question:z.string().nullable(),answer:z.string().nullable(),sources,at:z.string(),name:z.string().nullable(),used:z.boolean(),edited:z.boolean().nullable()}))})
type Page=z.infer<typeof overview>
type Entry=z.infer<typeof entry>
type Setup=z.infer<typeof setup>
type Mode=Page['mode']
// What the form starts with. from: the question it answers, which then leaves the list.
// theirs: what somebody else saved while this was being written. 'gone': they removed it.
type Draft={id:string,version:number|null,kind:Entry['kind'],title:string,body:string,from?:string,theirs?:{title:string,body:string}|'gone'}
type Open={what:'setup',mode:Mode}|{what:'brand',theirs?:boolean}|{what:'entry',draft:Draft}|null
const names:Record<Mode,string>={off:'Off',suggest:'Only suggest',answer:'Answer by itself'}
const helps:Record<Mode,string>={off:'The assistant does nothing. What you taught it stays here.',suggest:'Your team can ask for a suggestion in a chat. Nothing is sent until someone presses send.',answer:'It answers new messages from what you taught it, and hands everything else to a person.'}
const kinds:Record<Entry['kind'],string>={answer:'Question and answer',fact:'Facts and prices',document:'Document'}
const most:Record<Entry['kind'],number>={answer:900,fact:2000,document:100000}
const broken:Record<string,string>={damaged:'This PDF is damaged and could not be read.',locked:'This PDF is locked with a password. Upload one without a password.',no_text:'No text was found. The PDF may be made of pictures only.',slow:'This PDF took too long to read. Try a smaller one, or paste the text.',large:'This PDF unpacks to far more than its size. Paste its text instead.',marks:'This file has double curly brackets. Remove them and upload it again.',full:'There is no room left for this text. Remove something first.'}
const hour=(n:number)=>String(n).padStart(2,'0')+':00'
const codeOf=(error:unknown)=>error instanceof Object&&'code' in error?String(error.code):'',wordsOf=(error:unknown)=>error instanceof Object&&'message' in error?String(error.message):''
const full=z.object({version:z.number(),title:z.string(),body:z.string()})
const curly=(text:string)=>/\{\{|\}\}/.test(text)
export default function Assistant({client,workspace,denied}:Session & {denied:()=>void}){
 const {busy,problem,act,warn}=useAction(denied)
 const [open,show]=useState<Open>(null),[removing,ask]=useState(''),[typed,search]=useState(''),[amount,more]=useState(20),[told,tell]=useState('')
 const page=useLoad(async()=>overview.parse((await client.rpc('assistant_page',{workspace}).throwOnError()).data),workspace)
 const log=useLoad(async()=>activity.parse((await client.rpc('assistant_activity',{workspace}).throwOnError()).data),workspace)
 const reload=()=>{page.reload();log.reload()}
 useBar({refresh:reload,refreshLabel:'Refresh the assistant'})
 const data=page.data,reading=!!data?.entries.some(e=>e.state==='waiting'),{reload:look}=page
 useEffect(()=>{if(!reading)return;const timer=setInterval(look,3000);return ()=>clearInterval(timer)},[reading,look])
 const send=async(fn:string,args:Record<string,unknown>,clash?:()=>Promise<void>)=>{tell('');const done=await act(async()=>{
   try{await client.rpc(fn,{workspace,...args}).throwOnError()}catch(e){if(clash&&codeOf(e)==='P0001')await clash();throw e}},clash?{changed:'Someone else saved this first. What you typed is still here.'}:{});reload();return done}
 const settings=async(mode:Mode,next:Setup,typed:string|null)=>{if(await send('save_assistant_settings',{expected:data?.version,mode,setup:next,typed}))show(null)}
 const choose=(mode:Mode)=>{if(!data||mode===data.mode)return;if(mode==='off')void send('stop_assistant',{});else leaving(()=>{show(null);if(mode==='answer')show({what:'setup',mode});else void settings(mode,data.setup,null)})}
 // Nothing typed is lost: the form stays, shows what they saved, and the next Save goes on top of it.
 const latest=async(d:Draft)=>{const now=(await client.rpc('read_knowledge',{workspace,entry:d.id}).throwOnError()).data,theirs=now?full.parse(now):null;show({what:'entry',draft:{...d,version:theirs?.version??null,theirs:theirs??'gone'}})}
 const save=async(d:Draft)=>{if(await send('save_knowledge',{entry:d.id,expected:d.version,topic:d.kind,label:d.title,words:d.body},()=>latest(d))){show(null);if(d.from)await send('settle_question',{request:d.from})}}
 const edit=async(e:Entry)=>{await act(async()=>{const now=full.parse((await client.rpc('read_knowledge',{workspace,entry:e.id}).throwOnError()).data);show({what:'entry',draft:{id:e.id,kind:e.kind,version:now.version,title:now.title,body:now.body}})})}
 const upload=async()=>{
   tell('');warn('')
   const file=await pickFile('document',1024*1024).catch((e:Error)=>{tell(e.message===TOO_BIG?'This file is larger than 1 MB. Choose a smaller one.':'This file could not be read. Choose another one.');return null})
   if(!file)return
   // A failed try is repeated with the same ID, so a file is never added twice.
   const id=requestId();let code='',said=''
   for(let i=0;i<2;i++){code='';said='';if(await act(async()=>{try{await client.rpc('add_knowledge_file',{workspace,entry:id,label:file.name,data:file.data}).throwOnError()}catch(e){code=codeOf(e)||'lost';said=wordsOf(e);throw e}})||code!=='lost')break}
   if(code==='22023'){warn('');tell(said==='curly_marks'?broken.marks:'Use a PDF or a plain text file of up to 1 MB. Text files must be saved as UTF-8.')}
   if(code==='54000'){warn('');tell('There is no room for this file, or several files are still being read. Try again later.')}
   reload()
 }
 const start=(kind:Entry['kind'],title='',from?:string)=>leaving(()=>show({what:'entry',draft:{id:requestId(),version:null,kind,title,body:'',from}}))
 const words=typed.trim().toLowerCase(),list=(data?.entries??[]).filter(e=>(e.title+' '+e.preview).toLowerCase().includes(words)),packed=!!data&&(data.entries.length>=300||data.size>=2097152)
 const form=(d:Draft)=><EntryForm key={d.id+(d.theirs?'+':'')} start={d} busy={busy} close={()=>show(null)} save={save}/>
 return <>
 {!!(told||problem)&&<Told key={told||problem}>{told||problem}</Told>}
 {page.failed?<Notice>Could not load the assistant. Refresh to check your access.</Notice>:!data?<Muted>Loading…</Muted>:<>
 <Card><Row between><Heading>What it may do</Heading><Pill label={data.mode==='off'?'Off':data.mode==='suggest'?'Suggests':data.answers?'Answers':'Paused'} tone={data.mode==='off'||data.mode==='answer'&&!data.answers?'warn':'good'}/></Row>
 <Row>{(['off','suggest','answer'] as const).map(m=><Tap key={m} label={names[m]} selected={data.mode===m} disabled={busy} press={()=>choose(m)}/>)}</Row>
 <Muted>{helps[data.mode]}</Muted>
 {data.mode==='answer'&&!data.answers&&<Notice tone="warn">{data.person_ok?'It is not answering now, because sending is paused for this workspace.':'It is not answering now. The person who takes over is not available any more. Choose someone else.'}</Notice>}
 {open?.what==='setup'?<SetupForm key={open.mode} data={data} mode={open.mode} busy={busy} close={()=>show(null)} save={(next,typed)=>settings(open.mode,next,typed)}/>:data.mode==='answer'&&<>
 <Muted raw>{[fill('Hands over to *',data.people.find(p=>p.id===data.setup.person)?.name??say('nobody')),say(`Up to ${data.setup.cap} answers a day`),data.setup.hours==='any'?say('Any time'):fill(data.setup.hours==='open'?'From * to *':'Not from * to *',hour(data.setup.opens),hour(data.setup.closes))].join(' · ')}</Muted>
 <Row><Tap tone="danger" label="Stop the assistant" disabled={busy} press={()=>void send('stop_assistant',{})}/><Tap label="Change" hint="Change how it answers" disabled={busy} press={()=>leaving(()=>show({what:'setup',mode:'answer'}))}/></Row></>}
 <Muted>This is a practice assistant. It finds and quotes what you wrote. A real AI service is not connected.</Muted></Card>
 <TryIt client={client} workspace={workspace} denied={denied} never={data.brand.never.length>0} teach={q=>start('answer',q)}/>
 {open?.what==='brand'?<BrandForm start={data.brand} theirs={!!open.theirs} busy={busy} close={()=>show(null)} save={async next=>{if(await send('save_assistant_brand',{expected:data.brand_version,brand:next},async()=>show({what:'brand',theirs:true})))show(null)}}/>:
 <Card><Row between><Heading>Your business</Heading><Tap tone="quiet" label="Edit" hint="Edit your business" disabled={busy} press={()=>leaving(()=>show({what:'brand'}))}/></Row>
 {data.brand.name||data.brand.about?<>{!!data.brand.name&&<Body strong raw>{data.brand.name}</Body>}{!!data.brand.about&&<Body raw>{data.brand.about}</Body>}</>:<Muted>Say who you are and how the assistant should sound.</Muted>}
 {!!data.brand.never.length&&<Muted raw>{say('Never say')+': '+data.brand.never.join(', ')}</Muted>}</Card>}
 <Heading>What it knows</Heading>
 <Muted>{`${data.entries.length} of 300`+(data.size>=104858?` · ${(data.size/1048576).toFixed(1)} of 2 MB`:'')}</Muted>
 {open?.what==='entry'&&open.draft.version===null?form(open.draft):<Row><Tap tone="primary" label="Add an answer" disabled={busy||packed} press={()=>start('answer')}/><Tap label="Add facts" disabled={busy||packed} press={()=>start('fact')}/><Tap label="Add a document" disabled={busy||packed} press={()=>start('document')}/><Tap label="Upload a file" disabled={busy||packed} press={()=>void upload()}/></Row>}
 {packed&&<Notice tone="warn">There is no room left. Remove something to add more.</Notice>}
 {!data.entries.length&&open?.what!=='entry'&&<Empty icon="spark" title="Nothing taught yet" help="Start with the questions people ask most, such as prices and opening hours."/>}
 {data.entries.length>6&&<Search label="Search what it knows" value={typed} onChangeText={t=>{search(t);more(20)}}/>}
 {!!data.entries.length&&!list.length&&<Muted>No matches</Muted>}
 {list.slice(0,amount).map(e=>open?.what==='entry'&&open.draft.id===e.id&&open.draft.version!==null?form(open.draft):
 <Card key={e.id}><Row between><View style={{flexShrink:1,minWidth:0}}><Heading raw>{e.title}</Heading></View>{(e.state==='failed'||!e.on)&&<Pill label={e.state==='failed'?'Not read':'Off'} tone={e.state==='failed'?'bad':'warn'}/>}</Row>
 {e.state==='waiting'?<Muted>Reading the file…</Muted>:e.state==='failed'?<Muted>{broken[e.problem??'']??broken.damaged}</Muted>:<Muted raw lines={3}>{e.preview}</Muted>}
 {e.cut&&e.state==='ready'&&<Muted>Only the first part was read. Split it into smaller files to add the rest.</Muted>}
 {e.held>0&&<Notice tone="warn">Some of this reads like an order to a computer, so the assistant never uses that part.</Notice>}
 {removing===e.id?<><Muted>Remove this for good?</Muted><Row><Tap tone="danger" label="Remove" hint={'Remove '+e.title+' for good'} disabled={busy} press={()=>void send('remove_knowledge',{entry:e.id,expected:e.version}).then(()=>ask(''))}/><Tap label="Keep it" disabled={busy} press={()=>ask('')}/></Row></>:
 <Row>{e.state==='ready'&&<><Tap label="Edit" hint={'Edit '+e.title} disabled={busy} press={()=>leaving(()=>void edit(e))}/><Tap tone="quiet" label={e.on?'Turn off':'Turn on'} hint={(e.on?'Turn off ':'Turn on ')+e.title} disabled={busy} press={()=>void send('switch_knowledge',{entry:e.id,expected:e.version,active:!e.on})}/></>}
 <Tap tone="quiet" label="Remove" hint={'Remove '+e.title} disabled={busy} press={()=>ask(e.id)}/></Row>}</Card>)}
 {list.length>amount&&<Row><Tap label="Show more" press={()=>more(n=>n+20)}/></Row>}
 {log.failed?<Notice>Could not load what the assistant did.</Notice>:log.data&&<Log data={log.data} busy={busy} days={data.keep_days} teach={q=>start('answer',q.question.replace(/\s+/g,' ').slice(0,300),q.id)} drop={id=>void send('settle_question',{request:id})}/>}</>}</>
}
function TryIt({client,workspace,denied,never,teach}:Session0 & {never:boolean,teach:(q:string)=>void}){
 const [question,type]=useState(''),[result,show]=useState<Found|null>(null),[asked,keep]=useState(''),{busy,problem,act}=useAction(denied),open=useRef(false),request=useRef({text:'',id:''})
 useEffect(()=>{open.current=true;return ()=>{open.current=false}},[])
 const ask=async()=>{
   const text=question.trim();show(null)
   if(request.current.text!==text)request.current={text,id:requestId()}
   if(await act(async()=>{const found=await askAssistant(client,{workspace,thread:null,request:request.current.id,kind:'test',words:text,instead:null},()=>open.current);show(found);keep(text)}))request.current={text:'',id:''}
 }
 return <Card><Heading>Try it</Heading><Muted>Ask what a customer would ask. Nothing is sent.</Muted>
 <Field label="Question" multiline maxLength={1000} editable={!busy} value={question} onChangeText={type} style={{minHeight:72,textAlignVertical:'top'}}/>
 <Row><Tap tone="primary" label={busy?'Looking…':'Ask'} disabled={busy||!question.trim()} press={()=>void ask()}/></Row>
 {!!problem&&<Notice>{problem}</Notice>}
 {result&&<View testID="tried" accessibilityLiveRegion="polite" style={{gap:8}}>{result.state==='done'&&result.answer?<><Body strong>It would answer</Body><Quote>{result.answer}</Quote><From list={result.sources}/></>:
 result.state==='failed'?<Notice tone="warn">{why(result.reason)}</Notice>:<><Body strong>It would hand this to a person</Body><Muted>{why(result.reason)}</Muted>{never&&result.reason==='check_words'&&<Muted>The answer had words you never want to say.</Muted>}
 {result.reason==='no_source'&&<Row><Tap label="Teach an answer" hint="Teach an answer to this question" press={()=>teach(asked.replace(/\s+/g,' ').slice(0,300))}/></Row>}</>}</View>}</Card>
}
type Session0={client:Session['client'],workspace:string,denied:()=>void}
function EntryForm({start,busy,close,save}:{start:Draft,busy:boolean,close:()=>void,save:(d:Draft)=>Promise<void>}){
 const [title,name]=useState(start.title),[body,write]=useState(start.body),answer=start.kind==='answer'
 const braces=curly(title+' '+body),theirs=start.theirs
 useUnsaved(title!==start.title||body!==start.body||!!theirs||!!start.from&&!!body)
 return <Card><Heading>{start.version===null?kinds[start.kind]:'Edit'}</Heading>
 <Field label={answer?'Question':'Title'} placeholder={answer?'What are the fees?':start.kind==='fact'?'Hostel prices':'Admission rules'} maxLength={300} editable={!busy} value={title} onChangeText={name}/>
 <Field label={answer?'Answer':'Text'} multiline maxLength={most[start.kind]} editable={!busy} value={body} onChangeText={write} style={{minHeight:answer?96:160,maxHeight:360,textAlignVertical:'top'}}/>
 {braces&&<Notice>Remove the double curly brackets. Nobody fills them in here.</Notice>}
 {theirs==='gone'?<Notice tone="warn">Someone else removed this meanwhile. Save to add yours again, or cancel.</Notice>:!!theirs&&<View testID="theirs" style={{gap:8}}><Notice tone="warn">Someone else saved this meanwhile. Save to use yours instead, or cancel to keep theirs:</Notice><Body strong raw>{theirs.title}</Body><Quote>{theirs.body}</Quote></View>}
 <Muted>{answer?'Write it as you would write it to a customer. It is quoted word for word.':'Short sentences work best. The assistant quotes the ones that fit.'}</Muted>
 <Row><Tap tone="primary" label="Save" disabled={busy||braces||!title.trim()||!body.trim()} press={()=>void save({...start,title:title.trim(),body:body.trim()})}/><Tap label="Cancel" disabled={busy} press={close}/></Row></Card>
}
const lines=(text:string)=>text.split('\n').map(l=>l.trim()).filter(Boolean)
function BrandForm({start,theirs,busy,close,save}:{start:Page['brand'],theirs:boolean,busy:boolean,close:()=>void,save:(b:Page['brand'])=>Promise<void>}){
 const [d,set]=useState({...start,always:start.always.join('\n'),never:start.never.join('\n')}),next={...d,name:d.name.trim(),about:d.about.trim(),always:lines(d.always),never:lines(d.never)}
 useUnsaved(JSON.stringify(next)!==JSON.stringify(start))
 const long=[next.always,next.never].some(l=>l.length>20||l.some(x=>x.length>200)),language=(id:string)=>set({...d,languages:d.languages.includes(id)?d.languages.filter(l=>l!==id):[...d.languages,id]})
 return <Card><Heading>Your business</Heading>
 <Field label="Business name" maxLength={100} editable={!busy} value={d.name} onChangeText={name=>set({...d,name})}/>
 <Field label="What you do" multiline maxLength={1000} editable={!busy} value={d.about} onChangeText={about=>set({...d,about})} style={{minHeight:72,textAlignVertical:'top'}}/>
 <Choice label="How it sounds" value={d.tone} options={[['friendly',say('Friendly')],['formal',say('Formal')],['short',say('Short')]]} disabled={busy} pick={tone=>set({...d,tone:tone as typeof d.tone})}/>
 <Body strong>Languages</Body><Row>{([['en','English'],['hi','Hindi'],['hinglish','Hinglish']] as const).map(([id,name])=><Tap key={id} label={name} selected={d.languages.includes(id)} disabled={busy||d.languages.length===1&&d.languages[0]===id} press={()=>language(id)}/>)}</Row>
 <Field label="Never say (one on each line)" multiline maxLength={4000} editable={!busy} value={d.never} onChangeText={never=>set({...d,never})} style={{minHeight:72,textAlignVertical:'top'}}/><Muted>An answer with any of these words is never used.</Muted>
 <Field label="Always do (one on each line)" multiline maxLength={4000} editable={!busy} value={d.always} onChangeText={always=>set({...d,always})} style={{minHeight:72,textAlignVertical:'top'}}/><Muted>Kept for a real AI service. The practice assistant does not use it.</Muted>
 {theirs&&<View testID="theirs" style={{gap:8}}><Notice tone="warn">Someone else saved this meanwhile. Save to use yours instead, or cancel to keep theirs:</Notice><Quote>{[start.name,start.about,say('Never say')+': '+start.never.join(', '),say('Always do')+': '+start.always.join(', ')].filter(Boolean).join('\n')}</Quote></View>}
 {long&&<Notice>Use at most 20 lines of 200 letters each.</Notice>}
 <Row><Tap tone="primary" label="Save" disabled={busy||long} press={()=>void save(next)}/><Tap label="Cancel" disabled={busy} press={close}/></Row></Card>
}
const hours=Array.from({length:25},(_,i)=>[String(i),hour(i)] as const)
function SetupForm({data,mode,busy,close,save}:{data:Page,mode:Mode,busy:boolean,close:()=>void,save:(s:Setup,typed:string|null)=>Promise<void>}){
 const first={...data.setup,person:data.person_ok?data.setup.person:null,cap:String(data.setup.cap),notice:data.setup.notice??''},[d,set]=useState(first),[typed,type]=useState(''),fresh=data.mode!=='answer'
 useUnsaved(JSON.stringify(d)!==JSON.stringify(first)||!!typed)
 const cap=/^\d{1,3}$/.test(d.cap)?Number(d.cap):0,braces=/\{\{|\}\}/.test(d.notice),ready=!!d.person&&cap>=1&&cap<=500&&d.opens<d.closes&&!braces&&(!fresh||typed.trim()===data.name.trim())
 return <View style={{gap:12}}>
 {!data.people.length?<Notice tone="warn">An owner, or a manager who sees every lead, has to be there to take over.</Notice>:<Choice label="Who takes over" value={d.person??''} options={[...d.person?[]:[['',say('Choose a person')]] as [string,string][],...data.people.map(p=>[p.id,p.name] as [string,string])]} disabled={busy} pick={person=>set({...d,person:person||null})}/>}
 <Field label="Most answers a day (1 to 500)" keyboardType="number-pad" maxLength={3} editable={!busy} value={d.cap} onChangeText={cap=>set({...d,cap:cap.replace(/\D/g,'')})}/>
 <Choice label="When it answers" value={d.hours} options={[['any',say('Any time')],['open',say('Only in these hours')],['closed',say('Only outside these hours')]]} disabled={busy} pick={hours=>set({...d,hours:hours as Setup['hours']})}/>
 {d.hours!=='any'&&<><Choice label="From" value={String(d.opens)} options={hours.slice(0,24)} disabled={busy} pick={h=>set({...d,opens:Number(h)})}/><Choice label="Until" value={String(d.closes)} options={hours.slice(1)} disabled={busy} pick={h=>set({...d,closes:Number(h)})}/>{d.opens>=d.closes&&<Notice>The end must be later than the start.</Notice>}</>}
 <Field label="Message when a person takes over (optional)" multiline maxLength={300} editable={!busy} value={d.notice} onChangeText={notice=>set({...d,notice})} style={{minHeight:72,textAlignVertical:'top'}}/>
 <Muted>Sent at most once a day in a chat. Leave it empty to send nothing.</Muted>{braces&&<Notice>Remove the double braces from the message.</Notice>}
 {fresh&&<><Muted>The assistant will write to customers without anyone reading it first. After a person replies in a chat, it stays quiet there for 24 hours. After it hands a chat over, it stays quiet until the chat is marked done or someone switches it on again. You can stop it here at any time.</Muted><Field label={fill('Type * to confirm',data.name)} autoCapitalize="none" autoCorrect={false} editable={!busy} value={typed} onChangeText={type}/></>}
 <Row><Tap tone="primary" label={fresh?'Turn on answering':'Save'} disabled={busy||!ready} press={()=>void save({...d,cap,notice:d.notice.replace(/\s+/g,' ').trim()||null},fresh?typed:null)}/><Tap label="Cancel" disabled={busy} press={close}/></Row></View>
}
const ends:Record<string,[string,'good'|'warn'|'bad']>={done:['Answered','good'],handed:['For a person','warn'],dropped:['Not needed','warn'],failed:['Failed','bad']}
function Log({data,busy,days,teach,drop}:{data:z.infer<typeof activity>,busy:boolean,days:number,teach:(q:{id:string,question:string})=>void,drop:(id:string)=>void}){
 return <><Heading>What it did</Heading>
 <Card><Muted>Last 7 days</Muted><Body>{`Answered: ${data.answered} · For a person: ${data.handed}`}</Body><Body>{`Suggested: ${data.suggested} · Used: ${data.used}`}</Body>
 {data.edited>0&&<Muted>{`Changed before sending: ${data.edited}`}</Muted>}<Muted>{`Practice units: ${data.tokens}. They cost nothing.`}</Muted></Card>
 {!!data.questions.length&&<Card><Heading>Questions without an answer</Heading>{data.questions.map(q=><View key={q.id} style={{gap:4}}><Body raw>{q.question}</Body>{q.n>1&&<Muted>{`Asked in ${q.n} chats`}</Muted>}
 <Row><Tap label="Teach an answer" hint={'Teach an answer to '+q.question} disabled={busy} press={()=>teach(q)}/><Tap tone="quiet" label="Not needed" hint={'Remove from the list: '+q.question} disabled={busy} press={()=>drop(q.id)}/></Row></View>)}</Card>}
 {!!data.recent.length&&<Card><Heading>Latest</Heading>{data.recent.map(r=><View key={r.id} style={{gap:2}}><Row between><View style={{flexShrink:1,minWidth:0}}><Body strong raw>{r.name??say('Someone new')}</Body></View><Pill tone={r.kind==='suggest'&&r.state==='done'?'good':ends[r.state][1]} label={r.kind==='suggest'&&r.state==='done'?(r.used?'Used':'Suggested'):ends[r.state][0]}/></Row>
 {!!r.question&&<Body raw>{r.question}</Body>}{r.state==='done'?!!r.answer&&<Muted raw lines={3}>{r.answer}</Muted>:<Muted>{why(r.reason)}</Muted>}<Muted raw>{[when(r.at),...r.sources.map(s=>s.title)].join(' · ')}</Muted></View>)}</Card>}
 {!data.recent.length&&<Muted>Nothing yet. Suggestions and answers show up here.</Muted>}
 <Muted>{`Questions and answers are deleted with the messages, after ${days} days.`}</Muted></>
}
