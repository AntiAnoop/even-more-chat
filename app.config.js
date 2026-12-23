// Stops a build whose settings are wrong. The settings themselves are in app.json.
const {app}=require('./web/site.ts')
module.exports=({config})=>{app(process.env);return config}
