// What someone typed and has not sent. Kept in memory only, so it survives closing a chat or losing the connection.
// Only their own words are here, never a customer's. An unconfirmed send keeps its ID, so trying again cannot send twice.
export type Draft={text:string,pending:{id:string,body:string}|null}
const kept=new Map<string,Draft>()
export const place=(workspace:string,thread:string,kind='reply')=>[workspace,thread,kind].join(':')
export const draftOf=(key:string)=>kept.get(key)
export const keepDraft=(key:string,draft:Draft)=>{if(draft.text||draft.pending)kept.set(key,draft);else kept.delete(key)}
// Signing out, switching workspace or a long pause drops everything. Losing a workspace drops what belongs to it.
export const dropDrafts=(except:string[]=[])=>{for(const key of [...kept.keys()])if(!except.includes(key.split(':')[0]))kept.delete(key)}
