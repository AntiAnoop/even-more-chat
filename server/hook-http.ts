import {createServer} from 'node:http'
import {maxBytes,receiveFake} from './fake-hook.ts'

export function hookServer(key:Buffer,commit:Parameters<typeof receiveFake>[3]){
 const server=createServer({requestTimeout:10000,headersTimeout:5000,maxHeaderSize:4096},async(req,res)=>{
   res.setHeader('Cache-Control','no-store')
   res.setHeader('Content-Type','application/json')
   function finish(status:number){
     if(status!==200)res.setHeader('Connection','close')
     res.writeHead(status).end(JSON.stringify({mode:'synthetic',accepted:status===200}))
   }
   if(req.headers.origin!==undefined||req.headers.host!=='127.0.0.1:'+req.socket.localPort)return finish(403)
   if(req.url!=='/v1/fake/inbound')return finish(404)
   if(req.method!=='POST')return finish(405)
   if(req.headers['content-type']!=='application/json'||req.headers['content-encoding'])return finish(415)
   if(Number(req.headers['content-length'])>maxBytes)return finish(413)
   const signature=req.headers['x-fake-signature']
   if(typeof signature!=='string')return finish(401)
   try{
     const chunks:Buffer[]=[]
     let bytes=0
     for await(const chunk of req.iterator({destroyOnReturn:false})){
       bytes+=chunk.length
       if(bytes>maxBytes)return finish(413)
       chunks.push(chunk)
     }
     finish(await receiveFake(Buffer.concat(chunks,bytes),signature,key,commit))
   }catch{finish(503)}
 })
 server.maxConnections=16
 return server
}