import {meadow} from './meadow.js'
import {surfaces} from './surfaces.js'
import {vegetation} from './vegetation.js'
import * as T from 'three'
const {sin,cos,exp,PI}=Math
import {start,end,x,y,bay,inland,smooth} from './route.mjs'
export function coast(scene){
  let seed=993
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
  const pick=a=>a[Math.floor(rand()*a.length)]
  const cube=new T.BoxGeometry(), rock=new T.DodecahedronGeometry(.5), pine=new T.SphereGeometry(.5,7,6)
  const pole=new T.CylinderGeometry(.42,.5,1,8), cap=new T.ConeGeometry(.73,1,4,1,false,PI/4)
  const paint=surfaces()
  const cliff=new T.DodecahedronGeometry(.5,1)
  const wallBlock=cube.clone(),roof=cube.clone(),stone=cube.clone()
  const finishes=new Map([[cliff,paint.cliff],[wallBlock,paint.plaster],[roof,paint.tile],[stone,paint.stone]])
  const points=cliff.attributes.position
  for(let i=0;i<points.count;i++){
    const u=points.getX(i),v=points.getY(i),w=points.getZ(i)
    const scale=.97+.084*sin(u*19+w*8)*cos(v*16-u*7)
    points.setXYZ(i,u*scale,v*scale,w*scale)
  }
  cliff.computeVertexNormals()
  const batches=new Map(), tmp=new T.Object3D()
  function add(g,c,a,b,d,w,h,l,rx=0,ry=0,rz=0){
    const sector=Math.floor(-d/200)
    if(!batches.has(sector))batches.set(sector,new Map())
    const batch=batches.get(sector)
    if(!batch.has(g))batch.set(g,[])
    tmp.position.set(a,b,d);tmp.scale.set(w,h,l);tmp.rotation.set(rx,ry,rz);tmp.updateMatrix()
    batch.get(g).push([tmp.matrix.clone(),new T.Color(c)])
  }
  const box=(...args)=>add(cube,...args)
  const forest=vegetation(add),grass=meadow(scene)
  const terrain=new Map()
  function tri(a,b,c,t,kind=0){
    const key=Math.floor(-a[2]/200)
    if(!terrain.has(key))terrain.set(key,{pos:[],colors:[],sections:[]})
    const {pos,colors,sections}=terrain.get(key)
    pos.push(...a,...b,...c)
    for(const p of [a,b,c])sections.push(kind===1?p[0]-x(-p[2]):0,kind)
    const rgb=new T.Color(t).multiplyScalar(.98+.025*rand()).toArray()
    colors.push(...rgb,...rgb,...rgb)
  }
  function quad(a,b,c,d,t,kind){tri(a,b,c,t,kind);tri(c,d,a,t,kind)}
  function strip(s,e,left,right,h,t){
    const p=(i,k)=>[x(i)+k,y(i)+h,-i]
    quad(p(s,left),p(s,right),p(e,right),p(e,left),t,h<.04?1:0)
  }
  for(let s=start-200;s<end+600;s+=2){
    strip(s,s+2,-5,5,0,0x646a72)
    for(const k of [-4.48,4.36])strip(s,s+2,k,k+.12,.024,0xffefd4)
    if(s%6===0)strip(s,s+2,-.075,.075,.026,0xffefd4)
    const m=s+1,a=x(m),b=y(m),z=-m
    if(m>-310 && m<244){
        const rail=(i,h)=>[x(i)+4.92,y(i)+h,-i]
        for(const [h,c] of [[.39,0x686675],[.53,0xc5beb3],[.67,0x878797]])
          quad(rail(s,h),rail(s+2,h),rail(s+2,h+.14),rail(s,h+.14),c)
        if(s%4===0)box(0x4b505b,a+5,b+.4,z,.16,.8,.14)
      }else if(bay(m)<.98 && inland(m)<.6){
        const edge=(i,k,h)=>[x(i)+k,y(i)+h,-i]
        for(const k of [4.91,5.38]){
          quad(edge(s,k,-.1),edge(s+2,k,-.1),edge(s+2,k,.72),edge(s,k,.72),0xd7b994,3)
        }
        strip(s,s+2,4.84,5.45,.72,0xf5debc)
        if(s%10===0)box(0xeee5da,a+4.9,b+.98,z,.18,.54,.2)
      }else if(s%6===0 && inland(m)<.6)add(pole,0x293947,a+5,b+.42,z,.21,.86,.21)
      if(s%4===0 && bay(m)<.82){
        const h=(1-bay(m))*rand()*11+2
        add(cliff,pick([0x93908b,0xa5a499,0xbdb6a4]),a-16,b-3,z,15,h+9,11,rand(),rand())
        if(inland(m)<.15)add(cliff,m>2180&&m<3150?0x9e4931:0xb99275,a+9+2*sin(m),b*.12,z,10+3*cos(m),b*(1.16+.28*sin(m*.62)),11,.19*sin(m),rand()*6,.15*cos(m))
      }
    }
    // Continuous cross-sections from inland ridge to waterline
    let last
    const slopes=[]
    for(let s=start-200;s<=end+600;s+=2){
      const a=x(s),b=y(s),v=bay(s),r=1-v
      const land=inland(s),field=smooth(1160,1260,s)-smooth(1860,1960,s)
      const hill=land*(1-field)
      // Keep the scatter sequence stable when reshaping the outer ridges.
      const crest=rand(), shoulder=rand(), foot=rand()
      const row=[[-190,66+12*sin(s/67)+crest],[-129,51+11*sin(s/58)+shoulder],
        [-65,35+12*cos(s/36)+foot*2],[-28,15+3*sin(s/13)+rand()*2],[-14,(8-4*hill+1.6*sin(s/7)+.48*cos(s/3))*r+rand()*.13],[-7,0],[-5,-.035],[5,-.035],[6+9*v,-.08],
        [10+7*v,-b*.45*(1-land)+hill*.6],[22+rand()*3,(-b-1)*(1-land)+hill*6],
        [39,(-b-2)*(1-land)+hill*13],[68,(-b-3)*(1-land)+land*(13+5*sin(s/55))],
        [98,(-b-4)*(1-land)+land*(23+8*sin(s/65)+rand())]]
        .map(([k,h])=>[a+k,b+h,-s])
      slopes.push({s,land,left:row[0],right:row.at(-1),row})
      const palette=[0x546c64,0x70805a,0x818450,0x878447,0xb58f62,0xd1b288,0x514f53,0xe2c598,0xb89272,0xc49f81,0x878547,0x68804a,0x53694a]
      if(land>.5){
        palette.splice(2,4,0x669441,0x80ac3c,0x96bc39,0xa3bd42)
        palette.splice(7,5,0x98b746,0xa3c13a,0x87ae37,0x6b973e,0x477646)
      }
      if(last&&hill>.65){
        for(const i of [4,5,7,8,9])grass.bank(last[i],last[i+1],row[i+1],row[i],i===9?6:8,i)
      }
      if(last)for(let i=0;i<palette.length;i++)quad(last[i],last[i+1],row[i+1],row[i],palette[i],(i===4||i===8)&&land<.5?2:0)
      last=row
    }
    grass.finish()
    // Sample the same two triangles as quad(), including its diagonal.
    // At station s each edge intersects the section at fraction t.
    function groundHeight(east,s){
      const index=Math.floor((s-slopes[0].s)/2)
      const {row:a,s:base}=slopes[index],b=slopes[index+1].row
      const t=(s-base)/2
      const mix=(u,v)=>u+(v-u)*t
      let i=0
      while(i<a.length-2 && east>mix(a[i+1][0],b[i+1][0]))i++
      const diagonal=mix(a[i][0],b[i+1][0])
      const edge=east<diagonal?b:a
      const gradient=(edge[i+1][1]-edge[i][1])/(edge[i+1][0]-edge[i][0])
      return mix(a[i][1],b[i+1][1])+(east-diagonal)*gradient
    }
    function tree(a,z,h){
      const tall=rand()<.43
      // Keep the existing scenery seed sequence independent of canopy detail.
      if(!tall)for(let i=0;i<10;i++)rand()
      // Open occasional gaps for shafts of sunlight between the roadside trees.
      if(z>2008 && z<2302 && a>x(-z)-16)return
      // Preserve the half-hidden treeline behind the high inland ridge.
      const ground=groundHeight(a,-z)
      const b=a<x(-z)-20?Math.min(ground,y(-z)+7):ground
      // The outer bank drops away before the coastal retaining wall.
      if(a>x(-z)+7 && b<y(-z)-1.5)return
      if(z>2480){
        const offset=a-x(-z)
        if(offset>-20&&offset<14&&sin(z*.14)+cos(z*.52)>-.52)return
        if(offset>14&&sin(z*.18)>.52)return
        forest.tree(a,b,z,h,true,true)
        return
      }
      forest.tree(a,b,z,h,tall)
    }
    for(let s=start-120;s<end+430;s+=4){
      const a=x(s)
      if(bay(s)<.7 && rand()<.68)tree(a-8-rand()*2,-s,5+rand()*8)
      if(s<-2480){
        tree(a+8+rand()*2,-s,10+rand()*9)
        tree(a+16+rand()*3,-s,13+rand()*9)
        if(s<-3200)tree(a-7.5,-s,14+rand()*6)
      }
      if(inland(s)<.1 && bay(s)<.6 && rand()<.12)tree(a+(s>-310&&s<245?-12:6),-s,6+rand()*5)
      for(let i=0;i<2;i++)tree(a-28-rand()*19,-s-rand()*5,8+rand()*13)
    }
    function villa(a,b,z,w,h,d){
      const wall=pick([0xf3cd98,0xf7dbb3,0xffefce,0xe19a74,0xf2b46d])
      const trim=pick([0x356364,0x517867,0x704e43])
      add(wallBlock,wall,a,b+h/2-5,z,w,h+10,d)
      for(const side of [-1,1])add(roof,pick([0xaf482c,0xd26038,0xbf5535]),a+side*w*.26,b+h+.57,z,w*.57,.28,d+.65,0,0,-side*.29)
      for(const sign of [-1,1]){
        const front=z+sign*d*.5
        tri([a-w*.5,b+h,front],[a+w*.5,b+h,front],[a,b+h+1.28,front],wall)
      }
      box(0xa34229,a,b+h+1.37,z,.32,.23,d+.75)
      box(0xffe6bc,a,b+h-.18,z,w+.26,.25,d+.26)
      add(stone,0xb5997e,a,b-.28,z,w+.12,1.53,d+.12)
      box(0x973e28,a-w*.23,b+h+2,z-d*.2,.82,.15,.87)
      box(0xf5d5a8,a-w*.23,b+h+1,z-d*.2,.65,2,.7)
      for(let k=1.7;k<h-.6;k+=3){
        for(let u=-d/2+1.5;u<d/2-.6;u+=2.7){
          windowBay(a+w/2,z+u,b+k,true)
        }
        for(let u=-w/2+1.5;u<w/2-.6;u+=2.7)windowBay(a+u,z+d/2,b+k,false)
      }
      function windowBay(px,pz,level,side){
        function part(color,offset,dy,out,width,height,depth){
          if(side)box(color,px+out,level+dy,pz+offset,depth,height,width)
          else box(color,px+offset,level+dy,pz+out,width,height,depth)
        }
        if(side&&level<b+2&&Math.abs(pz-z)<1.18){
          part(0xf6d7a9,-.18,-.46,.07,1.7,2.86,.19)
          part(trim,-.18,-.53,.18,1.39,2.72,.09)
          for(const dx of [-.49,.13]){
            part(0x253636,dx,-.04,.24,.52,1.36,.04)
            part(0x564034,dx,-1.18,.24,.51,.72,.04)
          }
          part(0xdca85d,-.18,-.61,.29,.08,.36,.07)
          part(0xcab496,-.18,-1.61,.39,1.87,.19,.85)
          return
        }
        part(0xf3d8b1,0,0,.04,1.2,1.8,.11)
        part(0x293d45,0,0,.106,1,1.62,.04)
        part(0x547078,0,.42,.13,.98,.76,.016)
        part(0xe8cb9e,0,0,.15,.048,1.63,.05)
        part(0xe8cb9e,0,.04,.15,1,.054,.05)
        for(const j of [-.86,.86])part(trim,j,0,.086,.46,1.68,.14)
        part(0xffe4be,0,-.91,.14,1.39,.14,.35)
        if(level>b+3&&level<b+6&&cos(px+pz)>.05){
          part(0xdfbb95,0,-.99,.38,1.63,.14,.82)
          for(const dy of [-.79,-.13])part(0x292e30,0,dy,.74,1.58,.055,.05)
          for(let j=-4;j<=4;j++)part(0x292e30,j*.19,-.5,.74,.032,.83,.03)
          for(const j of [-.76,.76])part(0x292e30,j,-.13,.42,.05,.05,.65)
        }
      }
      const canvas=sin(z)>.2?0x326358:0xb83928
      for(let j=0;j<12;j++)box(j%2?0xffe7bf:canvas,a+w/2+.68,b+2.96,z+(j-5.5)*.4,1.65,.12,.4,0,0,-.31)
    }
    for(let s=311;s<543;s+=12){
      for(let j=0;j<4;j++)villa(x(s)-14-j*13,y(s)+j*6,-s,9+rand()*2,6+3*Math.floor(rand()*3),9+2*rand())
    }
    for(const s of [-3130,-3106,-1870,-1164,-796,-780,66,89,188,620,635,894,920,931,1240,1760,2490,2505,3490,3510,4120]){
      villa(x(s)-16,y(s)+4,-s,10,9,10)
    }
    const tower=x(394)-27
    box(0xffda9c,tower,21,-394,5,36,5)
    box(0xffe6b7,tower,39,-394,5.8,.6,5.8)
    add(cap,0x98452e,tower,43,-394,6,8,6)
    for(const j of [-1,1]){
      box(0x513935,tower+2.52,36,-394+j,.1,3,1.2)
      box(0x513935,tower+j,36,-391.48,1.2,3,.1)
    }
    // Coastal freighter on the approach to the village. Local +z points forward.
    const white=0xfff1d4, navy=0x153448, vermilion=0xd54422
    const bearing=.95, cx=sin(bearing), cz=cos(bearing)
    const at=(u,h,l)=>[217+u*cz+l*cx,h,-149-u*cx+l*cz]
    const deck=(c,u,h,l,w,b,d,rx=0)=>box(c,...at(u,h,l),w,b,d,rx,bearing,0)
    const hull=0x26374a, rust=0xa24029, ochre=0xe3a348
    // Stations define the stern, parallel midbody, flared bow and waterline.
    const frames=[[-55,7,9],[-48,9,9],[-24,9,8],[27,9,8],[38,8,10],[48,5,12],[56,0,13]]
    let previous
    for(const [l,w,h] of frames){
      const water=l>38?38+(l-38)*.64:Math.max(-52,l)
      const side=k=>[at(k*w*.83,-1,water),at(k*w*.88,1.45,water),at(k*w,h-.34,l),at(k*w,h,l)]
      const row=[side(-1),side(1)]
      const skin=(a,b)=>{
        for(let i=0;i<3;i++)quad(a[i],b[i],b[i+1],a[i+1],[rust,hull,0xc69562][i])
      }
      if(previous){
        skin(previous[0],row[0])
        skin(previous[1],row[1])
        quad(previous[0][3],row[0][3],row[1][3],previous[1][3],0x73514a)
      }else skin(...row)
      previous=row
    }
    deck(white,0,12,-40,15,8,17)
    deck(white,0,17,-36,17,3,10)
    deck(navy,0,18.7,-36,18,.5,11)
    for(const k of [-1,1]){
      for(let j=0;j<5;j++)deck(navy,k*8.53,17,-40+j*2,.16,1.45,1.45)
      for(let j=0;j<7;j++)deck(navy,k*7.54,13,-46+j*2,.15,1,1)
      for(const l of [-19,13])deck(ochre,k*6,16,l,1.18,16,1.25)
    }
    for(let i=-4;i<=4;i++)deck(navy,i*1.82,17,-30.94,1.53,1.45,.16)
    for(const l of [-19,13]){
      deck(ochre,0,24,l,14,1.45,2.3)
      deck(ochre,0,22,l+6,1.6,1.4,15,-.22)
      deck(navy,0,18,l+12,.13,10,.13)
    }
    for(let i=0;i<5;i++)deck(0x954634,0,8.6,-24+i*12,12,1.35,10)
    deck(vermilion,0,19,-45,4.8,7,5)
    deck(navy,0,22.5,-45,5,2,5.2)
    deck(white,0,23,-36,.45,10,.45)
    deck(white,0,26,-36,6,.3,.4)
    deck(ochre,0,18,39,.62,17,.65)
    deck(white,0,23,39,5,.38,.4)
    deck(navy,0,19.75,47,.16,.16,20.6,.714)
    deck(navy,0,17.5,27,.16,.16,30,-.62)
    // Small harbour launch alongside, for scale.
    deck(0xbf4023,-17,.65,-33,3.5,1.6,12)
    deck(white,-17,1.55,-33,3.6,.3,12)
    deck(white,-17,2.48,-32,3,2,5)
    deck(navy,-17,2.85,-32,3.05,.87,5.1)
    // Open-sided gallery. Each bent follows the grade of the mountain.
    for(let s=-2290;s<-2020;s+=2){
      strip(s,s+2,-7,7,7.5,0x927055)
      strip(s,s+2,-7,7,8.1,0xe2c39e)
      for(const j of [-1,1]){
        const p=(i,h)=>[x(i)+j*7,y(i)+h,-i]
        quad(p(s,7.5),p(s+2,7.5),p(s+2,8.1),p(s,8.1),0xb69272)
        if(s%10===0){
          add(stone,0xe7c59a,x(s)+j*6.05,y(s)+3.65,-s,1,7.8,1.2)
          add(stone,0xb79876,x(s)+j*6.05,y(s)+.46,-s,1.28,1.16,1.53)
          box(0xf5d9a9,x(s)+j*6.05,y(s)+6.44,-s,1.45,.17,1.78)
          if(j===1){
            box(0x403b37,x(s),y(s)+7.31,-s,11.4,.35,.42)
            box(0xffe4a8,x(s),y(s)+7.08,-s,1.8,.16,.28)
          }
          add(stone,0xc59670,x(s)+j*6.05,y(s)+7,-s,1.7,1,2)
        }
      }
    }
    // Rows of lavender and a windbreak of cypresses.
    for(let s=1260;s<1860;s+=2){
      for(let i=0;i<10;i++){
        const k=9+i*2.6
        add(rock,i%2?0x95649a:0x795392,x(s)+k,y(s)+.55,-s,1.85,1.5,3.4,0,rand()*.3)
      }
      if(s%18===0)forest.tree(x(s)+36,groundHeight(x(s)+36,s),-s,13,true)
    }
    const head=x(3270)+58
    add(rock,0xb89b78,head,-4,-3270,55,26,64)
    for(let i=0;i<5;i++)add(pole,i%2?vermilion:white,head,10+i*5,-3270,10-i,5.1,10-i)
    add(pole,navy,head,32.8,-3270,9,.8,9)
    add(pole,0xffce65,head,35,-3270,5,4,5)
    add(cap,vermilion,head,38,-3270,7,3,7)
    // Harbour, lateen sails and distant headlands
    for(const s of [370,414,446]){
      box(0x977357,x(s)+32,1,-s,45,.55,3)
      for(let i=0;i<9;i++)add(pole,0x644e43,x(s)+14+i*5,.5,-s,.46,3,.46)
    }
    for(let i=0;i<132;i++){
      const s=i<16?330+rand()*170:-2200+rand()*6840
      const a=i<16?x(s)+58+rand()*44:185+rand()*380,z=-s,h=8+rand()*8
      add(pine,pick([0x99402d,0x234360,0xfef3db]),a,.21,z,3,2,10)
      add(pole,0x60443a,a,h/2,z,.12,h,.12)
      tri([a,h,z],[a,1.6,z],[a,2,z+4],0xfff2d4)
      tri([a,h*.81,z-.3],[a,1.55,z-.3],[a,1.7,z-3.6],0xffdfa8)
    }
    for(let i=0;i<65;i++)add(rock,0x64657b,rand()*600-170,-27,-end-420-rand()*220,220,80+rand()*199,215,0,i)
    // Shrub clusters break up the transition between rock and road.
    for(let i=0;i<6700;i++){
      const s=start+rand()*(end-start+200)
      if(bay(s)>.8||s<-2480&&sin(s*.76)>.1)continue
      const k=rand()
      forest.shrub(pick([0xbcc6a5,0xddd6a6,0xadbf8b,0xcfe3a1]),x(s)-6.5-k*2,y(s)+k*.5,-s,1+rand()*1.8,1+rand()*2,2+rand()*2,0,rand()*6)
    }
    // Fade the road offset out toward world-space ridges. Both back slopes
    // end under water, so the silhouette never exposes a free mesh edge.
    for(const side of [-1,1]){
      const slopeMaterial=new T.MeshStandardMaterial({color:0x477764,side:T.DoubleSide})
      const columns=23
      // Share vertices across faces and overlap one row at each chunk seam.
      for(let base=0;base<slopes.length-1;base+=100){
        const vertices=[],indices=[]
        for(const {s,land,left,right} of slopes.slice(base,base+101)){
        const edge=side<0?left:right
        vertices.push(...edge)
        const width=side<0?650:475
        const peak=side<0?110:56
        for(let i=1;i<columns;i++){
          const u=i/(columns-1)
          const east=edge[0]+(side*width-edge[0])*u
          const ridge=peak+16*sin(s/79+east/56)+9*cos(s/37-east/46)+4*sin(s/16+east/18)
          const mask=side<0?1:land
          const height=(1-smooth(.08,.8,u))*edge[1]+mask*ridge*sin(PI*u)**2-8*u
          vertices.push(east,height,-s)
        }
      }
      for(let i=columns;i<vertices.length/3;i++){
        if(i%columns===0)continue
        const a=i-columns-1
        indices.push(a,a+1,i,i,i-1,a)
      }
      const geo=new T.BufferGeometry()
      geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
      geo.setIndex(indices)
      geo.computeVertexNormals()
      scene.add(new T.Mesh(geo,slopeMaterial))
    }
  }
  const material=new T.MeshStandardMaterial({flatShading:true})
  for(const batch of batches.values())for(const [g,items] of batch){
    const mesh=new T.InstancedMesh(g,forest.materials.get(g)??finishes.get(g)??material,items.length)
    items.forEach(([m,c],i)=>{mesh.setMatrixAt(i,m);mesh.setColorAt(i,c)})
    const far=forest.distant.get(g)
    if(far)mesh.userData.lod={near:g,far}
    mesh.castShadow=mesh.receiveShadow=true
    scene.add(mesh)
  }
  for(const {pos,colors,sections} of terrain.values()){
    const geo=new T.BufferGeometry()
    geo.setAttribute('section',new T.Float32BufferAttribute(sections,2))
    geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
    geo.setAttribute('color',new T.Float32BufferAttribute(colors,3))
    geo.computeVertexNormals()
    const ground=new T.Mesh(geo,paint.ground)
    ground.receiveShadow=true
    scene.add(ground)
  }
}
