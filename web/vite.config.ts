import {defineConfig,loadEnv} from 'vite'
import {lockTo,site} from './site.ts'
import {pages} from './pages.ts'
export default defineConfig(({mode})=>{
 const live=site({...loadEnv(mode,import.meta.dirname,'VITE_'),...process.env})
 return {resolve:{alias:{'react-native':'react-native-web'}},server:{strictPort:true,fs:{allow:['.','../shared','../node_modules']}},
  plugins:live?[{name:'live-site',transformIndexHtml:html=>lockTo(html,live),
   generateBundle(){for(const [fileName,source] of Object.entries(pages(live)))this.emitFile({type:'asset',fileName,source})}}]:[]}
})
