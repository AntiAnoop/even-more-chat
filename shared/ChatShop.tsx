import type {Place} from './ChatFiles'
import {z} from 'zod'

// What a product looked like when it was sent.
export const productFrame=z.object({id:z.uuid(),name:z.string(),price:z.number(),image:z.boolean()})
type Tool=Place & {linked:boolean,close:()=>void,changed:()=>void}
export function SendProduct(_:Tool){return null}
export function NewOrder(_:Tool){return null}
export function ProductView(_:Place & {message:string,product:z.infer<typeof productFrame>}){return null}
