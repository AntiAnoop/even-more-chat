import {fileURLToPath} from 'node:url'
import {writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {build} from 'vite'
// Makes the page that runs the practice demo inside the test app: one script and one empty page, nothing to download.
const here=name=>fileURLToPath(new URL(name,import.meta.url))
export async function buildInside(folder){
 const outDir=resolve(folder)
 await build({configFile:false,root:here('.'),logLevel:'error',publicDir:false,assetsInclude:['**/*.data','**/*.wasm'],
  plugins:[{name:'no-node',enforce:'pre',resolveId:id=>id.startsWith('node:')?here('node.ts'):null,
   // The engine would otherwise pack its own copies of the two files that main.ts already hands to it.
   transform:(code,id)=>id.includes('/pglite/dist/')&&id.endsWith('.js')?code.replaceAll('import.meta.url','"file:///inside/"'):null}],
  build:{outDir,emptyOutDir:true,target:'chrome100',chunkSizeWarningLimit:1e6,lib:{entry:here('main.ts'),formats:['iife'],name:'inside',fileName:()=>'inside.js'}}})
 writeFileSync(outDir+'/index.html',`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src file: 'wasm-unsafe-eval'"><script src="inside.js"></script>`)
}
if(import.meta.main)await buildInside(process.argv[2])
