import type {Place} from './ChatFiles'

// Suggests an answer, or sums up the chat. write puts words in the message box; only a person sends them.
export function Suggest(_:Place & {close:()=>void,write:(text:string)=>void}){return null}
export function Summary(_:Place & {close:()=>void}){return null}
