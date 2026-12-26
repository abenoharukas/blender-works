import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'

// Each bough carries a staggered fan of overlapping washes. Keep a private
// random stream so changing the brush count never moves the roadside trees.
export function canopy(random){
  const near=[],far=[]
  function cluster(p,width,height,length,yaw=0,lift=0,taper=0){
    let seed=Math.floor(random()*4294967296)
    const next=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
    function dab(out,x,y,z,w,h,d,tilt,turn){
      const g=new T.SphereGeometry(1,5,3)
      const pos=g.attributes.position
      const phase=next()*6.28
      for(let i=0;i<pos.count;i++){
        const a=pos.getX(i),b=pos.getY(i),c=pos.getZ(i)
        const r=1+.19*Math.sin(4*a+phase+3*c)*Math.cos(5*b-3*c)
        pos.setXYZ(i,a*r+.13*b,b*r+.09*c,c*r)
      }
      g.scale(w,h,d).rotateX(-tilt).rotateY(turn).translate(x,y,z)
      // All dabs in this bough share a lighting gradient, including the LOD.
      const wash=[]
      for(let i=0;i<pos.count;i++)wash.push(pos.getY(i),pos.getZ(i))
      g.setAttribute('wash',new T.Float32BufferAttribute(wash,2))
      g.scale(width,height,length).rotateX(-lift).rotateY(yaw).translate(p.x,p.y,p.z)
      out.push(g)
    }
    dab(near,0,-.06,-.23,.88,.81,.86,0,0)
    for(let i=0;i<6;i++){
      const side=i%2?1:-1
      const t=Math.floor(i/2)*.39+next()*.36-.49
      const scale=(1-t*taper)*(.78+.31*next())
      dab(near,side*(.36+next()*.29)*scale,next()*.7-.21,t,
        .59*scale,.66*scale,.36+next()*.18,.07+next()*.25,side*(.16+next()*.51))
    }
    dab(near,next()*.36-.18,.22,.68,.5,.63,.38,.14,0)
    dab(far,0,0,0,1.16,1.08,1.14,.09,0)
  }
  return {cluster,build:()=>[mergeGeometries(near),mergeGeometries(far)]}
}

export function canopyMaterial(){
  const mat=new T.MeshLambertMaterial()
  const data=new Uint8Array(64*64*64)
  let seed=5731
  for(let i=0;i<data.length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    data[i]=seed>>>24
  }
  const grain=new T.Data3DTexture(data,64,64,64)
  grain.format=T.RedFormat
  grain.wrapS=grain.wrapT=grain.wrapR=T.RepeatWrapping
  grain.magFilter=T.LinearFilter
  grain.minFilter=T.LinearMipmapLinearFilter
  grain.generateMipmaps=grain.needsUpdate=true
  mat.onBeforeCompile=shader=>{
    shader.uniforms.leafNoise={value:grain}
    const vars='varying vec3 leafSite; varying vec3 crown; varying vec2 stroke;\n'
    shader.vertexShader=vars+'attribute vec2 wash;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      leafSite=(instanceMatrix*vec4(position,1.)).xyz;
      crown=mat3(instanceMatrix)*position/length(instanceMatrix[1].xyz);
      stroke=wash;
    `)
    shader.fragmentShader=vars+'uniform highp sampler3D leafNoise;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
      // Stretched pigment pools and a finer broken edge, anchored in world space.
      vec3 q=leafSite*vec3(.79,1.24,.85);
      q.y-=.32*q.x;
      float pool=texture(leafNoise,q*.023).r-.5;
      float bleed=texture(leafNoise,q*.088).r-.5;
      float grain=texture(leafNoise,q*.24).r-.5;
      float pigment=pool+.51*bleed+.22*grain;
      float facing=dot(normal,normalize(vViewPosition));
      if(facing<max(.08,.34+.92*bleed+.57*grain+.28*pool)) discard;

      // Paint light across the whole tree and branch rather than around each dab.
      vec3 dir=inverseTransformDirection(directionalLights[0].direction,viewMatrix);
      float side=dot(crown.xz,normalize(dir.xz))/max(.075,length(crown.xz));
      float sky=clamp(length(crown.xz)*3.6+crown.y*.64,0.,1.);
      float sun=reflectedLight.directDiffuse.g/max(.001,diffuseColor.g);
      float light=.04+.32*side+.32*sky+.21*stroke.x+.12*stroke.y+.24*sun+.34*pigment;
      vec3 shade=mix(vec3(.019,.044,.044),vec3(.045,.102,.074),smoothstep(.12,.21,light));
      shade=mix(shade,vec3(.106,.196,.114),smoothstep(.39,.47,light));
      shade=mix(shade,vec3(.294,.39,.17),smoothstep(.62,.71,light));
      shade=mix(shade,vec3(.71,.72,.35),smoothstep(.84,.94,light));
      outgoingLight=shade*mix(vec3(1.),diffuseColor.rgb,.58)*(.96+.29*pigment);
      #include <opaque_fragment>
    `)
  }
  return mat
}
