// A local rehearsal. The server still checks ownership on every practice RPC.
export type LinkState='disconnected'|'denied'|'connected'|'revoked'
export type LinkAction='allow'|'deny'|'revoke'
export function transition(state:LinkState,action:LinkAction):LinkState{
 if(state==='connected')return action==='revoke'?'revoked':state
 return action==='allow'?'connected':action==='deny'?'denied':state
}
export async function practiceEvent<T>(state:LinkState,request:string,run:(id:string)=>Promise<T>){
 if(state!=='connected')throw Error('Practice connection required')
 return run(request)
}
