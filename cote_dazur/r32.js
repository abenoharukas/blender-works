import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js'
import url from '../model_viewer/assets/vehicles/nissan_r32_gtr_clean.glb?url'
import {x,y} from './route.mjs'
import {tangent} from './drive.mjs'

// Centres of the two chrome reflector bowls in the R32's quantized
// lens coordinates. Mirror them across the grille and leave the glass clear.
function runningLight(lens){
  const lamp=new T.Mesh(lens.geometry,new T.ShaderMaterial({
    transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetUnits:-3,polygonOffsetFactor:-1,
    vertexShader:`
      varying vec2 lensXY;
      void main(){
        lensXY=position.xy*32767.;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec2 lensXY;
      void main(){
        vec2 p=vec2(abs(lensXY.x),lensXY.y);
        float inner=length(p-vec2(6230.,-1470.))/545.;
        float outer=length(p-vec2(7880.,-1465.))/570.;
        float r=min(inner,outer);
        float aa=clamp(fwidth(r),.035,.45);
        float rim=1.-smoothstep(.94-aa,1.+aa,r);
        float core=exp(-3.2*r*r);
        float glow=exp(-1.9*r*r);
        gl_FragColor=vec4(1.,.965+.035*core,.85+.15*core,
                         min(1.,rim*(.57+.45*core)+.42*glow));
      }`
  }))
  lens.add(lamp)
}

