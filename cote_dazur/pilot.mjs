import {start,end,smooth} from './route.mjs'
import {advance,reset,tangent,followRoad} from './drive.mjs'
import {recording} from './replay.mjs'

// Limit lateral acceleration, then propagate each braking point upstream.
export function demonstration(){
  const limit=[]
  for(let s=end;s>=start;s--){
    const curvature=Math.abs(tangent(s+4)-tangent(s-4))*Math.cos(tangent(s))/8
    const village=smooth(160,310,s)-smooth(540,690,s)
    limit[s-start]=Math.min(49-village*28,Math.sqrt(6.3/curvature),
      Math.sqrt((limit[s-start+1]??49)**2+10))
  }
  const car=reset(),tape=recording(car)
  while(car.s<end){
    const {s,speed}=car
    const turn=followRoad(car)
    const target=limit[Math.min(end,Math.floor(s+speed*.32))-start]
    const error=target-speed
    const gas=Math.min(1,Math.max(0,.24+error*.52))
    const brake=Math.min(1,Math.max(0,(-error-.55)*.36))
    advance(car,1/30,{turn,gas,brake},tape.capture)
  }
  while(!car.finished)advance(car,1/30,{},tape.capture)
  return tape.review(car)
}
