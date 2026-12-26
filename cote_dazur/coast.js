import * as T from 'three'
const {sin,cos,exp,PI}=Math
import {start,end,x,y,bay,inland,smooth} from './route.mjs'
export function coast(scene){
  let seed=993
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
  const pick=a=>a[Math.floor(rand()*a.length)]
  const cube=new T.BoxGeometry(), rock=new T.DodecahedronGeometry(.5), pine=new T.SphereGeometry(.5,7,6)
  const pole=new T.CylinderGeometry(.42,.5,1,8), cap=new T.ConeGeometry(.73,1,4,1,false,PI/4)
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
  const terrain=new Map()
  function tri(a,b,c,t){
    const key=Math.floor(-a[2]/200)
    if(!terrain.has(key))terrain.set(key,{pos:[],colors:[]})
    const {pos,colors}=terrain.get(key)
    pos.push(...a,...b,...c)
    const rgb=new T.Color(t).multiplyScalar(.91+.16*rand()).toArray()
    colors.push(...rgb,...rgb,...rgb)
  }
  function quad(a,b,c,d,t){tri(a,b,c,t);tri(c,d,a,t)}
  function strip(s,e,left,right,h,t){
    const p=(i,k)=>[x(i)+k,y(i)+h,-i]
    quad(p(s,left),p(s,right),p(e,right),p(e,left),t)
  }
  for(let s=start-200;s<end+600;s+=2){
    strip(s,s+2,-5,5,0,0x555563)
    for(const k of [-4.48,4.36])strip(s,s+2,k,k+.12,.024,0xffefd4)
    if(s%6===0)strip(s,s+2,-.075,.075,.026,0xffefd4)
    const m=s+1,a=x(m),b=y(m),z=-m
    if(bay(m)<.98 && inland(m)<.6){
        const edge=(i,k,h)=>[x(i)+k,y(i)+h,-i]
        for(const k of [4.91,5.38]){
          quad(edge(s,k,-.1),edge(s+2,k,-.1),edge(s+2,k,.72),edge(s,k,.72),0xd7b994)
        }
        strip(s,s+2,4.84,5.45,.72,0xf5debc)
        if(s%10===0)box(0xeee5da,a+4.9,b+.98,z,.18,.54,.2)
      }else if(s%6===0 && inland(m)<.6)add(pole,0x293947,a+5,b+.42,z,.21,.86,.21)
      if(s%4===0 && bay(m)<.82){
        const h=(1-bay(m))*rand()*11+2
        add(rock,pick([0xb88569,0xce9c77,0xdab38e]),a-16,b-3,z,15,h+9,11,rand(),rand())
        if(inland(m)<.15)add(rock,m>2180&&m<3150?0x9e4931:0xb99275,a+9+2*sin(m),b*.12,z,10+3*cos(m),b*(1.16+.28*sin(m*.62)),11,.19*sin(m),rand()*6,.15*cos(m))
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
        [-65,35+12*cos(s/36)+foot*2],[-28,13+rand()*9],[-14,8*r+rand()*4],[-7,0],[-5,-.035],[5,-.035],[6+9*v,-.08],
        [10+7*v,-b*.45*(1-land)+hill*.6],[22+rand()*3,(-b-1)*(1-land)+hill*6],
        [39,(-b-2)*(1-land)+hill*13],[68,(-b-3)*(1-land)+land*(13+5*sin(s/55))],
        [98,(-b-4)*(1-land)+land*(23+8*sin(s/65)+rand())]]
        .map(([k,h])=>[a+k,b+h,-s])
      slopes.push({s,land,left:row[0],right:row.at(-1)})
      const palette=[0x546c64,0x70805a,0x818450,0x878447,0xb58f62,0xd1b288,0x514f53,0xe2c598,0xb89272,0xc49f81,0x878547,0x68804a,0x53694a]
      if(land>.5)palette.splice(7,3,0x938754,0x868644,0x788543)
      if(last)for(let i=0;i<palette.length;i++)quad(last[i],last[i+1],row[i+1],row[i],palette[i])
      last=row
    }
    function tree(a,b,z,h){
      add(pole,0x604037,a,b+h*.28,z,.055*h,.63*h,.055*h)
      if(rand()<.43)add(pine,0x23493c,a,b+h*.65,z,.22*h,h,.21*h)
      else for(let i=0;i<5;i++)add(rock,pick([0x3b663c,0x587436,0x29543a]),a+cos(i*2)*h*.23,b+h*(.73+rand()*.14),z+sin(i*2)*h*.23,.69*h,.38*h,.66*h,0,i)
    }
    for(let s=start-120;s<end+430;s+=4){
      const a=x(s),b=y(s)
      if(bay(s)<.7 && rand()<.68)tree(a-8-rand()*2,b-1,-s,5+rand()*8)
      if(s<-2480){
        tree(a+8+rand()*2,b-.5,-s,10+rand()*9)
        tree(a+16+rand()*3,b+1,-s,13+rand()*9)
        if(s<-3200)tree(a-7.5,b-.6,-s,14+rand()*6)
      }
      if(inland(s)<.1 && bay(s)<.6 && rand()<.12)tree(a+6,b-2,-s,6+rand()*5)
      for(let i=0;i<2;i++)tree(a-28-rand()*19,b+7,-s-rand()*5,8+rand()*13)
    }
    function villa(a,b,z,w,h,d){
      const wall=pick([0xf3cd98,0xf7dbb3,0xffefce,0xe19a74,0xf2b46d])
      const trim=pick([0x356364,0x517867,0x704e43])
      box(wall,a,b+h/2-5,z,w,h+10,d)
      for(const side of [-1,1])box(pick([0xaf482c,0xd26038,0xbf5535]),a+side*w*.26,b+h+.57,z,w*.57,.28,d+.65,0,0,-side*.29)
      for(const sign of [-1,1]){
        const front=z+sign*d*.5
        tri([a-w*.5,b+h,front],[a+w*.5,b+h,front],[a,b+h+1.28,front],wall)
      }
      box(0xf5d5a8,a-w*.23,b+h+1,z-d*.2,.65,2,.7)
      for(let k=1.7;k<h-.6;k+=3){
        for(let u=-d/2+1.5;u<d/2-.6;u+=2.7){
          box(0x273746,a+w/2,b+k,z+u,.13,1.62,1)
          for(const j of [-.76,.76])box(trim,a+w/2,b+k,z+u+j,.17,1.62,.45)
          box(0xffe4be,a+w/2,b+k-.86,z+u,.4,.13,1.28)
        }
        for(let u=-w/2+1.5;u<w/2-.6;u+=2.7)box(trim,a+u,b+k,z+d/2,1.05,1.53,.13)
      }
      for(let j=0;j<12;j++)box(j%2?0xffe7bf:0xb83928,a+w/2+.68,b+2.96,z+(j-5.5)*.4,1.65,.12,.4,0,0,-.31)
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
    // A small double-deck passenger ferry, moored parallel to the quay.
    const fx=x(468)+32
    function ship(c,u,v,w,width,height,depth){
      box(c,fx+u,v,-468+w,width,height,depth)
    }
    const white=0xfff1d4, navy=0x153448, vermilion=0xd54422
    ship(navy,0,1,0,8,3,27)
    ship(vermilion,0,.35,0,8.1,.55,27.1)
    for(const side of [-1,1]){
      const tip=[fx,2.5,-468+side*18]
      const left=[fx-4,2.5,-468+side*13.5],right=[fx+4,2.5,left[2]]
      tri(left,right,tip,white)
      for(const p of [left,right])quad(p,tip,[fx,0,tip[2]-side*1.5],[p[0],0,p[2]],navy)
    }
    ship(white,0,3.8,0,7.6,2.7,24)
    ship(white,0,5.25,0,8.3,.32,26)
    ship(white,0,6.5,4,6.4,2.4,12)
    ship(white,0,7.85,4,7,.36,13)
    for(const j of [-1,1]){
      for(let i=-5;i<=5;i++)ship(navy,j*3.82,4,i*2,.11,1.15,1.5)
      for(let i=0;i<6;i++)ship(navy,j*3.22,6.8,2*i-1,.11,1.22,1.54)
      for(let i=-6;i<=6;i++)ship(white,j*4,5.88,2*i,.075,1.1,.075)
      ship(white,j*4,6.43,0,.11,.11,24)
    }
    for(let i=-2;i<=2;i++){
      ship(navy,i*1.3,4,12,.96,1.1,.12)
      ship(navy,i*1.18,6.8,10,1,1.18,.14)
    }
    add(pole,vermilion,fx,7.5,-474,3,4.6,3)
    add(pole,navy,fx,9.8,-474,3,.85,3)
    add(pole,white,fx,10,-463,.2,5,.2)
    ship(vermilion,0,12,6.2,.06,1,2.2)
    // Open-sided gallery. Each bent follows the grade of the mountain.
    for(let s=-2290;s<-2020;s+=2){
      strip(s,s+2,-7,7,7.5,0x927055)
      strip(s,s+2,-7,7,8.1,0xe2c39e)
      for(const j of [-1,1]){
        const p=(i,h)=>[x(i)+j*7,y(i)+h,-i]
        quad(p(s,7.5),p(s+2,7.5),p(s+2,8.1),p(s,8.1),0xb69272)
        if(s%10===0){
          box(0xe7c59a,x(s)+j*6.05,y(s)+3.65,-s,1,7.8,1.2)
          box(0xc59670,x(s)+j*6.05,y(s)+7,-s,1.7,1,2)
        }
      }
    }
    // Rows of lavender and a windbreak of cypresses.
    for(let s=1260;s<1860;s+=2){
      for(let i=0;i<10;i++){
        const k=9+i*2.6
        add(rock,i%2?0x95649a:0x795392,x(s)+k,y(s)+.55,-s,1.85,1.5,3.4,0,rand()*.3)
      }
      if(s%18===0)add(pine,0x274933,x(s)+36,y(s)+5,-s,2.3,13,2.3)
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
      if(bay(s)>.8)continue
      const k=rand()
      add(rock,pick([0x677938,0x87954a,0x526733,0x637a47]),x(s)-6.5-k*2,y(s)+k*.5,-s,1+rand()*1.8,1+rand()*2,2+rand()*2,0,rand()*6)
    }
    // Fade the road offset out toward world-space ridges. Both back slopes
    // end under water, so the silhouette never exposes a free mesh edge.
    for(const side of [-1,1]){
      const slopeMaterial=new T.MeshStandardMaterial({color:0x61735a,side:T.DoubleSide})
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
    const mesh=new T.InstancedMesh(g,material,items.length)
    items.forEach(([m,c],i)=>{mesh.setMatrixAt(i,m);mesh.setColorAt(i,c)})
    mesh.castShadow=mesh.receiveShadow=true
    scene.add(mesh)
  }
  const surface=new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide})
  for(const {pos,colors} of terrain.values()){
    const geo=new T.BufferGeometry()
    geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
    geo.setAttribute('color',new T.Float32BufferAttribute(colors,3))
    geo.computeVertexNormals()
    const ground=new T.Mesh(geo,surface)
    ground.receiveShadow=true
    scene.add(ground)
  }
}
