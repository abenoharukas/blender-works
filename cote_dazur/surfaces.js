import * as T from 'three'

// One seamless, mipmapped noise field shared by the road, cliffs and village.
export function surfaces(){
  const bytes=new Uint8Array(512*512)
  let seed=824
  for(let i=0;i<bytes.length;i++){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0
    bytes[i]=seed>>>24
  }
  const grain=new T.DataTexture(bytes,512,512,T.RedFormat)
  grain.wrapS=grain.wrapT=T.RepeatWrapping
  grain.generateMipmaps=true
  grain.magFilter=T.LinearFilter
  grain.minFilter=T.LinearMipmapLinearFilter
  grain.needsUpdate=true

  function finish(name,code,terrain=false){
    const material=new T.MeshStandardMaterial({
      vertexColors:terrain,side:terrain?T.DoubleSide:T.FrontSide,roughness:.91
    })
    material.customProgramCacheKey=()=>name
    material.onBeforeCompile=shader=>{
      shader.uniforms.grain={value:grain}
      const varying='varying vec3 site; varying vec2 profile;\n'
      shader.vertexShader=varying+(terrain?'attribute vec2 section;\n':'')+
        shader.vertexShader.replace('#include <begin_vertex>',`
          #include <begin_vertex>
          ${terrain?'site=position; profile=section;':`
            site=(instanceMatrix*vec4(position,1.)).xyz;
            profile=uv;
          `}
        `)
      shader.fragmentShader=varying+`
        uniform sampler2D grain;
        float n(vec2 p){return texture2D(grain,p/512.).r-.5;}
        float seam(float t,float width){
          float aa=max(.001,fwidth(t));
          return (1.-smoothstep(width,width+aa,abs(fract(t+.5)-.5)))*(1.-smoothstep(.12,.52,aa));
        }
      `+shader.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        vec2 q=site.xz+site.y*vec2(.61,.27);
        float fine=n(q*96.);
        float mid=n(q*11.);
        float coarse=n(q*1.55);
        ${code}
      `)
    }
    return material
  }
  const limestone=`
    vec2 face=vec2(site.z+site.x*.74,site.y);
    float strata=face.y+.12*face.x+.55*sin(face.x*.37)+.38*n(face*.42)+.105*coarse;
    float ledge=n(vec2(face.x*.27,strata*2.2));
    float grainRock=n(vec2(face.x*1.6,strata*8.));
    float split=abs(n(face*.53+mid*.06)+.21*grainRock);
    float fissure=1.-smoothstep(.012,.072+fwidth(split),split);
    float detail=1.-smoothstep(65.,210.,length(vViewPosition));
    diffuseColor.rgb*=clamp(.92+.36*n(face*.31)+.39*coarse+
      .31*mid+.39*fine+.42*grainRock+.42*ledge-.42*fissure*detail,.27,1.64);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.086,.112,.043),
      .68*smoothstep(.14,.48,n(face*.21)+.28*coarse+.12*mid));
  `
  const masonry=`
    float course=site.y*2.6+.016*mid;
    float joint=(site.x+site.z)*1.16+floor(course)*.5+.012*mid;
    float mortar=max(seam(course,.021),seam(joint,.009));
    diffuseColor.rgb*=.93+.24*n(floor(vec2(joint,course))+.5)
      +.22*coarse+.19*mid+.31*fine-.34*mortar;
  `
  const ground=finish('landscape',`
    if(profile.y>2.5){
      ${masonry}
    }else if(profile.y>1.5){
      ${limestone}
    }else if(profile.y>.5){
      float lateral=abs(profile.x);
      float tracks=abs(abs(lateral-2.18)-.83);
      float wear=1.-smoothstep(.065,.48,tracks+.075*coarse);
      float streak=n(vec2(profile.x*9.,site.z*.23));
      float edge=smoothstep(3.85,5.,lateral+.16*coarse+.11*mid);
      diffuseColor.rgb*=.98+.66*fine+.21*mid+.074*coarse+
        .085*streak-wear*(.155+.07*streak);
      diffuseColor.rgb+=edge*vec3(.048,.028,.009)*(.8+mid+coarse);
      if(diffuseColor.r>.4)diffuseColor.rgb*=.86+.26*mid+.22*coarse;
    }else{
      diffuseColor.rgb*=.93+.53*fine+.4*mid+.45*coarse+.27*n(q*.27);
    }
  `,true)
  const plaster=finish('plaster',`
    diffuseColor.rgb*=(.97+.18*fine+.09*mid+.065*coarse)*
      (1.-.28*smoothstep(.945,1.,profile.y));
  `)
  const tile=finish('tile',`
    float row=site.x*3.3;
    float flute=site.z*5.8;
    diffuseColor.rgb*=.94+.15*cos(6.283*flute)*(1.-smoothstep(.18,.6,fwidth(flute)))
      -.27*seam(row,.052)+.26*n(floor(vec2(row,flute))+.5)+.16*fine;
  `)
  return {ground,plaster,tile,stone:finish('stone',masonry),cliff:finish('cliff',limestone)}
}
