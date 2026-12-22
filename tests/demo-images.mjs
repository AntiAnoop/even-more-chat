import assert from 'node:assert/strict'
import {crc32,deflateSync} from 'node:zlib'
import {withDemo} from './app.mjs'

// A real picture in one plain colour.
const chunk=(name,data)=>{const body=Buffer.concat([Buffer.from(name),data]),size=Buffer.alloc(4),sum=Buffer.alloc(4);size.writeUInt32BE(data.length);sum.writeUInt32BE(crc32(body));return Buffer.concat([size,body,sum])}
const png=(red,width=191,height=100)=>{
 const head=Buffer.alloc(13);head.writeUInt32BE(width);head.writeUInt32BE(height,4);head.set([8,2],8)
 const row=Buffer.concat([Buffer.alloc(1),...Array(width).fill(Buffer.from([red,140,110]))])
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',head),chunk('IDAT',deflateSync(Buffer.concat(Array(height).fill(row)))),chunk('IEND',Buffer.alloc(0))])
}
await withDemo(async({demo,people,enter,until,shot})=>{
 for(const [email,width,name] of [[people.owner,360,'first_offer'],[people.manager,1200,'second_offer']]){
   const s=await enter(email,width),{page,click}=s
   const picture=page.getByRole('img',{name:'Picture at the top of the message'}),save=page.getByRole('button',{name:'Save draft'})
   const choose=async(button,buffer,type='image/png')=>{const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click(button)]);await chooser.setFiles({name:'picture.png',mimeType:type,buffer})}
   const loaded=async()=>{await picture.first().waitFor();await page.waitForFunction(()=>[...document.querySelectorAll('img')].some(i=>i.src.startsWith('data:image/png')&&i.complete&&i.naturalWidth===191))}
   await click('More');await click('Templates');await click('New template')
   await page.getByLabel('Template name').fill(name);await page.getByLabel('Message',{exact:true}).fill('Our new courses are ready.')
   await click('Header: Text');assert.equal(await save.isDisabled(),true)
   await page.getByLabel('Header text').fill('Hi {{name}}');await page.getByText('The header cannot have changing words or braces.').waitFor();assert.equal(await save.isDisabled(),true)
   await page.getByLabel('Header text').fill('New courses');await page.getByText('New courses',{exact:true}).waitFor()
   await page.getByLabel('Footer (optional)').fill('Demo {x}');assert.equal(await save.isDisabled(),true)
   await page.getByLabel('Footer (optional)').fill('Demo Academy');await page.getByText('Demo Academy',{exact:true}).last().waitFor();await s.fits()
   await click('Header: Picture');assert.equal(await save.isDisabled(),true)
   await choose('Choose picture',Buffer.alloc(1024*1024+1));await page.getByText('This picture is larger than 1 MB. Choose a smaller one.').waitFor()
   // Named and labelled as a picture, but it is not one.
   await choose('Choose picture',Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'));await page.getByText('Use a JPEG or PNG picture of up to 1 MB.').waitFor();assert.equal(await save.isDisabled(),true)
   await choose('Choose picture',png(10));await loaded();await s.fits();await picture.first().scrollIntoViewIfNeeded();await shot(page,'images-editor-'+width)
   // A refused replacement leaves the earlier picture in place.
   await choose('Change picture',Buffer.from('nope'));await page.getByText('Use a JPEG or PNG picture of up to 1 MB.').waitFor();await loaded()
   await click('Save draft');await page.getByRole('button',{name:'Edit '+name}).waitFor();await page.getByText('Demo Academy',{exact:true}).last().waitFor()
   assert.equal(await picture.count(),0);await click('Show picture of '+name);await loaded();await s.fits()
   await click('Edit '+name);await loaded();assert.equal(await page.getByLabel('Footer (optional)').inputValue(),'Demo Academy');await click('Back to Templates')
   await click('Submit '+name);await until(s,'Refresh Templates',()=>page.getByText('Approved (simulated)').nth(width<1200?0:1))
   const stored=await demo.db.query('select id from crm_fake.images');assert.equal(stored.rows.length,1)
   assert.deepEqual(s.errors,[])
   if(width<1200)continue
   // The same picture and footer appear in the campaign preview.
   const lead=await demo.call(people.owner,"(select id from leads where name='Mira Example')")
   await demo.db.query("update public.leads set phone='+919812345678' where id=$1",[lead])
   await demo.call(people.owner,"record_consent($1,$2,$3,true,'Asked at the desk')",[demo.workspace,lead,crypto.randomUUID()])
   await click('More');await click('Campaigns');await click('New campaign');await page.getByLabel('Campaign name').fill('January')
   await click('Use template '+name);await loaded();await click('Save and check audience')
   await page.getByText('1 lead will receive this').waitFor();await loaded();await page.getByText('Demo Academy',{exact:true}).last().waitFor()
   await s.fits();await shot(page,'images-campaign-'+width);assert.deepEqual(s.errors,[])
 }
})
