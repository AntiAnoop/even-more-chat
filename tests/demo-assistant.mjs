import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {withDemo} from './app.mjs'
import {showcase} from '../server/demo.ts'

// The assistant from the owner's page and inside a chat, on a phone and a wide screen, in English and Hindi.
await withDemo(async({demo,people,enter,until,shot})=>{
 await showcase(demo)
 const {db,workspace:w}=demo,sent=async()=>(await db.query("select o.body,o.state,o.assistant from crm_fake.outbound_intents o join crm_fake.threads h on h.tenant_id=o.tenant_id and h.id=o.thread_id join public.leads l on l.id=h.lead_id where l.name='Mira Example' order by o.created_at")).rows
 const write=body=>db.query("select crm_fake.ingest(h.phone,$1,h.contact,'text',$2,clock_timestamp()) from crm_fake.threads h join public.leads l on l.id=h.lead_id where l.name='Mira Example'",[randomUUID(),body])
 const ready=(s,name)=>s.page.getByRole('button',{name,exact:true}).waitFor(),text=(s,t)=>s.page.getByText(t,typeof t==='string'?{exact:true}:{}).first().waitFor()
 await write('Are BBA admissions open?')
 // An agent asks for a suggestion. It lands in the message box, joins what is there, and nothing is sent.
 const agent=await enter(people.agent,360),box=agent.page.getByLabel('Reply',{exact:true})
 await agent.click('Open conversation with Mira Example');await box.fill('Good morning.');await agent.click('Attach and more');await ready(agent,'Sum up this chat');await agent.fits();await shot(agent.page,'as-menu-phone')
 await agent.click('Suggest a reply');await agent.page.getByTestId('answer').getByText(/BBA admissions are open until 30 June/).waitFor();await text(agent,'Source: Are BBA admissions open?');await text(agent,/practice assistant.*It is not real AI/);await agent.fits();await shot(agent.page,'as-suggest-phone')
 await agent.click('Another way');await agent.page.getByTestId('answer').getByText(/until 30 June/).waitFor({state:'detached'});await agent.page.getByTestId('answer').waitFor();await agent.fits();await shot(agent.page,'as-other-phone')
 await agent.click('Close suggest a reply');await agent.click('Attach and more');await agent.click('Suggest a reply');await agent.click('Use this');await agent.page.getByTestId('panel').waitFor({state:'detached'});assert.match(await box.inputValue(),/^Good morning\.\n(Hello! )?Yes, BBA admissions are open until 30 June\./);assert.deepEqual(await sent(),[]);await agent.fits();await shot(agent.page,'as-used-phone')
 await box.fill('')
 // A summary, kept as a note for the team.
 await agent.click('Attach and more');await agent.click('Sum up this chat');await text(agent,'Customer: Mira Example');await agent.fits();await shot(agent.page,'as-summary-phone');await agent.click('Save as team note');await text(agent,/Note · only your team sees this/);assert.deepEqual(await sent(),[])
 // The page belongs to owners and campaign managers.
 await agent.click('Back to Chats');await agent.click('More');await agent.page.getByRole('button',{name:'Tasks',exact:true}).first().waitFor();assert.equal(await agent.page.getByRole('button',{name:'AI assistant',exact:true}).count(),0)
 // The owner tries it, teaches what is missing, and tries again.
 const owner=await enter(people.owner,360),{page,click,fits}=owner
 await click('More');await click('AI assistant');await text(owner,/A real AI service is not connected/);await fits();await shot(page,'as-page-phone')
 await page.getByLabel('Question',{exact:true}).fill('What is the BBA fee?');await click('Ask');await page.getByTestId('tried').getByText(/₹85,000/).waitFor();await text(owner,'It would answer');await fits();await shot(page,'as-try-phone')
 await page.getByLabel('Question',{exact:true}).fill('I want my refund now');await click('Ask');await text(owner,'It is about getting money back.')
 await page.getByLabel('Question',{exact:true}).fill('Do you teach surfing?');await click('Ask');await text(owner,'Nothing you taught the assistant answers this.');await click('Teach an answer to this question')
 assert.equal(await page.getByLabel('Question',{exact:true}).last().inputValue(),'Do you teach surfing?');await page.getByLabel('Answer',{exact:true}).fill('No, we do not teach surfing.');await fits();await shot(page,'as-teach-phone');await click('Save');await ready(owner,'Edit Do you teach surfing?')
 await page.getByLabel('Question',{exact:true}).fill('Do you teach surfing');await click('Ask');await page.getByTestId('tried').getByText(/we do not teach surfing/).waitFor()
 // Edit, turn off, remove. Leaving something typed asks first.
 await click('Edit Do you teach surfing?');await page.getByLabel('Answer',{exact:true}).fill('Not yet.');await click('Back to More');await text(owner,'Leave without saving?');await click('Keep editing');await click('Save');await text(owner,'Not yet.')
 await click('Turn off Do you teach surfing?');await click('Turn on Do you teach surfing?');await ready(owner,'Turn off Do you teach surfing?');await click('Remove Do you teach surfing?');await click('Remove Do you teach surfing? for good');await page.getByText('Do you teach surfing?',{exact:true}).waitFor({state:'detached'})
 // Opening another form asks before something typed is lost, and keeping it keeps it.
 await click('Add an answer');await page.getByLabel('Answer',{exact:true}).fill('A long careful answer');for(const other of ['Edit your business','Edit Is there a hostel?','Only suggest','Answer by itself']){if(other==='Only suggest')continue;await click(other);await text(owner,'Leave without saving?');await click('Keep editing');assert.equal(await page.getByLabel('Answer',{exact:true}).inputValue(),'A long careful answer')}
 await click('Edit your business');await click('Leave');await page.getByText('Leave without saving?').waitFor({state:'detached'});await page.getByLabel('What you do').waitFor();await click('Cancel')
 // Somebody else saves the same entry: the typed text stays, theirs is shown, and the next save works.
 const theirs=(body)=>db.query("update crm_fake.assistant_entries set body=$1,version=version+1 where title='Is there a hostel?'",[body]),mine=page.getByLabel('Answer',{exact:true})
 await click('Edit Is there a hostel?');await mine.fill('My version');await theirs('Their version');await click('Save');await page.getByTestId('theirs').getByText('Their version').waitFor();assert.equal(await mine.inputValue(),'My version');await text(owner,'Someone else saved this first. What you typed is still here.');await fits();await shot(page,'as-conflict-phone')
 await click('Close');await click('Save');await page.getByTestId('theirs').waitFor({state:'detached'});await ready(owner,'Edit Is there a hostel?');await text(owner,'My version')
 await click('Edit your business');await page.getByLabel('What you do').fill('Mine');await db.query("update crm_fake.assistant_settings set brand=jsonb_set(brand,'{about}','\"Theirs\"'),brand_version=brand_version+1");await click('Save');await page.getByTestId('theirs').getByText(/Theirs/).waitFor();assert.equal(await page.getByLabel('What you do').inputValue(),'Mine');await click('Cancel');await text(owner,'Theirs')
 await click('Close')
 // Curly brackets cannot be saved, and the reason is there while typing.
 await click('Add facts');await page.getByLabel('Text',{exact:true}).fill('Pay {{amount}}');await page.getByLabel('Title',{exact:true}).fill('Fees');await text(owner,/Remove the double curly brackets/);assert.equal(await page.getByRole('button',{name:'Save',exact:true}).isDisabled(),true);await click('Cancel')
 // Files: a text file, a picture with a wrong name, and a broken PDF.
 const upload=async(name,buffer)=>{const chooser=page.waitForEvent('filechooser');await click('Upload a file');await (await chooser).setFiles({name,mimeType:'application/octet-stream',buffer})}
 await upload('Bus.txt',Buffer.from('The college bus leaves the station at 8:30 am.'));await text(owner,'Bus.txt');await upload('photo.txt',Buffer.from([0xff,0xd8,0xff,0xe0,1,2,3,4]));await text(owner,/Use a PDF or a plain text file/);await click('Close')
 await upload('Broken.pdf',Buffer.from('%PDF-1.4\nexample'));await text(owner,'This PDF is damaged and could not be read.');await fits();await shot(page,'as-files-phone')
 // Your business.
 await click('Edit your business');await page.getByLabel('Never say (one on each line)').fill('guaranteed admission\n85,000');await fits();await shot(page,'as-brand-phone');await click('Save');await text(owner,/Never say: guaranteed admission, 85,000/)
 await page.getByLabel('Question',{exact:true}).fill('What is the BBA fee?');await click('Ask');await text(owner,'The answer had words you never want to say.')
 // Answering by itself is turned on on a wide screen, with the workspace's name.
 const wide=await enter(people.owner,1280);await wide.click('More');await wide.click('AI assistant');await wide.click('Answer by itself');const on=wide.page.getByRole('button',{name:'Turn on answering',exact:true});assert.equal(await on.isDisabled(),true);await wide.fits();await shot(wide.page,'as-setup-desktop')
 await wide.page.getByLabel('Type Demo Academy to confirm').fill('demo academy');assert.equal(await on.isDisabled(),true);await wide.page.getByLabel('Type Demo Academy to confirm').fill('Demo Academy');await on.click();await ready(wide,'Stop the assistant');await wide.fits();await shot(wide.page,'as-on-desktop')
 // A customer writes. The answer goes out by itself and is marked in the chat.
 await write('When can I visit the campus?');for(let i=0;i<60&&!(await sent()).some(o=>o.state==='sent');i++)await new Promise(r=>setTimeout(r,200))
 assert.deepEqual((await sent()).map(o=>[/You can visit the campus from Monday to Saturday/.test(o.body),o.state,o.assistant]),[[true,'sent',true]])
 const a2=await enter(people.agent,1280);await a2.click('Open conversation with Mira Example');await text(a2,'AI assistant');await a2.fits();await shot(a2.page,'as-chat-desktop')
 // What it does not know goes to a person, and it stays silent until it is switched on again.
 await write('Do you have a swimming pool?');await until(a2,'Refresh messages',()=>a2.page.getByText('Thank you. A person from our team will reply soon.').last());await write('When can I visit the campus?')
 await a2.click('Attach and more');await a2.click('Suggest a reply');const own=a2.page.getByRole('switch',{name:'Assistant answers in this chat'});await own.and(a2.page.getByRole('switch',{checked:false})).waitFor();await text(a2,/^Waiting for a person: Nothing you taught/);await shot(a2.page,'as-quiet-desktop')
 assert.equal((await sent()).length,2);await own.click();await a2.page.getByRole('switch',{name:'Assistant answers in this chat',checked:true}).waitFor()
 // The owner sees it, teaches the missing answer, and stops the assistant.
 await wide.click('Refresh the assistant');await text(wide,'Do you have a swimming pool?');await wide.click('Teach an answer to Do you have a swimming pool?');await wide.page.getByLabel('Answer',{exact:true}).fill('Yes, for students, from 6 am to 9 am.');await wide.click('Save')
 await wide.page.getByRole('button',{name:'Teach an answer to Do you have a swimming pool?'}).waitFor({state:'detached'});await wide.fits();await shot(wide.page,'as-log-desktop');await wide.click('Stop the assistant');await text(wide,/The assistant does nothing/)
 const a3=await enter(people.agent,360);await a3.click('Open conversation with Mira Example');await a3.click('Attach and more');await ready(a3,'Attach a file');assert.equal(await a3.page.getByRole('button',{name:'Suggest a reply',exact:true}).count(),0)
 // In Hindi, on a phone, in the dark.
 const hi=await enter(people.owner,360);await hi.page.emulateMedia({colorScheme:'dark'});await hi.click('More');await hi.click('Language: English');await hi.click('Language हिन्दी');await hi.click('एआई सहायक');await hi.click('सिर्फ़ सुझाव दे');await hi.page.getByText(/असली एआई सेवा जुड़ी नहीं है/).waitFor()
 await hi.page.getByLabel('सवाल',{exact:true}).fill('हॉस्टल की फ़ीस कितनी है?');await hi.click('पूछें');await hi.page.getByTestId('tried').getByText('नमस्ते! हॉस्टल के कमरे की फीस खाने के साथ ₹40,000 सालाना है।').waitFor();await hi.fits();await shot(hi.page,'as-hindi-phone')
 await hi.page.getByText('यह क्या जानता है').scrollIntoViewIfNeeded();await shot(hi.page,'as-hindi-list-phone')
 await hi.page.getByText('इसने क्या किया').scrollIntoViewIfNeeded();await shot(hi.page,'as-hindi-log-phone')
 assert.deepEqual([...agent.errors,...owner.errors,...wide.errors,...a2.errors,...a3.errors,...hi.errors],[])
})
console.log('PASS assistant: suggestions, teaching, files, answering by itself and Hindi')
