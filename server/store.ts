import {DatabaseSync} from 'node:sqlite'
import {command,fakeProvider,type Inbox} from '../shared/model.ts'
export function createStore(path=':memory:'){
 const db=new DatabaseSync(path)
 db.exec(`CREATE TABLE IF NOT EXISTS contacts(id INTEGER PRIMARY KEY,name TEXT,stage TEXT DEFAULT 'New',blocked INTEGER DEFAULT 0,version INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS events(key TEXT UNIQUE,contact INTEGER REFERENCES contacts(id),kind TEXT,value TEXT,request TEXT);
 INSERT OR IGNORE INTO contacts(id,name) VALUES(1,'Mira Shah'),(2,'Dev Rao'),(3,'Noor Ali');
 INSERT OR IGNORE INTO events VALUES ('a',1,'Inbound','Can I visit the campus this Saturday?',null),('b',2,'Inbound','When does the next course start?',null),('c',3,'Inbound','Do you offer weekend classes?',null)`)
 function read():Inbox{
 return db.prepare('select * from contacts order by id').all().map(c=>({...c,blocked:!!c.blocked,events:db.prepare('select kind,value from events where contact=? order by rowid').all(c.id)})) as unknown as Inbox
 }
 function apply(input:unknown){
 const c=command.parse(input), raw=JSON.stringify(c)
 db.exec('BEGIN IMMEDIATE')
 try{
 const prev=db.prepare('select request from events where key=?').get(c.id)
 if(prev && prev.request!==raw)throw Error('Conflict')
 if(!prev){
 const row=read().find(r=>r.id===c.contact)
 if(!row||row.version!==c.version)throw Error('Stale')
 if(c.kind==='reply'&&row.blocked)throw Error('Suppressed')
 if(c.kind==='stage'&&!['New','Contacted','Qualified','Closed'].includes(c.value))throw Error('Stage')
 db.prepare('update contacts set version=version+1,stage=?,blocked=? where id=?').run(c.kind==='stage'?c.value:row.stage,Number(row.blocked||c.kind==='stop'),c.contact)
 db.prepare('insert into events values(?,?,?,?,?)').run(c.id,c.contact,c.kind==='reply'?fakeProvider(c.value):c.kind,c.kind==='stop'?'Opted out':c.value,raw)
 }
 db.exec('COMMIT')
 }catch(e){db.exec('ROLLBACK');throw e}
 return read()
 }
 return {read,apply,close:()=>db.close()}
}
