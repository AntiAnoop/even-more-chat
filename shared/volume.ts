export const volumes=[100,1000,10000,100000,1000000] as const
export const scenarios=['Typical day','Provider outage','Slow delivery'] as const
export type Scenario=typeof scenarios[number]

// Deterministic synthetic events only. No network, contacts or stored messages.
export function simulateVolume(total:number,scenario:Scenario){
 if(!volumes.some(n=>n===total)||!scenarios.includes(scenario))throw RangeError('Unsupported simulation')
 // Scale a fixed cohort of 100 without allocating individual recipients.
 const unit=total/100,outage=scenario==='Provider outage',slow=scenario==='Slow delivery'
 return {
   blocked:5*unit,queued:outage?90*unit:0,unknown:outage?5*unit:0,
   failed:outage?0:2*unit,sent:outage?0:(slow?50:3)*unit,
   delivered:outage?0:(slow?23:20)*unit,read:outage?0:(slow?20:70)*unit
 }
}
