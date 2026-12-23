// Builds what the server needs: the web app for the chosen address, and the worker without node_modules. PDFs are read in a second file, which is loaded only for one.
import {build} from 'vite'
import {fileURLToPath} from 'node:url'
const root=fileURLToPath(new URL('..',import.meta.url)),out=process.argv[2]??root+'dist/server'
if(!process.env.VITE_SUPABASE_URL)throw Error('VITE_SUPABASE_URL is missing. A server build needs its own address.')
await build({root:root+'web',configFile:root+'web/vite.config.ts',logLevel:'warn',build:{outDir:out+'/web',emptyOutDir:true}})
await build({root,configFile:false,logLevel:'warn',ssr:{noExternal:true,external:['pg-native']},build:{ssr:true,outDir:out+'/worker',emptyOutDir:true,rollupOptions:{input:{worker:root+'server/worker.ts','pdf-thread':root+'server/pdf-thread.ts'},output:{entryFileNames:'[name].mjs',chunkFileNames:'[name]-[hash].mjs'}}}})
