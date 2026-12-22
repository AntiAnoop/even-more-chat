import React from 'react'
import {icons} from './icons'
import {doodles,tile} from './doodles'
// Browser version. Phones use Wallpaper.native.tsx.
export default function Wallpaper({tint}:{tint:string}){
 const art=doodles.map(([name,x,y,turn])=>`<path transform="translate(${x} ${y}) rotate(${turn} 12 12)" d="${icons[name]}"/>`).join('')
 const url=encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${tile}" height="${tile}" fill="${tint}">${art}</svg>`)
 return <div aria-hidden style={{position:'absolute',inset:0,opacity:.07,pointerEvents:'none',backgroundImage:`url("data:image/svg+xml,${url}")`}}/>
}
