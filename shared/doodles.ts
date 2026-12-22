// Our own small line drawings for the chat background, each in a 24 by 24 box. Repeats every 252 points.
const art=[
 'M12 3l2.6 5.6 6 .7-4.4 4.2 1.1 6L12 16.6 6.7 19.5l1.1-6L3.4 9.3l6-.7z',
 'M12 20C5 15 3 11.500 3 8.500A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 9 1.500C21 11.500 19 15 12 20z',
 'M4 9h12v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM16 10h2a2.500 2.500 0 0 1 0 5h-2M8 3v3M12 3v3',
 'M7 18a4 4 0 0 1 0-8 5.500 5.500 0 0 1 10.500 1.500A3.300 3.300 0 0 1 17 18z',
 'M12 6C9 4 6 4 3 5v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1zM12 6v14',
 'M3 4l18 8-18 8 3-8zM6 12h15',
 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8.500 14a4 4 0 0 0 7 0M9 9.500v.5M15 9.500v.5',
 'M12 3L2 8l10 5 10-5zM6 10v6c3 3 9 3 12 0v-6M22 8v7',
 'M9 18V5l10-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM19 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
 'M4 20C4 10 10 4 20 4c0 10-6 16-16 16zM4 20l9-9',
 'M20 14A8.500 8.500 0 0 1 10 4a8.500 8.500 0 1 0 10 10z',
 'M4 8h16v12H4zM3 8h18M12 8v12M12 8c-4 0-6-5-3-5 2 0 3 5 3 5zM12 8c4 0 6-5 3-5-2 0-3 5-3 5z',
 'M4 7h4l1.500-2h5L16 7h4v12H4zM12 16a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7z',
 'M13 2L5 13h6l-1 9 9-12h-6z',
 'M4 5h16v11H11l-5 4v-4H4zM8 9h8M8 12h5',
 'M12 21s7-6.500 7-11a7 7 0 0 0-14 0c0 4.500 7 11 7 11zM12 12.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z',
 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600L7 7M17 17l1.400 1.400M5.600 18.400L7 17M17 7l1.400-1.400'
]
export const tile=252
const cells=7,step=tile/cells
// Every other row is shifted. Whatever crosses the edge is drawn on both sides, so the tiles join up.
export const doodles=Array.from({length:cells*cells},(_,i)=>{
 const row=Math.floor(i/cells),sway=(n:number)=>i*n%7-3
 return {path:art[(i*5+row*3)%art.length],x:i%cells*step+(row%2)*step/2+sway(3)*1.6,y:row*step+6+sway(5)*1.6,turn:sway(4)*11}
}).flatMap(d=>[-tile,0,tile].flatMap(dx=>[-tile,0,tile].map(dy=>({...d,x:d.x+dx,y:d.y+dy})))).filter(d=>d.x>-30&&d.x<tile+6&&d.y>-30&&d.y<tile+6)
