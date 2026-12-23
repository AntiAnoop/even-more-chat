import {fileURLToPath} from 'node:url'
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {build} from 'vite'
// Makes the page that runs the practice demo inside the test app: one script and one empty page, nothing to download.
const arrays=['ArrayBuffer','Uint8Array','Uint8ClampedArray','Uint16Array','Uint32Array','Int8Array','Int16Array','Int32Array','Float32Array','Float64Array','DecompressionStream','WebAssembly']
const here=name=>fileURLToPath(new URL(name,import.meta.url))
export async function buildInside(folder){
 const outDir=resolve(folder)
 await build({configFile:false,root:here('.'),logLevel:'error',publicDir:false,assetsInclude:['**/*.data','**/*.wasm'],
  plugins:[{name:'no-node',enforce:'pre',resolveId:id=>id.startsWith('node:')?here('node.ts'):null,
   // The engine would otherwise pack its own copies of the two files that main.ts already hands to it.
   transform:(code,id)=>id.includes('/pglite/dist/')&&id.endsWith('.js')?code.replaceAll('import.meta.url','"file:///inside/"'):
    // The PDF reader takes a worker for its own and would post to the page, which here belongs to the demo.
    // Its arrays come from server/pdf-limit.ts, which counts them. There is no thread here that could be ended.
    id.includes('/unpdf/dist/pdfjs')?`import {tools as counted} from ${JSON.stringify(here('../../server/pdf-limit.ts'))};const {${arrays.join()}}=counted;`+code.replace('this.initializeFromPort(self)','0'):null}],
  build:{outDir,emptyOutDir:true,target:'chrome100',chunkSizeWarningLimit:1e6,lib:{entry:here('main.ts'),formats:['iife'],name:'inside',fileName:()=>'inside.js'}}})
 // A page opened from a file may not start a worker from another file, so the script hands over its own text.
 const page=()=>{
  const app=text=>window.ReactNativeWebView.postMessage(text),worker=new Worker(URL.createObjectURL(new Blob(['('+inside+')()'])))
  worker.onmessage=e=>app(e.data);worker.onerror=e=>app(JSON.stringify({failed:String(e.message)}))
  document.addEventListener('message',e=>worker.postMessage(e.data))
 }
 writeFileSync(outDir+'/inside.js',`function inside(){${readFileSync(outDir+'/inside.js','utf8')}\n}\n(${page})()`)
 writeFileSync(outDir+'/index.html',`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src file: 'wasm-unsafe-eval'; worker-src blob:"><script src="inside.js"></script>`)
}
if(import.meta.main)await buildInside(process.argv[2])
