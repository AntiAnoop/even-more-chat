export type Vault={read():Promise<string|null>,save(token:string):Promise<void>,clear():Promise<void>}
type Failure={code?:string,status?:number}
type Rotation={error:Failure|null,data:{session:{refresh_token:string}|null}}
const terminal=new Set(['refresh_token_not_found','refresh_token_already_used','session_not_found','session_expired','user_banned','user_not_found'])
export async function restoreSaved(vault:Vault,rotate:(token:string)=>Promise<Rotation>){
 try{
   const token=await vault.read()
   if(!token)return 'empty'
   const {error,data}=await rotate(token)
   if(error){
     if(!terminal.has(error.code??''))return 'retry'
     await vault.clear()
     return 'expired'
   }
   if(!data.session?.refresh_token)return 'retry'
   await vault.save(data.session.refresh_token)
   return 'ready'
 }catch{return 'retry'}
}