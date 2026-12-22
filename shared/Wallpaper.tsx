import React from 'react'
import {doodles,tile} from './doodles'
// Browser version. Phones use Wallpaper.native.tsx.
export default function Wallpaper({tint}:{tint:string}){
 const art=doodles.map(({path,x,y,turn})=>`<path transform="translate(${x} ${y}) rotate(${turn} 12 12)" d="${path}"/>`).join('')
 const url=encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${tile}" height="${tile}" fill="none" stroke="${tint}" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">${art}</svg>`)
 return <div aria-hidden style={{position:'absolute',inset:0,pointerEvents:'none',backgroundImage:`url("data:image/svg+xml,${url}")`}}/>
}
