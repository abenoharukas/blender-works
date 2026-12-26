import {loadR32} from './r32.js'
import {reset,advance} from './drive.mjs'
import {engine} from './engine.js'
import {distance,end,stops,stationAtDistance,start as origin} from './route.mjs'

const $=id=>document.getElementById(id)
const time=t=>Math.floor(t/60)+':'+(t%60).toFixed(2).padStart(5,'0')
export async function race(scene,cam){
  const pose=await loadR32(scene)
  const keys=new Set()
  let car=reset(),inside=false,sound,muted=false,state='ready'
  const testing=import.meta.env.DEV||new URLSearchParams(location.search).has('test')
  const total=distance(end),slider=$('position'),segment=$('segment')
  const storageKey='cote-dazur:r32:metres:v1'
  let practice=false,lastSave=0
  function save(){
    if(!testing)return
    try{
      if(car.s===end||car.s===origin)localStorage.removeItem(storageKey)
      else localStorage.setItem(storageKey,String(distance(car.s)))
    }catch{/* Storage may be disabled. The slider still works. */}
    lastSave=car.time
  }
  function relocate(s){
    car=reset(s)
    practice=s!==origin
    lastSave=0
    mode('ready')
    $('resume').hidden=true
    save()
  }
  if(testing){
    $('tools').hidden=false
    $('progress').parentElement.hidden=true
    slider.max=Math.floor(total)
    slider.oninput=()=>relocate(stationAtDistance(slider.valueAsNumber))
    slider.onpointerup=()=>slider.blur()
    segment.onkeydown=e=>{if(e.key==='Escape')segment.blur()}
    for(const [s,name] of stops)segment.add(new Option(name,s))
    segment.onchange=()=>{
      relocate(Number(segment.value))
      segment.blur()
    }
    try{
      const saved=Number(localStorage.getItem(storageKey))
      if(saved>0&&saved<total){
        $('resume').textContent='继续上次 · '+(saved/1000).toFixed(2)+' km'
        $('resume').hidden=false
        $('resume').onclick=()=>relocate(stationAtDistance(saved))
      }
    }catch{/* No saved run available. */}
    window.addEventListener('pagehide',()=>{if(car.s!==origin)save()})
  }
  function mode(next){
    if(state==='running'&&next!=='running')save()
    state=next
    $('status').textContent={ready:'按 W 或 ↑ 起步',running:'',paused:'已暂停 · 空格继续',finished:(practice?'试跑结束  ':'完赛  ')+time(car.time)+' · R 再来一局'}[state]
    $('pause').textContent=state==='running'?'暂停':'开始'
    keys.clear()
  }
  mode('ready')
  function start(){
    if(state==='finished')relocate(origin)
    $('resume').hidden=true
    slider.blur()
    mode('running')
    if(window.AudioContext){
      sound??=engine()
      sound.resume()
    }
  }
  $('pause').onclick=()=>state==='running'?mode('paused'):start()
  $('camera').onclick=()=>{
    inside=!inside
    $('camera').textContent=inside?'V　车尾':'V　车内'
  }
  $('sound').onclick=()=>{
    muted=!muted
    $('sound').textContent=muted?'M　开声音':'M　静音'
  }
  window.addEventListener('keydown',e=>{
    if(e.target===segment){
      if(!['KeyW','KeyS','KeyA','KeyD','KeyR'].includes(e.code))return
      segment.blur()
    }
    if(e.target===slider&&e.key.startsWith('Arrow'))return
    if(e.code==='Space'||e.code.startsWith('Arrow'))e.preventDefault()
    if(e.repeat)return
    if(e.code==='KeyV')$('camera').click()
    if(e.code==='KeyM')$('sound').click()
    if(e.code==='Space')$('pause').click()
    if(e.code==='KeyR')relocate(origin)
    if((e.code==='KeyW'||e.code==='ArrowUp')&&state==='ready')start()
    keys.add(e.code)
  })
  window.addEventListener('keyup',e=>keys.delete(e.code))
  window.addEventListener('blur',()=>{if(state==='running')mode('paused');sound?.update(car,false,inside)})
  const held=(a,b)=>keys.has('Key'+a)||keys.has('Arrow'+b)
  return (dt,yaw,pitch)=>{
    if(state==='running'){
      advance(car,dt,{gas:held('W','Up'),brake:held('S','Down'),turn:Number(held('D','Right'))-Number(held('A','Left'))})
      if(car.s>=end)mode('finished')
      else if(testing&&car.time-lastSave>=1)save()
    }
    sound?.update(car,state==='running'&&!muted,inside)
    cam.fov=inside?64:43+car.speed*.09
    cam.updateProjectionMatrix()
    pose(car,cam,inside,yaw,pitch)
    $('speed').textContent=Math.round(car.speed*3.6)
    $('gear').textContent='D'+car.gear
    $('rpm').style.width=car.rpm/80+'%'
    $('rpm').style.background=car.rpm>6500?'#ff6044':'#ffbc66'
    $('split').textContent=(practice?'试跑  ':'')+time(car.time)
    const [s,name]=stops.findLast(([v])=>v<=car.s)
    const metres=distance(car.s),percent=metres/total*100
    $('district').textContent=name
    $('km').textContent=(metres/1000).toFixed(2)+' / '+(total/1000).toFixed(2)+' km'
    if(testing){
      if(document.activeElement!==segment)segment.value=s
      slider.value=Math.round(metres)
      slider.style.setProperty('--p',percent+'%')
      $('percent').textContent=percent.toFixed(1)+'%'
    }else $('progress').style.width=percent+'%'
    return car.s
  }
}
