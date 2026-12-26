import {start,end,x,y} from './route.mjs'

const clamp=(v,a,b)=>Math.max(a,Math.min(b,v))
const ratios=[3.21,1.93,1.30,1,.78]
export const tangent=s=>Math.atan((x(s+1)-x(s-1))/2)
export function reset(s=start){
  return {s,offset:1.6,heading:tangent(s),speed:0,steer:0,roll:0,
    assist:0,pitch:0,lean:0,gear:1,rpm:900,shift:0,time:0,load:0,brake:false,contact:false}
}

// Fixed maximum step keeps steering and rail contact stable on slow frames.
export function advance(car,dt,input){
  while(dt>0 && car.s<end){
    const h=Math.min(dt,1/120)
    dt-=h
    const {s,speed}=car
    const road=tangent(s),grade=(y(s+1)-y(s-1))*.5
    const ease=rate=>1-Math.exp(-rate*h)
    car.steer+=(input.turn-car.steer)*ease(input.turn?6.5:11)
    // Look about a second ahead. Estimate lateral demand at the current
    // speed, reserving some tyre grip for steering corrections.
    const ahead=clamp(speed*1.1,12,55)*Math.cos(road)
    const curve=Math.abs(tangent(s+ahead)-road)*Math.cos(road)/ahead
    const corner=clamp((speed*speed*curve-6)/6,0,1)
    const hardTurn=clamp((Math.abs(car.steer)-.68)/.32,0,1)*clamp((speed-19)/18,0,1)
    car.assist+=(Math.max(corner,hardTurn*.72)-car.assist)*ease(7)
    car.brake=input.brake||car.assist>.15
    car.shift=Math.max(0,car.shift-h)
    // Wheel circumference 2.00 m, final drive 4.11.
    const revs=()=>speed*123.3*ratios[car.gear-1]
    if(!car.shift){
      const old=car.gear
      if(revs()>7200 && old<5)car.gear++
      else if(revs()<3300 && old>1)car.gear--
      if(old!==car.gear)car.shift=.22
    }
    car.load=input.gas&&!input.brake&&!car.shift?clamp(1-car.assist*6.7,0,1):0
    car.rpm+=(Math.max(900+car.load*1800,revs())-car.rpm)*(1-Math.exp(-17*h))
    const drive=car.load*Math.min(6.4,150/Math.max(speed,1))
    const drag=.45+.00042*speed*speed+9.81*grade*Math.cos(road)
    const braking=input.brake?11:car.brake?(car.assist-.15)*8:0
    const acceleration=drive-drag-braking
    car.speed=clamp(speed+h*acceleration,0,69)
    const push=(car.speed-speed)/h
    car.pitch+=(push*.0016-car.pitch)*ease(8)
    // Mild self-alignment when releasing steering. Tyre grip limits yaw rate.
    const error=car.heading-road
    const rate=car.steer*Math.min(speed*.15,1.03,24/Math.max(speed,1))-error*4.6
    const grip=12/Math.max(speed,1)
    const lateral=speed*clamp(rate,-grip,grip)
    car.lean+=(lateral*.0025-car.lean)*ease(7)
    car.heading=road+clamp(error+clamp(rate,-grip,grip)*h,-.52,.52)
    const ds=car.speed*h/Math.hypot(1,grade*Math.cos(car.heading))
    car.roll=(car.roll+ds/.319)%(2*Math.PI)
    car.s=Math.min(end,s+ds*Math.cos(car.heading))
    car.offset+=ds*Math.sin(car.heading)-(x(car.s)-x(s))
    const angle=tangent(car.s)
    const margin=(.94+2.25*Math.abs(Math.sin(car.heading-angle)))/Math.cos(angle)
    const limit=4.78-margin
    car.contact=Math.abs(car.offset)>limit
    if(car.contact){
      car.offset=Math.sign(car.offset)*limit
      car.speed*=Math.exp(-Math.abs(car.heading-angle)*.85-1.2*h)
      car.heading=angle
    }
    car.time+=h
  }
}
