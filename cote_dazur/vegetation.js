import {canopy,canopyMaterial} from './canopy.js'
import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'

const {sin,cos,PI}=Math
const up=new T.Vector3(0,1,0)
export function vegetation(add){
  let seed=7283
  const random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
  const materials=new Map(),distant=new Map()

  function barkTexture(){
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=512
    const ctx=canvas.getContext('2d')
    ctx.lineCap='round'
    function stroke(x,y,u,v,w,color){
      ctx.strokeStyle=color
      ctx.lineWidth=w
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(u,v);ctx.stroke()
    }
    ctx.fillStyle='#786157';ctx.fillRect(0,0,512,512)
    for(let i=0;i<7600;i++){
      const x=random()*512,y=random()*620-108
      stroke(x,y,x+random()*10-5,y+random()*105,1+random()*7,
        random()<.48?'#281d1966':'#d5b49144')
    }
    const map=new T.CanvasTexture(canvas)
    map.colorSpace=T.SRGBColorSpace
    map.anisotropy=4
    map.wrapS=map.wrapT=T.RepeatWrapping
    return map
  }
  const bark=new T.MeshLambertMaterial({map:barkTexture()})
  const leaves=canopyMaterial()
  function prototype(cypress,shrub=false,fir=false){
    const wood=[]
    const {cluster,build}=canopy(random)
    function limb(base,tip,radius,endRadius){
      const dir=tip.clone().sub(base),mid=base.clone().lerp(tip,.5)
      const g=new T.CylinderGeometry(endRadius,radius,dir.length(),radius>.01?8:5)
      const uv=g.attributes.uv
      for(let i=0;i<uv.count;i++)uv.setY(i,uv.getY(i)*dir.length()*5)
      g.applyQuaternion(new T.Quaternion().setFromUnitVectors(up,dir.normalize()))
      wood.push(g.translate(mid.x,mid.y,mid.z))
    }
    if(shrub){
      cluster(new T.Vector3(0,.21,0),.34,.41,.34)
      for(let i=0;i<5;i++)cluster(new T.Vector3(.22*sin(i*2.4),.15,.22*cos(i*2.4)),.2,.32*random()+.13,.21)
    }else if(fir){
      limb(new T.Vector3(0,-.1,0),new T.Vector3(0,.94,0),.022,.003)
      // Spiral around the trunk, tapering and lifting the ends toward the leader.
      for(let i=0;i<35;i++){
        const t=i/35,a=i*2.4+random()*.33
        const r=(.245-.191*t)*(.64+.53*random())
        const p=new T.Vector3(sin(a)*r*.48,.18+.76*t+random()*.037,cos(a)*r*.48)
        cluster(p,r*.43,.039+.023*random(),r*.64,a,.02+.49*t+random()*.23,.24)
      }
      cluster(new T.Vector3(0,.934,0),.032,.089,.032)
    }else if(cypress){
      limb(new T.Vector3(0,-.08,0),new T.Vector3(0,.93,0),.017,.004)
      for(let i=0;i<14;i++){
        const t=i/14,r=.078-.058*t*t
        cluster(new T.Vector3(.38*r*sin(i*2.4),.22+.72*t,.38*r*cos(i*2.4)),r,.174-.055*t,r)
      }
    }else{
      const fork=new T.Vector3(random()*.08-.04,.36+random()*.1,0)
      limb(new T.Vector3(0,-.09,0),fork,.018,.011)
      limb(fork,new T.Vector3(0,.82,0),.015,.005)
      for(let i=0;i<9;i++){
        const a=i*2.4,r=.235+random()*.09-i*.02
        const p=new T.Vector3(sin(a)*r,.57+i*.031+random()*.055,cos(a)*r)
        const base=fork.clone().lerp(new T.Vector3(0,.82,0),i*.085)
        const elbow=base.clone().lerp(p,.61)
        elbow.y-=.047
        limb(base,elbow,.009,.006)
        limb(elbow,p,.006,.002)
        cluster(p,.138,.091,.19,a,.24)
        for(let j=0;j<3;j++){
          const dir=a+j*2.09
          cluster(p.clone().add(new T.Vector3(.134*sin(dir),random()*.095,.134*cos(dir))),
            .098,.055+random()*.043,.127,dir,.27,.37)
        }
      }
    }
    const [crown,far]=build()
    materials.set(crown,leaves)
    distant.set(crown,far)
    const trunk=wood.length?mergeGeometries(wood):null
    if(trunk){
      materials.set(trunk,bark)
      if(!cypress)distant.set(trunk,mergeGeometries(wood.slice(0,2)))
    }
    return {crown,trunk}
  }
  const pines=[prototype(false),prototype(false)],spire=prototype(true),bush=prototype(false,true)
  const firs=Array.from({length:3},()=>prototype(false,false,true))
  function tree(x,y,z,h,tall,needle=false){
    const {trunk,crown}=needle?firs[Math.floor(random()*firs.length)]:tall?spire:pines[random()<.5?0:1]
    const yaw=random()*PI*2,w=h*(.76+random()*.47)
    add(trunk,0xffffff,x,y,z,w,h,w,0,yaw)
    add(crown,needle?0xb4dde8:tall?0xb0d3dc:random()<.5?0xe0e6bf:0xfff8be,x,y,z,w,h,w,0,yaw)
  }
  function shrub(color,x,y,z,w,h,d,rx,yaw){
    add(bush.crown,color,x,y,z,w,h*.65,d,rx,yaw)
  }
  return {materials,distant,tree,shrub}
}
