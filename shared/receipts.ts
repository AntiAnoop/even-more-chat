import type {IconName} from './icons'
type State='queued'|'sending'|'unknown'|'sent'|'cancelled'
export type Progress='failed'|'delivered'|'read'|null
type Mark={icon:IconName,label:string,bad?:boolean,seen?:boolean}
// One tick means accepted, two mean delivered, two blue ones mean read. In practice mode the simulator reports them.
const marks:Record<State,Mark>={
 queued:{icon:'clock',label:'Queued'},
 sending:{icon:'clock',label:'Sending'},
 sent:{icon:'tick',label:'Accepted by simulator'},
 unknown:{icon:'alert',label:'Not confirmed · do not resend',bad:true},
 cancelled:{icon:'alert',label:'Not sent',bad:true}
}
export const markOf=(state:State,progress:Progress):Mark=>state!=='sent'||!progress?marks[state]:
 progress==='failed'?{icon:'alert',label:'Not delivered',bad:true}:progress==='read'?{icon:'ticks',label:'Read (simulated)',seen:true}:{icon:'ticks',label:'Delivered (simulated)'}
