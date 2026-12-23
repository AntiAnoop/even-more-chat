import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// An agent sends a picture and a PDF from a chat, and opens what a customer sent.
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64'),pdf=Buffer.from('%PDF-1.4\nexample')
await withDemo(async({demo,people,enter,until,shot})=>{
 for(const width of [360,1280]){
   const s=await enter(people.agent,width),{page,click,fits}=s
   const choose=async(button,name,mimeType,buffer)=>{const [box]=await Promise.all([page.waitForEvent('filechooser'),click(button)]);await box.setFiles({name,mimeType,buffer})}
   await click('Chats');await click('Open conversation with Mira Example');await click('Attach and more');await click('Attach a file')
   await choose('Choose file','notes.txt','text/plain',Buffer.from('hello'));await page.getByText(/Use a JPEG or PNG picture, or a PDF/).waitFor()
   await choose('Choose file','big.pdf','application/pdf',Buffer.alloc(1024*1024+1));await page.getByText(/larger than 1 MB/).waitFor()
   // A large picture is made smaller, so only one that cannot be opened is refused.
   await choose('Choose file','broken.png','image/png',Buffer.alloc(1024*1024+1));await page.getByText(/This one may be damaged/).waitFor()
   // A large photo is made smaller by the app itself.
   const photo=Buffer.from(await page.evaluate(()=>{const c=document.createElement('canvas');c.width=2400;c.height=1200;const x=c.getContext('2d'),d=x.createImageData(2400,1200);for(let i=0;i<d.data.length;i++)d.data[i]=i%4===3?255:(i*7919>>5)%256*(i%3+1)/3+Math.random()*60;x.putImageData(d,0,0);return c.toDataURL('image/png').split(',')[1]}),'base64');assert.ok(photo.length>2e6)
   await choose('Choose file',`photo-${width}.png`,'image/png',photo);await page.getByLabel('Chosen picture').waitFor();await click('Send file');await page.getByRole('img',{name:`Picture photo-${width}.jpg`}).waitFor()
   assert.ok((await demo.db.query("select octet_length(bytes) n from crm_fake.chat_files where name=$1",[`photo-${width}.jpg`])).rows[0].n<=1024*1024)
   await click('Attach and more');await click('Attach a file');await choose('Choose file',`campus-${width}.png`,'image/png',png);await page.getByLabel('Chosen picture').waitFor();await page.getByLabel('Caption (optional)').fill('Our campus '+width)
   await fits();await shot(page,'files-choose-'+width);await click('Send file')
   await page.getByRole('img',{name:`Picture campus-${width}.png`}).waitFor();await page.getByText('Our campus '+width).first().waitFor()
   await click('Attach and more');await click('Attach a file');await choose('Choose file',`Fees ${width}.pdf`,'application/pdf',pdf);await click('Send file')
   const saved=page.waitForEvent('download');await click(`Open file Fees ${width}.pdf`);assert.equal((await saved).suggestedFilename(),`Fees ${width}.pdf`)
   await demo.db.query("select crm_fake.practice_file($1,t.id,$2,'marks.pdf','Here are my marks '||$3) from crm_fake.threads t join leads l on l.tenant_id=t.tenant_id and l.id=t.lead_id where l.name='Mira Example'",[demo.workspace,pdf.toString('base64'),String(width)])
   await demo.db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()')
   await until(s,'Refresh messages',()=>page.getByText('Here are my marks '+width).first())
   await page.waitForTimeout(400);await fits();await shot(page,'files-chat-'+width);assert.deepEqual(s.errors,[])
 }
})
