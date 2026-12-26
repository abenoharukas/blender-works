// Longitudinal coordinate in metres. The original village is near station 424.
export const start=-4000,end=4400,duration=450
export const stops=[
  [start,'松林小径'],[-3200,'石灰岩山口'],[-2330,'山腰拱廊'],[-1520,'悬崖公路'],
  [-530,'海湾长坡'],[-160,'货轮海湾'],[305,'渔村码头'],[530,'渔村出口'],[1190,'山间花田'],
  [2180,'红岩海岸'],[3150,'海角灯塔'],[3810,'落日长湾']
]
export function smooth(a,b,s){
  const t=Math.min(1,Math.max(0,(s-a)/(b-a)))
  return t*t*(3-2*t)
}
export const inland=s=>1-smooth(-2590,-2220,s)+smooth(960,1250,s)-smooth(1860,2200,s)
export const bay=s=>smooth(-440,285,s)-smooth(563,1100,s)
const {sin}=Math
export function x(s){
  const harbour=smooth(10,300,s)-smooth(530,880,s)
  return (1-harbour)*(65*sin(s/165)+17*sin(s/47)+9*sin(s/95))+harbour*(s-424)*.24
}
const heights=[[-4200,44],[-3650,54],[-2900,102],[-2350,86],[-1540,47],[-880,61],
  [260,5],[580,5],[1350,55],[1810,49],[2340,28],[2790,54],[3300,17],[3700,32],[4450,8]]
export function y(s){
  for(let i=1;i<heights.length;i++){
    const [a,h]=heights[i-1], [b,k]=heights[i]
    if(s<=b)return h+(k-h)*smooth(a,b,s)
  }
  return heights.at(-1)[1]
}
// Integrate arc length and local pace. Ease off through the village and bends.
const metres=[0],seconds=[0]
for(let i=start+1;i<=end;i++){
  const d=Math.hypot(1,x(i)-x(i-1),y(i)-y(i-1))
  const weight=1+.65*bay(i)+.22*inland(i)+16*Math.abs(x(i+1)-2*x(i)+x(i-1))
  metres.push(metres.at(-1)+d)
  seconds.push(seconds.at(-1)+d*weight)
}
const scale=duration/seconds.at(-1)
const sample=(arr,s)=>arr[Math.floor(s-start)]+(s-Math.floor(s))*((arr[Math.ceil(s-start)]-arr[Math.floor(s-start)]))
export const elapsed=s=>sample(seconds,s)*scale
export const distance=s=>sample(metres,s)
export const station=t=>t>=duration?end:lookup(seconds,t/scale)
export const stationAtDistance=m=>lookup(metres,m)
function lookup(table,goal){
  if(goal<=0)return start
  if(goal>=table.at(-1))return end
  let lo=0,hi=table.length-1
  while(hi-lo>1){
    const mid=(lo+hi)>>1
    if(table[mid]<=goal)lo=mid
    else hi=mid
  }
  return start+lo+(goal-table[lo])/(table[hi]-table[lo])
}
