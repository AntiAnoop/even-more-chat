import type {Graph,Step} from './automation'
// Phones edit the same automation as a list of steps.
export const drawable=false
export default function FlowCanvas(_:{graph:Graph,set:(g:Graph)=>void,picked:string,pick:(id:string)=>void,about:(s:Step)=>string,starts:string,types:Step['type'][],busy:boolean,visited:Set<string>}){return null}
