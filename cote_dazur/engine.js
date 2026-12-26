// Bake a long irregular pulse train at 1800 rpm. Each two revolutions fire
// six cylinders. Pulse tails wrap so the loop has no splice or timing gap.
function combustion(ctx){
  const cycles=60
  const buffer=ctx.createBuffer(1,ctx.sampleRate*cycles/15,ctx.sampleRate)
  const samples=buffer.getChannelData(0)
  const strength=[1,.79,.93,.86,1.04,.74]
  for(let n=0;n<cycles*6;n++){
    const start=Math.round((n+.035*Math.random())*samples.length/(cycles*6))
    const gain=strength[n%6]*(.83+.32*Math.random())
    const width=.0016+.00065*Math.random()
    for(let i=0;i<ctx.sampleRate*.018;i++){
      const u=i/(ctx.sampleRate*width)
      const pressure=(1-Math.exp(-14*u))*Math.exp(-u)
      const flow=.24*(Math.random()*2-1)
      samples[(start+i)%samples.length]+=gain*pressure*(1-u+flow)
    }
  }
  return buffer
}

export function engine(){
  const ctx=new AudioContext()
  const master=ctx.createGain(),cabin=ctx.createBiquadFilter()
  master.gain.value=0
  cabin.connect(master).connect(ctx.destination)
  function layer(source,type,hz,q,target=cabin){
    const filter=ctx.createBiquadFilter(),gain=ctx.createGain()
    filter.type=type
    filter.frequency.value=hz
    filter.Q.value=q
    gain.gain.value=0
    source.connect(filter).connect(gain).connect(target)
    return {volume:gain.gain,hz:filter.frequency}
  }
  function loop(buffer){
    const source=ctx.createBufferSource()
    source.buffer=buffer
    source.loop=true
    source.start()
    return source
  }
  const firing=loop(combustion(ctx))
  // Give the exhaust a broad low-mid resonance and round off loud pulses.
  // Keep intake, tyres and cabin filtering outside the saturation stage.
  const warmth=ctx.createBiquadFilter(),saturation=ctx.createWaveShaper()
  warmth.type='peaking'
  warmth.frequency.value=185
  warmth.Q.value=.72
  warmth.gain.value=3
  saturation.curve=Float32Array.from({length:2049},(_,i)=>Math.tanh(1.55*(i/1024-1))*.67)
  saturation.oversample='2x'
  warmth.connect(saturation).connect(cabin)
  const exhaust=layer(firing,'lowpass',490,.65,warmth)
  const body=layer(firing,'lowpass',235,1.1,warmth)
  const intake=layer(firing,'bandpass',820,1.4)
  const buffer=ctx.createBuffer(1,ctx.sampleRate*3,ctx.sampleRate)
  const data=buffer.getChannelData(0)
  for(let i=0;i<data.length;i++)data[i]=Math.random()*2-1
  const noise=loop(buffer)
  const rumble=layer(noise,'bandpass',160,.85,warmth)
  const induction=layer(noise,'bandpass',1150,1.2)
  const overrun=layer(noise,'bandpass',245,1.5)
  const road=layer(noise,'lowpass',300,.6)
  const scrape=layer(noise,'bandpass',1750,.85)
  return {
    resume:()=>ctx.resume(),
    update(car,audible,inside,gain=1){
      const t=ctx.currentTime
      const ramp=(param,value,tau=.045)=>param.setTargetAtTime(value,t,tau)
      const rev=car.rpm/8000,load=car.load
      ramp(firing.playbackRate,car.rpm/1800,.026)
      ramp(exhaust.hz,320+rev*480+load*560)
      ramp(exhaust.volume,.36+.46*load)
      ramp(body.volume,.20+.22*load)
      ramp(rumble.volume,.048+load*.11,.085)
      ramp(intake.hz,590+rev*450)
      ramp(intake.volume,.15+load*.37)
      ramp(induction.volume,.016+load*rev*.19,.11)
      ramp(overrun.volume,(1-load)*rev*.36,.04)
      ramp(road.volume,car.speed*.004)
      ramp(scrape.volume,car.contact ? .29:0,.022)
      ramp(cabin.frequency,inside?1250:5100)
      ramp(master.gain,audible?gain*(inside ? .39:.49):0,.024)
    }
  }
}
