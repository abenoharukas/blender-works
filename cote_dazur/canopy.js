import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'

// Rounded, irregular branch volumes. Keep the smooth radial normals to group
// small silhouette changes into larger planes of light.
export function canopy(random){
  const near=[],far=[]
  function cluster(p,width,height,length,yaw=0,lift=0,taper=0){
    const phase=random()*6.28
    for(const distant of [false,true]){
      const g=new T.SphereGeometry(1,distant?4:9,distant?3:6)
      const pos=g.attributes.position
      for(let i=0;i<pos.count;i++){
        const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i)
        const r=1+.12*Math.sin(7*x+phase+4*z)*Math.cos(8*y-3*z)+
          .075*Math.sin(19*z+8*y+phase)*Math.cos(13*x)
        const tip=1-taper*z
        pos.setXYZ(i,x*r*tip,y*r*tip,z*r)
      }
      g.scale(width,height,length).rotateX(-lift).rotateY(yaw).translate(p.x,p.y,p.z)
      if(distant)far.push(g)
      else near.push(g)
    }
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
    const vars='varying vec3 leafSite; varying vec3 localCrown;\n'
    shader.vertexShader=vars+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      leafSite=(instanceMatrix*vec4(position,1.)).xyz;
      localCrown=position;
    `)
    shader.fragmentShader=vars+'uniform highp sampler3D leafNoise;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
      vec3 q=leafSite;
      float broad=texture(leafNoise,q*.058).r-.5;
      float small=texture(leafNoise,q*.18).r-.5;
      float fleck=texture(leafNoise,q*.39).r-.5;
      float brush=.79*broad+.59*small+.38*fleck;
      float edge=max(0.,dot(normal,normalize(vViewPosition)));
      if(edge<.28+brush*.72 && brush>.0) discard;
      float openAir=clamp(length(localCrown.xz)*3.6+localCrown.y*.55,0.,1.);
      float sun=reflectedLight.directDiffuse.g/max(.001,diffuseColor.g);
      float light=sun*.81+openAir*.29+brush*.53;
      vec3 shade=mix(vec3(.009,.039,.046),vec3(.028,.124,.074),smoothstep(.16,.22,light));
      shade=mix(shade,vec3(.072,.232,.136),smoothstep(.38,.44,light));
      shade=mix(shade,vec3(.19,.396,.173),smoothstep(.66,.72,light));
      shade=mix(shade,vec3(.49,.68,.30),smoothstep(.88,.96,light+.13*(1.-edge)));
      outgoingLight=shade*diffuseColor.rgb*(.84+.32*openAir+.16*brush);
      #include <opaque_fragment>
    `)
  }
  return mat
}
