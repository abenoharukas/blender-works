import {demonstration} from './pilot.mjs'
import {recording,direct,views} from './replay.mjs'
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
  let tape=recording(car),film=null,hideTimer
  const cinema=$('cinema'),timeline=$('film')
  function reveal(){
    clearTimeout(hideTimer)
    cinema.classList.remove('quiet')
    if(film?.playing&&!film.dragging)hideTimer=setTimeout(()=>cinema.classList.add('quiet'),2800)
  }
  function play(on){
    film.playing=on
    if(on&&film.time>=film.duration)film.time=0
    $('transport').textContent=on?'暂停':film.time>=film.duration?'重播':'播放'
    reveal()
  }
  $('review').onclick=()=>{
    if(!car.time||film)return
    screenFilm(tape.review(car),'精彩回放')
  }
  $('demo').onclick=()=>{
    if(film)return
    if(window.AudioContext)sound??=engine()
    screenFilm(demonstration(),'自动驾驶')
  }
  function screenFilm(run,title){
    if(state==='running')mode('paused')
    film={...run,time:0,view:0}
    $('filmTitle').textContent=title
    timeline.max=film.duration
    $('lengthFilm').textContent=time(film.duration)
    document.activeElement?.blur()
    $('race').hidden=true
    cinema.hidden=false
    $('director').textContent='V　自动'
    sound?.resume()
    play(true)
  }
  $('leave').onclick=()=>{
    film=null
    reveal()
    cinema.hidden=true
    $('race').hidden=false
    keys.clear()
  }
  $('director').onclick=()=>{
    film.view=(film.view+1)%views.length
    $('director').textContent='V　'+views[film.view]
    reveal()
  }
  $('filmSound').onclick=()=>$('sound').click()
  $('transport').onclick=()=>play(!film.playing)
  function seekFilm(seconds){
    film.time=Math.max(0,Math.min(film.duration,seconds))
    if(!film.dragging)play(film.playing&&film.time<film.duration)
  }
  $('rewind').onclick=()=>seekFilm(film.time-5)
  $('forward').onclick=()=>seekFilm(film.time+5)
  // Freeze the playback clock during a scrub, preserving the user's play/pause choice.
  timeline.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return
    film.dragging=true
    reveal()
  }
  timeline.oninput=()=>seekFilm(timeline.valueAsNumber)
  function release(e){
    if(!film?.dragging||!e.isPrimary)return
    film.dragging=false
    seekFilm(timeline.valueAsNumber)
  }
  window.addEventListener('pointerup',release)
  window.addEventListener('pointercancel',release)
  window.addEventListener('pointermove',()=>{if(film)reveal()})
  window.addEventListener('pointerdown',()=>{if(film)reveal()})
  function project(dt){
    if(film.playing&&!film.dragging){
      film.time=Math.min(film.duration,film.time+dt)
      if(film.time>=film.duration)play(false)
    }
    const frame=film.sample(film.time)
    const shot=film.view?{name:views[film.view]}:film.shots.findLast(c=>c.start<=film.time)
    const cabin=shot.name==='车内'
    pose(frame,cam,cabin,0,0)
    if(cabin){
      cam.fov=64
      cam.updateProjectionMatrix()
    }
    const gain=cabin?1:direct(cam,frame,shot)
    const fade=frame.stoppedAt==null?1:Math.min(1,(film.duration-film.time)/.7)
    sound?.update(frame,film.playing&&!film.dragging&&!muted,cabin,gain*fade)
    $('shot').textContent=shot.name
    $('location').textContent=stops.findLast(([v])=>v<=frame.s)[1]+'　'+Math.round(frame.speed*3.6)+' km/h'
    $('now').textContent=time(film.time)
    if(!film.dragging)timeline.value=film.time
    timeline.style.setProperty('--p',film.time/film.duration*100+'%')
    return frame.s
  }
  const testing=import.meta.env.DEV||new URLSearchParams(location.search).has('test')
  const total=distance(end),slider=$('position'),segment=$('segment')
  const storageKey='cote-dazur:r32:metres:v1'
  let practice=false,lastSave=0
  function save(){
    if(!testing)return
    try{
      if(car.s>=end||car.s===origin)localStorage.removeItem(storageKey)
      else localStorage.setItem(storageKey,String(distance(car.s)))
    }catch{/* Storage may be disabled. The slider still works. */}
    lastSave=car.time
  }
  function relocate(s){
    car=reset(s)
    tape=recording(car)
    $('review').hidden=true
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
    $('status').textContent={ready:'按 W 或 ↑ 起步',running:'',paused:'已暂停 · 空格继续',finished:(practice?'试跑结束  ':'完赛  ')+time(car.finishTime??car.time)+' · P 精彩回放 · R 重来'}[state]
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
    $('filmSound').textContent=muted?'M　开声音':'M　静音'
    $('sound').textContent=muted?'M　开声音':'M　静音'
  }
  window.addEventListener('keydown',e=>{
    if(film){
      if(e.code==='Space'||e.code.startsWith('Arrow'))e.preventDefault()
      if(e.code==='ArrowLeft'||e.code==='ArrowRight'){
        seekFilm(film.time+(e.code==='ArrowLeft'?-5:5))
        return
      }
      if(e.repeat)return
      reveal()
      if(e.code==='Escape'||e.code==='KeyP')$('leave').click()
      else if(e.code==='Space')$('transport').click()
      else if(e.code==='KeyV')$('director').click()
      else if(e.code==='KeyM')$('sound').click()
      return
    }
    if(e.code==='KeyB'&&!e.repeat){$('demo').click();return}
    if(e.code==='KeyP'&&!e.repeat){$('review').click();return}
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
  window.addEventListener('blur',()=>{if(film){film.dragging=false;play(false)}if(state==='running')mode('paused');sound?.update(car,false,inside)})
  const held=(a,b)=>keys.has('Key'+a)||keys.has('Arrow'+b)
  return (dt,yaw,pitch)=>{
    if(film)return project(dt)
    if(state==='running'){
      advance(car,dt,{gas:held('W','Up'),brake:held('S','Down'),turn:Number(held('D','Right'))-Number(held('A','Left'))},tape.capture)
      $('review').hidden=!car.time
      if(car.finished)mode('finished')
      else if(testing&&car.time-lastSave>=1)save()
    }
    const gain=car.stoppedAt==null?1:Math.max(0,1-(car.time-car.stoppedAt)/1.4)
    sound?.update(car,state==='running'&&!muted,inside,gain)
    cam.fov=inside?64:43+car.speed*.09
    cam.updateProjectionMatrix()
    pose(car,cam,inside,yaw,pitch)
    $('speed').textContent=Math.round(car.speed*3.6)
    $('gear').textContent='D'+car.gear
    $('rpm').style.width=car.rpm/80+'%'
    $('rpm').style.background=car.rpm>6500?'#ff6044':'#ffbc66'
    $('split').textContent=(practice?'试跑  ':'')+time(car.finishTime??car.time)
    const [s,name]=stops.findLast(([v])=>v<=car.s)
    const metres=distance(Math.min(end,car.s)),percent=metres/total*100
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
