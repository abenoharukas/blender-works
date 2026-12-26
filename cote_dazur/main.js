import * as T from 'three'
import {coast} from './coast.js'
import {x,y,start,end,stops,elapsed,distance,duration,station,inland,smooth} from './route.mjs'
const scene=new T.Scene(),cam=new T.PerspectiveCamera(45,1,.1,3600)
const renderer=new T.WebGLRenderer({antialias:true})
renderer.setPixelRatio(Math.min(devicePixelRatio,1.7))
renderer.shadowMap.enabled=true
renderer.shadowMap.type=T.PCFSoftShadowMap
document.body.append(renderer.domElement)
function resize(){
  renderer.setSize(innerWidth,innerHeight)
  cam.aspect=innerWidth/innerHeight
  cam.setFocalLength(50)
  if(cam.aspect<1)cam.fov=47
  cam.updateProjectionMatrix()
}
resize()
window.onresize=resize
scene.fog=new T.FogExp2(0xb5e5f6,.00212)
scene.add(new T.HemisphereLight(0xd4ecff,0x99ae84,1.88))
const sun=new T.DirectionalLight(0xfff4cd,2.75)
sun.castShadow=true
sun.shadow.mapSize.set(2048,2048)
Object.assign(sun.shadow.camera,{left:-90,right:90,top:90,bottom:-90,near:1,far:500})
sun.shadow.normalBias=.06
sun.shadow.bias=-.00022
scene.add(sun,sun.target)
coast(scene)
const sectors=scene.children.filter(o=>o.isMesh).map(mesh=>{
  if(mesh.isInstancedMesh)mesh.computeBoundingSphere()
  else mesh.geometry.computeBoundingSphere()
  return {mesh,bounds:mesh.boundingSphere??mesh.geometry.boundingSphere}
})
const time={value:0}
function atmosphere(geometry,fragment){
  const o=new T.Mesh(geometry,new T.ShaderMaterial({
    side:T.DoubleSide,uniforms:{t:time},
    vertexShader:`varying vec3 p;void main(){p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
    fragmentShader:`
      varying vec3 p;uniform float t;
      float hash(vec2 a){vec3 b=fract(a.xyx*.1031);b+=dot(b,b.yzx+33.33);return fract((b.x+b.y)*b.z);}
      float noise(vec2 a){
        vec2 i=floor(a),f=fract(a);f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
      }
      void main(){
        vec3 d=normalize(p-cameraPosition),l=normalize(vec3(.55,.83,-.5));
        float r=length(d-l);
        vec3 c;
        ${fragment}
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`
  }))
  scene.add(o)
  return o
}
const sky=atmosphere(new T.SphereGeometry(2700,48,32),`
  c=mix(vec3(.46,.806,.94),vec3(.044,.236,.55),smoothstep(-.035,.39,d.y));
  // Wrap around the horizon so low clouds keep their volume in the chase view.
  vec2 uv=d.xz*(6.5-6.3*d.y)+vec2(t*.004+2.7,1.38);
  float mass=noise(uv)*.6+noise(uv*2.4)*.24+noise(uv*5.4)*.1+
    noise(uv*12.)*.045+noise(uv*25.)*.015;
  float lit=smoothstep(.51,.79,mass+.1*noise(uv*3.+.3));
  vec3 cloud=mix(vec3(.48,.7,.89),vec3(.97,.995,1.),lit);
  c=mix(c,cloud,smoothstep(.512,.559,mass)*smoothstep(.005,.092,d.y)*(1.-smoothstep(.65,.92,d.y)));
  c+=vec3(1.,.96,.82)*(.35*exp(-4.*r)+1.7*exp(-23.*r));
`)
const sea=atmosphere(new T.PlaneGeometry(5400,5400).rotateX(-Math.PI/2),`
  // Crossed swell and wind ripples in world space. Fade unresolved waves
  // as the pixel footprint grows toward the horizon.
  float dist=length(p-cameraPosition);
  vec2 uv=mat2(.86,.51,-.51,.86)*p.xz;
  float footprint=length(fwidth(uv));
  float detail=1.-smoothstep(.18,1.75,footprint);
  float swell=noise(uv*vec2(.104,.28)+vec2(.04,-.23)*t);
  vec2 ripple=uv*vec2(.46,1.16)+vec2(.13,.58)*t+swell*1.5;
  vec2 slope=vec2(swell,noise(uv*.24-vec2(.17,.05)*t))-.5;
  slope*=.28*(1.-smoothstep(1.,8.,footprint));
  slope+=detail*.34*(vec2(noise(ripple),noise(ripple.yx*1.38-t*.76))-.5);
  vec3 normal=normalize(vec3(slope.x,1.,slope.y));
  vec3 reflected=reflect(d,normal);
  float grazing=pow(1.-clamp(dot(-d,normal),0.,1.),4.);
  float wave=clamp(.5+slope.y*1.65+slope.x,0.,1.);
  vec3 water=mix(vec3(.009,.145,.203),vec3(.035,.305,.346),swell);
  vec3 skyTint=mix(vec3(.36,.68,.82),vec3(.083,.35,.58),smoothstep(.0,.7,reflected.y));
  c=mix(water,skyTint,.16+.51*grazing);
  float alignment=max(0.,dot(reflected,l));
  // Small facets catch the sun even on the flanks of broad waves.
  vec3 halfDir=normalize(l-d);
  vec2 facets=vec2(noise(ripple*1.84+t*.27),noise(ripple.yx*2.11-t*.37))-.5;
  vec3 facetNormal=normalize(vec3(slope.x+facets.x*.83,1.,slope.y+facets.y*.83));
  float glint=.18*pow(alignment,10.)+.58*pow(alignment,64.);
  glint+=.87*pow(max(0.,dot(halfDir,facetNormal)),120.)*(1.-smoothstep(.45,3.,footprint));
  c+=vec3(1.,.95,.81)*glint;
  c=mix(c,vec3(.46,.803,.946),smoothstep(85.,720.,dist));
  // Approximate the freighter reflected in the rippled surface.
  vec2 right=vec2(-.58168,.81342),forward=vec2(.81342,.58168);
  float q=dot(vec2(217.,-149.)-p.xz,right)/min(-.001,dot(d.xz,right));
  if(q>0. && q<500. && dot(d.xz,right)<0.){
    float along=dot(p.xz+q*d.xz-vec2(217.,-149.),forward)+(wave-.5)*8.;
    float h=-q*d.y+(wave-.5)*5.;
    float top=along< -30.?18.:8.+smoothstep(29.,56.,along)*5.;
    if(abs(along)<53. && h<top)c=mix(c,h<2.?vec3(.27,.066,.04):vec3(.035,.055,.08),.62*(1.-smoothstep(2.,19.,h)));
  }
`)
const $=id=>document.getElementById(id)
const touring=new URLSearchParams(location.search).has('tour')
$('tour').hidden=!touring
$('race').hidden=touring
let drive
if(!touring)import('./race.js').then(module=>module.race(scene,cam)).then(frame=>drive=frame).catch(err=>{
  console.error(err)
  $('status').textContent='R32 加载失败，请刷新页面'
})
let s=start,playing=false,road=true,yaw=0,pitch=0,drag
const clock=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0')
$('seek').max=duration
$('length').textContent=(distance(end)/1000).toFixed(2)+' km'
function seek(n){
  s=Math.min(end,Math.max(start,n))
  const t=elapsed(s)
  $('seek').value=t
  $('seek').style.setProperty('--p',t/duration*100+'%')
  $('meter').textContent=(distance(s)/1000).toFixed(2)+' km'
  $('timer').textContent=clock(t)+' / '+clock(duration)
  const index=stops.findLastIndex(([v])=>v<=s)
  $('place').textContent=String(index+1).padStart(2,'0')+'　/　'+stops[index][1]
}
function play(on){
  playing=on
  if(on&&s===end)seek(start)
  $('play').textContent=on?'Ⅱ':'▶'
  $('play').ariaLabel=on?'暂停':'播放'
}
$('play').onclick=()=>play(!playing)
$('seek').oninput=e=>seek(station(+e.target.value))
$('view').onclick=()=>{
  road=!road
  yaw=pitch=0
  $('view').textContent=road?'切换到全景':'切换到公路'
}
$('next').onclick=()=>seek(stops.find(([v])=>v>s)?.[0]??start)
$('prev').onclick=()=>seek(stops.findLast(([v])=>v<s-1)?.[0]??stops.at(-1)[0])
$('full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()
const canvas=renderer.domElement
canvas.onpointerdown=e=>{if(!e.isPrimary||e.button!==0)return;canvas.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,yaw,pitch,e.pointerId]}
canvas.onlostpointercapture=()=>drag=null
canvas.onpointermove=e=>{
  if(!drag||drag[4]!==e.pointerId)return
  yaw=drag[2]+(e.clientX-drag[0])*.003
  const limit=touring?1:.32
  if(!touring)yaw=T.MathUtils.clamp(yaw,-.72,.72)
  pitch=T.MathUtils.clamp(drag[3]+(e.clientY-drag[1])*.003,-limit,limit)
}
canvas.ondblclick=()=>yaw=pitch=0
if(touring)window.onkeydown=e=>{
  if(e.code==='Space'){e.preventDefault();play(!playing)}
  if(e.code==='KeyV')$('view').click()
  if(e.target!==$('seek')&&e.key.startsWith('Arrow'))seek(s+(['ArrowUp','ArrowRight'].includes(e.key)?3:-3))
}
const preview=Number(new URLSearchParams(location.search).get('tour'))
seek(touring&&preview>0?station(Math.min(duration,preview)):start)
let before=performance.now()
document.addEventListener('visibilitychange',()=>{before=performance.now()})
renderer.setAnimationLoop(now=>{
  const dt=Math.max(0,(now-before)/1000)
  before=now;time.value+=dt
  if(playing&&!document.hidden){seek(station(elapsed(s)+dt));if(s===end)play(false)}
  if(drive)s=drive(Math.min(.2,dt),yaw,pitch)
  else if(road){
    cam.position.set(x(s)+1.8,y(s)+1.65,-s)
    // Briefly look towards the freighter, then return to the road.
    const glance=smooth(-133,-54,s)-smooth(-10,56,s)
    cam.lookAt(x(s+15)+1.8+glance*4.8,y(s+15)+1.8,-s-15)
  }else{
    const lift=inland(s-30)
    cam.position.set(x(s-30)+54,y(s-30)+20+lift*37,30-s)
    cam.lookAt(x(s+55)+5,y(s+55)+3,-s-60)
  }
  if(touring){cam.rotateY(yaw);cam.rotateX(pitch)}
  sea.position.z=-s
  sky.position.copy(cam.position)
  sun.target.position.set(x(s),y(s),-s-35)
  sun.position.copy(sun.target.position).add(new T.Vector3(115,174,-105))
  // Objects beyond the fog no longer contribute to the image.
  for(const {mesh,bounds} of sectors){
    const gap=Math.abs(bounds.center.z+s)-bounds.radius
    const lod=mesh.userData.lod
    mesh.visible=gap<(mesh.userData.range??(lod?1050:1400))
    if(lod&&mesh.visible)mesh.geometry=gap>290?lod.far:lod.near
  }
  renderer.render(scene,cam)
})