export async function loadR32(scene){
  const {scene:model}=await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url)
  const root=new T.Group()
  model.rotation.y=Math.PI
  root.add(model)
  scene.add(root)
  const wheels=[],glass=[],brakes=[],lamps=[]
  model.traverse(o=>{
    if(o.name.startsWith('wheel_'))wheels.push([o,o.quaternion.clone()])
    if(!o.isMesh)return
    if(o.material.name==='headlamp_lens')lamps.push(o)
    if(o.material.name==='cabin_glass')glass.push(o)
    else o.castShadow=true
    if(['red glass','dark red glass'].includes(o.material.name)){
      const light=new T.Mesh(o.geometry,new T.MeshBasicMaterial({color:o.material.name==='red glass'?0xffb189:0xff2012,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2}))
      brakes.push([o,light])
    }
    o.receiveShadow=true
  })
  for(const lamp of lamps)runningLight(lamp)
  for(const [lens,light] of brakes)lens.add(light)
  // Four lens centres measured on the clean R32, in vehicle coordinates.
  const glow=new T.Group()
  root.add(glow)
  const halo=new T.ShaderMaterial({
    transparent:true,depthWrite:false,blending:T.AdditiveBlending,
    vertexShader:`varying vec2 p;
      void main(){
        p=uv*2.-1.;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`varying vec2 p;
      void main(){
        gl_FragColor=vec4(1.,.064,.016,.66*exp(-5.*dot(p,p)));
      }`
  })
  const quad=new T.PlaneGeometry(.46,.46)
  for(const side of [-1,1])for(const [lateral,z] of [[.417,2.20],[.65,2.18]]){
    const bloom=new T.Mesh(quad,halo)
    bloom.position.set(side*lateral,.727,z)
    glow.add(bloom)
  }
  // Soft contact shadow fades out beyond the tyres and bumpers.
  const shadow=new T.Mesh(new T.PlaneGeometry(2.65,5.36),new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    vertexShader:`varying vec2 p;
      void main(){
        p=(uv-.5)*vec2(2.65,5.36);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`varying vec2 p;
      void main(){
        float d=length(max(abs(p)-vec2(.61,1.73),0.));
        gl_FragColor=vec4(.06,.046,.08,.68*(1.-smoothstep(.03,.7,d)));
      }`
  }))
  shadow.rotation.x=-Math.PI/2
  shadow.position.y=.024
  root.add(shadow)
  // Camera-only steering rim and instrument binnacle for the low-poly cabin.
  const dash=new T.Group()
  root.add(dash)
  const dark=new T.MeshStandardMaterial({color:0x20232a})
  const rim=new T.Mesh(new T.TorusGeometry(.18,.018,12,64),dark)
  rim.position.set(.345,.795,-.39)
  rim.rotation.x=-.36
  dash.add(rim)
  const stripe=new T.Mesh(new T.BoxGeometry(.019,.038,.038),new T.MeshBasicMaterial({color:0xf6a748}))
  stripe.position.y=.18
  rim.add(stripe)
  const consoleBox=new T.Mesh(new T.BoxGeometry(1.46,.24,.27),dark)
  consoleBox.position.set(0,.74,-.62)
  dash.add(consoleBox)
  const panel=document.createElement('canvas')
  panel.width=512
  panel.height=160
  const ctx=panel.getContext('2d'),map=new T.CanvasTexture(panel)
  map.colorSpace=T.SRGBColorSpace
  const cluster=new T.Mesh(new T.PlaneGeometry(.325,.102),new T.MeshBasicMaterial({map}))
  cluster.position.set(.345,.845,-.435)
  cluster.rotation.x=-.35
  dash.add(cluster)
  function dial(center,value,label){
    ctx.save()
    ctx.translate(center,94)
    ctx.strokeStyle='#ffefd6'
    ctx.lineWidth=3
    ctx.fillStyle='#ffefd6'
    ctx.textAlign='center'
    ctx.font='bold 21px monospace'
    ctx.fillText(label,0,34)
    for(let i=0;i<=32;i++){
      const angle=-3.64+i*.13
      ctx.beginPath()
      for(const r of [i%4?68:59,76])ctx.lineTo(r*Math.cos(angle),r*Math.sin(angle))
      ctx.stroke()
    }
    ctx.rotate(-3.64+value*4.16)
    ctx.fillStyle='#ff572b'
    ctx.fillRect(-8,-3,70,6)
    ctx.restore()
  }
  const axis=new T.Vector3(1,0,0),up=new T.Vector3(0,1,0)
  const tilt=new T.Quaternion(),spin=new T.Quaternion()
  const eye=new T.Vector3(),aim=new T.Vector3()
  return (car,cam,inside,yaw,pitch)=>{
    const {s,heading,steer,offset,speed}=car
    const grade=(y(s+1)-y(s-1))*.5
    root.position.set(x(s)+offset,y(s)+.018,-s)
    root.rotation.set(Math.atan(grade),-heading,0,'XYZ')
    root.rotateX(car.pitch)
    root.rotateZ(car.lean)
    glow.visible=car.brake&&!inside
    for(const [wheel,rest] of wheels){
      spin.setFromAxisAngle(axis,car.roll)
      tilt.setFromAxisAngle(up,wheel.name.startsWith('wheel_F')?-steer*.27:0)
      wheel.quaternion.copy(tilt).multiply(spin).multiply(rest)
    }
    for(const pane of glass)pane.visible=!inside
    dash.visible=inside
    for(const [,light] of brakes)light.visible=car.brake
    if(inside){
      ctx.fillStyle='#10141b'
      ctx.fillRect(0,0,512,160)
      dial(144,car.rpm/8000,'RPM')
      dial(368,speed*3.6/260,Math.round(speed*3.6)+' km/h')
      map.needsUpdate=true
    }
    rim.rotation.z=-steer*1.55
    if(inside){
      cam.position.copy(root.localToWorld(eye.set(.345,1.125,.08)))
      cam.lookAt(root.localToWorld(aim.set(.345,.25,-10)))
      cam.rotateY(yaw)
      cam.rotateX(pitch)
    }else{
      const angle=tangent(s)*.65+heading*.35-yaw
      const back=(7.35+speed*.016)*Math.cos(pitch)
      const height=2.65-4.8*Math.sin(pitch)
      cam.position.set(root.position.x-back*Math.sin(angle),y(s-back*Math.cos(angle))+height,-s+back*Math.cos(angle))
      cam.lookAt(root.position.x+5*Math.sin(angle),y(s+5*Math.cos(angle))+.59,-s-5*Math.cos(angle))
    }
  }
}
