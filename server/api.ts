import {createServer} from 'node:http'
import {createStore} from './store.ts'
const store=createStore('demo.sqlite')
createServer(async(req,res)=>{
 const origin=req.headers.origin
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Content-Type','application/json')
 if(req.headers.host!=='127.0.0.1:4781'||(origin&&origin!=='http://127.0.0.1:5173')){res.writeHead(403).end();return}
 if(origin)res.setHeader('Access-Control-Allow-Origin',origin)
 res.setHeader('Access-Control-Allow-Headers','Content-Type')
 if(req.method==='OPTIONS'){res.writeHead(204).end();return}
 if(req.method==='GET'&&req.url==='/health'){res.end('{"mode":"synthetic"}');return}
 if(req.url!=='/v1/inbox'){res.writeHead(404).end();return}
 if(req.method==='GET'){res.end(JSON.stringify(store.read()));return}
 if(req.method!=='POST'||req.headers['content-type']!=='application/json'){res.writeHead(415).end();return}
 try{
 let raw=''
 req.setEncoding('utf8')
 for await(const chunk of req){raw+=chunk;if(raw.length>4096){res.writeHead(413).end();return}}
 res.end(JSON.stringify(store.apply(JSON.parse(raw))))
 }catch{res.writeHead(409).end('{"error":"Invalid or stale change. Refresh."}')}
}).listen(4781,'127.0.0.1')
