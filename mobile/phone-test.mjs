// Prepares this checkout for the Android test build. Run on a throwaway copy: it changes app.json and makes android/.
import {execFileSync} from 'node:child_process'
import {readFileSync,writeFileSync} from 'node:fs'
import {buildInside} from './inside/build.mjs'
const app=JSON.parse(readFileSync('app.json','utf8'))
Object.assign(app.expo,{name:'Even more Chat Test',slug:'crm-test',version:'0.1.0',icon:'./mobile/icon.png'})
app.expo.android={package:'app.crmtest.phone',versionCode:Number(process.env.GITHUB_RUN_NUMBER??1),adaptiveIcon:{foregroundImage:'./mobile/icon-front.png',backgroundColor:'#1CB355'},allowBackup:false}
writeFileSync('app.json',JSON.stringify(app))
execFileSync('npx',['expo','prebuild','--platform','android','--no-install'],{stdio:'inherit',env:{...process.env,CI:'1'}})
// The demo on a home network has no https. Only this test build may use plain http.
const file='android/app/src/main/AndroidManifest.xml',before=readFileSync(file,'utf8'),after=before.replace(/<application (?![^>]*usesCleartextTraffic)/,'<application android:usesCleartextTraffic="true" ')
if(after===before)throw Error('The manifest is not as expected')
writeFileSync(file,after)
// The practice demo itself, so the app also works without a computer.
await buildInside('android/app/src/main/assets/inside')
