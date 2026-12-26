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
scene.fog=new T.FogExp2(0xffd1ab,.00192)
scene.add(new T.HemisphereLight(0xfff1ff,0xe0ab9e,1.54))
const sun=new T.DirectionalLight(0xffc181,2.55)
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
        vec3 d=normalize(p-cameraPosition),l=normalize(vec3(.095,.058,-1.));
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
  c=mix(vec3(1.,.49,.24),vec3(.075,.32,.64),smoothstep(-.065,.34,d.y));
  vec2 uv=d.xz/max(.01,d.y)*vec2(1.2,4.);
  float cloud=noise(uv)*.6+noise(uv*2.1)*.27+noise(uv*5.)*.13;
  c=mix(c,vec3(1.,.74,.58),smoothstep(.53,.77,cloud)*smoothstep(.02,.16,d.y)*.64);
  c+=vec3(1.,.54,.18)*(.34*exp(-4.*r)+.69*exp(-19.*r)+2.*(1.-smoothstep(.019,.020,r)));
`)
const sea=atmosphere(new T.PlaneGeometry(5400,5400).rotateX(-Math.PI/2),`
  vec2 uv=p.xz*vec2(.39,2.9);
  float wave=noise(uv+vec2(0.,t*.48))*.6+noise(uv*2.4-t*.32)*.4;
  float dist=length(p-cameraPosition);
  float shine=exp(-abs(d.x-l.x)*13.)*max(0.,-d.z);
  c=mix(vec3(.012,.18,.225),vec3(.14,.39,.49),wave);
  c=mix(c,vec3(.93,.53,.34),smoothstep(110.,840.,dist));
  c+=vec3(1.,.56,.24)*(shine*.45+2.*smoothstep(.73,.8,wave+shine*.25))*(1.-smoothstep(180.,630.,dist));
`)
const $=id=>document.getElementById(id)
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
canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,yaw,pitch]}
canvas.onlostpointercapture=()=>drag=null
canvas.onpointermove=e=>{
  if(!drag)return
  yaw=drag[2]+(e.clientX-drag[0])*.003
  pitch=T.MathUtils.clamp(drag[3]+(e.clientY-drag[1])*.003,-1,1)
}
canvas.ondblclick=()=>yaw=pitch=0
window.onkeydown=e=>{
  if(e.code==='Space'){e.preventDefault();play(!playing)}
  if(e.code==='KeyV')$('view').click()
  if(e.target!==$('seek')&&e.key.startsWith('Arrow'))seek(s+(['ArrowUp','ArrowRight'].includes(e.key)?3:-3))
}
seek(start)
let before=performance.now()
document.addEventListener('visibilitychange',()=>{before=performance.now()})
renderer.setAnimationLoop(now=>{
  const dt=Math.max(0,(now-before)/1000)
  before=now;time.value+=dt
  if(playing&&!document.hidden){seek(station(elapsed(s)+dt));if(s===end)play(false)}
  if(road){
    cam.position.set(x(s)+1.8,y(s)+1.65,-s)
    // Briefly look across the quay, then return to the road.
    const glance=smooth(300,398,s)-smooth(405,450,s)
    cam.lookAt(x(s+15)+1.8+glance*4.8,y(s+15)+1.8,-s-15)
  }else{
    const lift=inland(s-30)
    cam.position.set(x(s-30)+54,y(s-30)+20+lift*37,30-s)
    cam.lookAt(x(s+55)+5,y(s+55)+3,-s-60)
  }
  cam.rotateY(yaw);cam.rotateX(pitch)
  sea.position.z=-s
  sky.position.copy(cam.position)
  sun.target.position.set(x(s),y(s),-s-35)
  sun.position.copy(sun.target.position).add(new T.Vector3(115,96,-150))
  // Objects beyond the fog no longer contribute to the image.
  for(const {mesh,bounds} of sectors)mesh.visible=Math.abs(bounds.center.z+s)<1400+bounds.radius
  renderer.render(scene,cam)
})
