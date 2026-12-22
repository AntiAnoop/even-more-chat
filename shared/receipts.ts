import type {IconName} from './icons'
// One tick only ever means accepted. Delivered and read are not reported in practice mode, so they are never shown.
export const marks:Record<'queued'|'sending'|'unknown'|'sent'|'cancelled',{icon:IconName,label:string,bad?:boolean}>={
 queued:{icon:'clock',label:'Queued'},
 sending:{icon:'clock',label:'Sending'},
 sent:{icon:'tick',label:'Accepted by simulator · delivery not reported'},
 unknown:{icon:'alert',label:'Not confirmed · do not resend',bad:true},
 cancelled:{icon:'alert',label:'Not sent',bad:true}
}
