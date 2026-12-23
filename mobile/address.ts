// The demo has no real sign-in, so the test app only ever talks to a computer on the same home network.
export function address(text:string){
 const parts=text.trim().replace(/^http:\/\//,'').replace(/(:54321)?\/?$/,'').split('.')
 if(parts.length!==4||parts.some(p=>!/^(0|[1-9]\d{0,2})$/.test(p)||Number(p)>255))return null
 const [a,b]=parts.map(Number)
 return a===10||(a===172&&b>=16&&b<=31)||(a===192&&b===168)?parts.join('.'):null
}
