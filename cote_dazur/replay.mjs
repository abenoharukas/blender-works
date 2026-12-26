import {x,y,smooth} from './route.mjs'
import {tangent} from './drive.mjs'

// Keep wheel rotation unwrapped. At race speeds it can turn more than
// a full revolution between two samples.
const continuous=['s','offset','heading','speed','steer','roll','pitch','lean','rpm','load']
export function recording(initial){
  const frames=[{...initial}]
  let next=1
  function capture(car){
    if(car.time<next/30)return
    frames.push({...car})
    next++
  }
  function review(last){
    const samples=frames.slice()
    if(last.time>samples.at(-1).time)samples.push({...last})
    function sample(time){
      let lo=0,hi=samples.length-1
      while(hi-lo>1){
        const mid=(lo+hi)>>1
        if(samples[mid].time<=time)lo=mid
        else hi=mid
      }
      const a=samples[lo],b=samples[hi]
      if(time>=b.time)return {...b}
      const f=(time-a.time)/(b.time-a.time)
      const car={...a,time}
      for(const key of continuous)car[key]+=f*(b[key]-a[key])
      return car
    }
    return {sample,duration:last.time,shots:cut(samples)}
  }
  return {capture,review}
}

// Roadside tripods [station, lateral position, height]. Keep inside the
// barriers, including the gallery where the ceiling is only 7.5 m high.
const tripods=[
  [-3955,-4.6,1.1],[-3510,4.6,4],[-3080,-4.6,2],[-2580,4.6,4.5],
  [-2175,-4.6,1.2],[-1650,4.6,3],[-1120,-4.6,1.6],[-620,4.6,4],
  [-65,-4.6,3.2],[421,4.6,2.2],[855,-4.6,1.1],[1390,4.6,4],
  [1840,-4.6,2],[2340,4.6,3],[2780,-4.6,1.3],[3280,4.6,4],
  [3830,-4.6,2.4],[4390,-4.6,1.5]
]
// Bends with a clear approach across the frame. Hold a long lens on
// the empty road, then pick up the approaching car and pan through the pass.
const approaches=new Set([-3080,-620,2340,2780])
const sequence=['车头特写','追随','领航','俯拍','侧后特写','追随']
function cut(samples){
  // Build once against race time so scrubbing always restores the same cut.
  const shots=[]
  let cursor=0,index=0
  function fill(until){
    const count=Math.max(1,Math.round((until-cursor)/4.6))
    for(let i=0;i<count;i++){
      shots.push({start:cursor+(until-cursor)*i/count,name:sequence[index++%sequence.length]})
    }
    cursor=until
  }
  for(const tripod of tripods){
    const at=samples.findIndex(frame=>frame.s>=tripod[0])
    if(at<=0)continue
    const pass=samples[at]
    if(pass.speed<6)continue
    let a=at,b=at
    while(a>0&&pass.s-samples[a-1].s<46&&pass.time-samples[a-1].time<2.5)a--
    while(b+1<samples.length&&samples[b+1].s-pass.s<38&&samples[b+1].time-pass.time<1.9)b++
    let hold
    if(approaches.has(tripod[0])&&pass.time-cursor>7){
      const first=samples.findIndex(frame=>frame.time>=pass.time-5.2)
      const aim=samples.find(frame=>frame.time>=pass.time-1.25)
      const [station,side]=tripod
      const bearing=frame=>Math.atan2(x(frame.s)+frame.offset-x(station)-side,station-frame.s)
      if(Math.abs(bearing(samples[first])-bearing(aim))>.24&&station-aim.s>14){
        a=first
        hold={s:aim.s,offset:aim.offset,time:aim.time}
      }
    }
    const start=samples[a].time
    if(start<cursor||samples[b].time-start<1.25)continue
    if(start-cursor>=1.6)fill(start)
    else if(!shots.length&&samples[0].s<pass.s-50)continue
    shots.push({start:shots.length?start:0,name:hold?'弯道远景':'路旁摇摄',tripod,hold})
    cursor=samples[b].time
  }
  const end=samples.at(-1).time
  const finish=samples.at(-1).finishTime
  if(finish!=null&&end>cursor){
    if(finish>cursor)fill(finish)
    shots.push({start:Math.max(cursor,finish),name:'追随'})
  }else if(!shots.length||end-cursor>1)fill(end)
  return shots
}

export const views=['自动','追随','领航','车头特写','侧后特写','俯拍','车内']
export function direct(cam,car,shot){
  const {s,offset,heading,time}=car
  const cx=x(s)+offset,cz=-s,cy=y(s)
  const angle=.7*tangent(s)+.3*heading
  let fov=40,gain=1
  const drift=Math.sin(time*.64)
  if(shot.tripod){
    const [station,lateral,height]=shot.tripod
    cam.position.set(x(station)+lateral,y(station)+height,-station)
    const range=Math.hypot(cam.position.x-cx,cam.position.z-cz,height-.7)
    fov=Math.min(78,14+220/range)
    gain=Math.min(1,10/(range+3))
  }else{
    // Signed distance ahead, lateral dolly, height and vertical field of view.
    const rigs={
      '领航':[7.8+drift,-2.2,1.18+.28*drift,31],
      '追随':[-8.6,1.35*drift,2.65,40],
      '车头特写':[4.56+.4*drift,.84+.34*drift,.65+.12*drift,34],
      '侧后特写':[-4.4,-2.25+.36*drift,1.02,37],
      '俯拍':[-10,2.8*drift,6.7,43]
    }
    const [forward,side,h,lens]=rigs[shot.name]
    const station=s+forward*Math.cos(angle)-side*Math.sin(angle)
    const lateral=cx+forward*Math.sin(angle)+side*Math.cos(angle)-x(station)
    cam.position.set(x(station)+Math.max(-4.45,Math.min(4.45,lateral)),y(station)+h,-station)
    fov=lens
  }
  const focus=shot.name==='车头特写'?1.5:shot.name==='侧后特写'?-1.1:0
  if(shot.hold){
    const {hold,start}=shot
    const pan=smooth(hold.time-.85,hold.time+.4,time)
    const blend=(a,b)=>a+(b-a)*pan
    cam.lookAt(blend(x(hold.s)+hold.offset,cx),blend(y(hold.s),cy)+.72,-blend(hold.s,s))
    // Keep the same horizontal framing on different screen shapes.
    const lens=2*Math.atan(Math.tan(11*Math.PI/180)/Math.max(1.6,cam.aspect))*180/Math.PI
    fov=blend(lens,fov)
    gain*=smooth(start+.95,start+2.65,time)
  }else cam.lookAt(cx+focus*Math.sin(heading),y(s+focus*Math.cos(heading))+.72,cz-focus*Math.cos(heading))
  cam.fov=Math.min(105,2*Math.atan(Math.tan(fov*Math.PI/360)*Math.max(1,1.6/cam.aspect))*180/Math.PI)
  cam.updateProjectionMatrix()
  return gain
}
