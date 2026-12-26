import * as T from 'three'

// Sample both triangles of each verge so the blades follow the bank on bends.
export function meadow(scene){
  let seed=731
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
  const vertices=[],colors=[]
  function triangle(a,b,c,base,tip){
    vertices.push(...a,...b,...c)
    colors.push(...base,...base,...tip)
  }
  const root=new T.Color(0x54742c).toArray()
  for(let i=0;i<70;i++){
    const x=rand()-.5,z=rand()-.5,h=.15+.32*rand(),a=rand()*6.28
    const dx=.028*Math.cos(a),dz=.028*Math.sin(a)
    triangle([x-dx,-.08,z-dz],[x+dx,-.08,z+dz],[x+.19*rand(),h,z+.17*rand()],
      root,new T.Color(rand()<.6?0xcbe053:0x88b542).toArray())
  }
  function geometry(){
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
    g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
    const normals=new Float32Array(vertices.length)
    for(let i=1;i<normals.length;i+=3)normals[i]=1
    g.setAttribute('normal',new T.BufferAttribute(normals,3))
    return g
  }
  const grass=geometry()
  for(let i=0;i<9;i++){
    const x=rand()-.5,z=rand()-.5,h=.33+.24*rand(),p=[x,h,z]
    triangle([x-.014,0,z],[x+.014,0,z],p,root,root)
    const gold=new T.Color(0xffac19).toArray(),yellow=new T.Color(0xffea50).toArray()
    for(let k=0;k<5;k++){
      const a=1.257*k
      const tip=t=>[x+.073*Math.cos(t),h+.044+.036*Math.sin(t),z+.073*Math.sin(t)]
      triangle(p,tip(a-.58),tip(a+.58),gold,yellow)
    }
  }
  const flowers=geometry()
  const mat=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide})
  mat.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\n normal*=faceDirection;')
  }
  const batches=new Map(),dummy=new T.Object3D()
  function bank(a,b,c,d,count,strip){
    for(let i=0;i<count;i++){
      // Leave half a tuft of clearance at the asphalt on either side.
      const min=strip===7?.54:.04,max=strip===5?.73:.96
      const u=min+(max-min)*rand(),v=rand()
      const point=a.map((val,j)=>u>=v?val*(1-u)+b[j]*(u-v)+c[j]*v:val*(1-v)+c[j]*u+d[j]*(v-u))
      const [x,y,z]=point
      const key=Math.floor(z/80)
      if(!batches.has(key))batches.set(key,[[],[]])
      const patch=Math.sin(z*.51+x*.71)+Math.sin(x*1.7-z*.8)
      dummy.position.set(x,y,z)
      dummy.rotation.y=rand()*6.28
      dummy.scale.set(1,.68+.54*rand()+.12*patch,1)
      dummy.updateMatrix()
      batches.get(key)[patch>.64&&rand()<.6?1:0].push(dummy.matrix.clone())
    }
  }
  function finish(){
    for(const pair of batches.values())pair.forEach((list,i)=>{
      if(!list.length)return
      const mesh=new T.InstancedMesh(i?flowers:grass,mat,list.length)
      list.forEach((m,j)=>mesh.setMatrixAt(j,m))
      mesh.receiveShadow=true
      mesh.userData.range=125
      scene.add(mesh)
    })
  }
  return {bank,finish}
}
