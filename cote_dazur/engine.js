// Four-stroke straight six: three combustion pulses per crank revolution.
export function engine(){
  const ctx=new AudioContext()
  const master=ctx.createGain(),filter=ctx.createBiquadFilter()
  master.gain.value=0
  filter.type='lowpass'
  filter.connect(master).connect(ctx.destination)
  function voice(harmonics,volume){
    const osc=ctx.createOscillator(),gain=ctx.createGain()
    osc.setPeriodicWave(ctx.createPeriodicWave(new Float32Array(harmonics.length),new Float32Array(harmonics)))
    gain.gain.value=volume
    osc.connect(gain).connect(filter)
    osc.start()
    return osc.frequency
  }
  const exhaust=voice([0,.28,.19,1,.12,.08,.63,.06,.04,.39,0,.04,.27,0,0,.22,0,0,.17],.65)
  const intake=voice([0,1,.36,.28,.16,.1,.06],.31)
  const buffer=ctx.createBuffer(1,ctx.sampleRate*2,ctx.sampleRate)
  const data=buffer.getChannelData(0)
  for(let i=0;i<data.length;i++)data[i]=Math.random()*2-1
  const noise=ctx.createBufferSource(),wind=ctx.createGain()
  wind.gain.value=0
  noise.buffer=buffer
  noise.loop=true
  noise.connect(wind).connect(master)
  noise.start()
  return {
    resume:()=>ctx.resume(),
    update(car,audible,inside){
      const t=ctx.currentTime
      const ramp=(param,value)=>param.setTargetAtTime(value,t,.035)
      const hz=car.rpm/60
      ramp(exhaust,hz+.42*Math.sin(t*19))
      ramp(intake,hz*3.012)
      ramp(filter.frequency,(inside ? .65 : 1)*(320+hz*(6+car.load*16)))
      ramp(wind.gain,car.speed*.0016+(car.contact ? .32 : 0))
      ramp(master.gain,audible ? .12+.14*car.load : 0)
    }
  }
}
