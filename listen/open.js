(()=>{
"use strict"
;
// One transport, one noise bus. Only the two gains feed the master.
// Source material is unchanged. The interference lives entirely in the receiver.
(() => {
  'use strict'
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
  function hold(p, now) {
    if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(now)
    else {
      const value = p.value
      p.cancelScheduledValues(now)
      p.setValueAtTime(value, now)
    }
    return p
  }
  function to(p, value, now, seconds) {
    hold(p, now).linearRampToValueAtTime(value, now + seconds)
  }
  function closeNode(node) {
    if (!node) return
    node.onended = null
    node.stop()
    node.disconnect()
  }

  // A low, slightly uneven bed of air with short, irregular contact crackles.
  // A single looping mono buffer keeps rapid changes free of stacked effects.
  function air(context) {
    const rate = context.sampleRate
    const buffer = context.createBuffer(1, Math.floor(3.71 * rate), rate)
    const data = buffer.getChannelData(0)
    let slow = 0, burst = 0, level = .65, target = .65
    for (let n = 0; n < data.length; n++) {
      if (Math.random() < 26/rate) target = .45 + Math.random()*.55
      level += (target - level)*.006
      if (Math.random() < 22/rate) burst = .36 + Math.random()*.55
      const white = 2*Math.random() - 1
      slow += .17 * (white - slow)
      data[n] = (.47*white + .39*slow)*level + white*burst
      burst *= .978
    }
    return buffer
  }

  class FMRadio {
    constructor(tracks, offline, onEnd, onError, readClip) {
      Object.assign(this,{tracks,offline,onEnd,onError,readClip})
      this.epoch = 0
      this.target = -1
      this.cache = new Map()
      this.pending = new Map()
    }
    open() {
      if (!this.ctx) {
        const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)()
        this.mix = ctx.createGain()
        this.mix.connect(ctx.destination)
        this.level = ctx.createGain()
        this.level.gain.value = 0
        this.tone = ctx.createBiquadFilter()
        this.tone.type = 'lowpass'
        this.tone.Q.value = -4
        this.clear = ctx.sampleRate/2
        this.tone.frequency.value = this.clear
        this.tone.connect(this.level).connect(this.mix)
        this.hiss = ctx.createGain()
        this.hiss.gain.value = 0
        this.band = ctx.createBiquadFilter()
        this.band.type = 'bandpass'
        this.band.frequency.value = 2500
        this.band.Q.value = .72
        this.band.connect(this.hiss).connect(this.mix)
        this.air = air(ctx)
      }
      if (this.ctx.state !== 'running') {
        const epoch = this.epoch
        this.ctx.resume().catch(e => { if (epoch===this.epoch) this.fail(e) })
      }
    }
    async bytes(index) {
      if (this.readClip) return this.readClip(index)
      if (location.protocol !== 'file:') {
        const res = await fetch(this.tracks[index].src, {mode:'same-origin'})
        if (!res.ok) throw Error('Preview '+res.status)
        return res.arrayBuffer()
      }
      if (!this.offlineReady) this.offlineReady = new Promise((resolve,reject) => {
        const script = document.createElement('script')
        script.src = this.offline
        script.onload = () => { resolve(window.vhfExcerpts); delete window.vhfExcerpts; script.remove() }
        script.onerror = () => { this.offlineReady = null; script.remove(); reject(Error('Local previews unavailable')) }
        document.head.appendChild(script)
      })
      const data = await this.offlineReady
      if (Uint8Array.fromBase64) return Uint8Array.fromBase64(data[index]).buffer
      const raw = atob(data[index]), bytes = new Uint8Array(raw.length)
      for (let k=0;k<raw.length;k++) bytes[k] = raw.charCodeAt(k)
      return bytes.buffer
    }
    decode(i) {
      if (this.cache.has(i)) {
        const value = this.cache.get(i)
        this.cache.delete(i)
        this.cache.set(i,value)
        return Promise.resolve(value)
      }
      if (!this.pending.has(i)) {
        const task = this.bytes(i).then(buf => this.ctx.decodeAudioData(buf)).then(decoded => {
          this.cache.set(i, decoded)
          if (this.cache.size > 3) this.cache.delete(this.cache.keys().next().value)
          return decoded
        }).finally(() => this.pending.delete(i))
        this.pending.set(i, task)
      }
      return this.pending.get(i)
    }
    prefetch(index) {
      if (this.ctx && this.tracks[index]) this.decode(index).catch(() => {})
    }
    position(index) {
      if (!this.voice || this.voice.index !== index) return null
      return clamp(this.ctx.currentTime - this.voice.start, 0, this.tracks[index].duration)
    }
    startAir() {
      clearTimeout(this.retire)
      if (!this.noise) {
        const n = this.noise = this.ctx.createBufferSource()
        n.buffer = this.air
        n.loop = true
        n.connect(this.band)
        n.start(0, Math.random()*this.air.duration)
      }
    }
    fadeAir(seconds) {
      clearTimeout(this.retire)
      if (!this.noise) return
      to(this.hiss.gain, 0, this.ctx.currentTime, seconds)
      this.retire = setTimeout(() => {
        closeNode(this.noise)
        this.noise = null
      }, seconds*1000 + 26)
    }
    // At a click, soften the departing programme, sweep the filter once, and
    // set a hard end to the hiss even if a media request never resolves.
    sweep(time, direction) {
      this.startAir()
      const now = this.ctx.currentTime
      to(this.level.gain, 0, now, time)
      hold(this.tone.frequency, now).exponentialRampToValueAtTime(640,now+time)
      hold(this.band.frequency, now)
        .linearRampToValueAtTime(direction > 0 ? 1350 : 4900,now+.017)
        .exponentialRampToValueAtTime(direction > 0 ? 5100 : 1500,now+time*1.72)
      hold(this.hiss.gain, now)
        .linearRampToValueAtTime(.052,now+time*.37)
        .linearRampToValueAtTime(.117,now+time*.88)
        .linearRampToValueAtTime(.089,now+time*1.2)
        .linearRampToValueAtTime(0,now+time*2.35)
      this.retire = setTimeout(() => { closeNode(this.noise); this.noise=null }, time*2350+50)
    }
    // Detuning follows distance from the *nearest* preset. Passing through
    // another preset lets a little of its real audio through, never a second song.
    shape() {
      const now = this.ctx.currentTime
      const {distance, speed, position, index} = this.motion
      const weak = Math.sin(distance*Math.PI/2)
      const lock = (1-weak)**1.37
      const flutter = .88 + .12*Math.sin(position*17.4)
      const audible = this.voice?.index === index
      to(this.level.gain, audible ? lock*(1 - .3*speed) : 0, now, .025)
      to(this.tone.frequency, 680 + (this.clear-680)*lock*lock, now, .024)
      to(this.band.frequency, 1520 + 2540*weak + 810*Math.sin(position*5) + speed*1150, now, .024)
      to(this.hiss.gain, (.085 + .042*speed)*weak*flutter, now, .021)
    }
    drag(index,distance,speed,position) {
      const fresh = !this.motion
      this.motion = {index, distance, speed, position}
      const change = fresh || this.target !== index
      if (change) this.epoch++
      this.open()
      this.startAir()
      this.target = index
      this.shape()
      if (change && this.voice?.index !== index) this.load(index,0,.026,'moving')
    }
    lock(index) {
      this.motion = null
      if (this.voice?.index !== index) return this.cue(index,0,'land')
      this.epoch++
      // Touch releases can grant audio permission later than the initial drag.
      this.open()
      this.target = index
      this.clearSignal(.105)
      this.onPlaying?.(index)
    }
    clearSignal(seconds) {
      const now = this.ctx.currentTime
      to(this.level.gain,1,now,seconds)
      to(this.tone.frequency,this.clear,now,seconds)
      this.fadeAir(seconds)
    }
    cue(index, offset, style='direct') {
      this.epoch++
      const previous = this.target
      this.motion = null
      this.target = index
      this.open()
      const travel = style==='tune' ? .105 + Math.min(6, Math.abs(previous-index))*.006 : this.voice ? .013 : 0
      if (style==='tune') this.sweep(travel,index-previous)
      else {
        to(this.level.gain,0,this.ctx.currentTime,travel || .004)
        this.fadeAir(style==='land' ? .138 : .012)
      }
      this.load(index,offset,travel,style)
    }
    async load(index,offset,travel,style) {
      const epoch = this.epoch
      this.loading = epoch
      try {
        const [buffer] = await Promise.all([this.decode(index), travel ? delay(travel*1000) : null])
        if (epoch !== this.epoch) return
        this.loading = null
        closeNode(this.tail)
        this.tail = null
        closeNode(this.voice?.node)
        const now = this.ctx.currentTime
        const node = this.ctx.createBufferSource()
        node.buffer = buffer
        node.connect(this.tone)
        this.voice = {index, node, start:now-offset}
        node.onended = () => {
          if (this.voice?.node !== node) return
          node.disconnect()
          this.voice = null
          if (this.target === index && !this.motion && this.loading !== this.epoch) this.onEnd(index)
        }
        hold(this.level.gain,now).setValueAtTime(0,now)
        if (style==='moving' && this.motion) this.shape()
        else {
          const soft = style==='tune' || style==='land'
          hold(this.tone.frequency,now).setValueAtTime(soft ? 1100 : this.clear, now)
          this.clearSignal(soft ? .115 : offset>0 ? .013 : .003)
        }
        node.start(now,offset,Math.min(buffer.duration,this.tracks[index].duration)-offset)
        if (!this.motion) this.onPlaying?.(index)
      } catch (e) {
        if (epoch===this.epoch) this.fail(e)
      }
    }
    stop() {
      this.epoch++
      this.target = -1
      this.motion = null
      if (!this.ctx) return
      this.fadeAir(.008)
      if (this.voice) to(this.level.gain,0,this.ctx.currentTime,.008)
      else hold(this.level.gain,this.ctx.currentTime).setValueAtTime(0,this.ctx.currentTime)
      if (this.voice) {
        const node = this.voice.node
        this.voice = null
        this.tail = node
        node.onended = () => { node.disconnect(); if (this.tail === node) this.tail = null }
        node.stop(this.ctx.currentTime+.009)
      }
    }
    fail(error) {
      this.stop()
      this.onError(error)
    }
  }
  window.FMRadio = FMRadio
})()

;
// The album is played directly by a single native media element. Its output
// never passes through a Web Audio filter or a potentially suspended context.
// Only the short-lived sound of manual tuning uses the FM synthesizer.
class AlbumRadio {
  constructor(tracks,stream,onEnd,onError) {
    this.tracks=tracks
    this.stream=stream
    this.onEnd=onEnd
    this.onError=onError
    this.media=document.querySelector('audio.broadcast')
    this.media.disableRemotePlayback=true
    this.epoch=0
    this.target=-1
    this.amp=1
    this.volume=.7
    this.muted=false
    this.saving=navigator.connection?.saveData || /2g$/.test(navigator.connection?.effectiveType||'')
    this.ahead=this.saving ? 23 : 66
    this.mime='audio/mpeg'
    this.MSE=[window.MediaSource,window.ManagedMediaSource].find(m=>m?.isTypeSupported?.(this.mime))
    this.volumeControls()
    const audio=this.media
    audio.addEventListener('playing',()=>this.playing())
    audio.addEventListener('waiting',()=>{
      if (this.active && !audio.paused && !audio.ended) this.waiting()
    })
    audio.addEventListener('timeupdate',()=>this.advance())
    audio.addEventListener('ended',()=>{
      if (!this.session?.ready || !this.valid(this.session) || !audio.ended) return
      const {index}=this.session
      this.active=false
      this.onEnd(index)
    })
    audio.addEventListener('pause',()=>{
      // A pause from the system media controls is a real pause. Ignore the
      // previous source's trailing event when a new track has already started.
      if (this.session?.started && this.valid(this.session) && audio.paused && !audio.ended && !audio.error)
        this.onPause?.()
    })
    audio.addEventListener('error',()=>{
      if (this.active && audio.error && this.session) this.recover(this.session,audio.error)
    })
  }
  volumeControls() {
    const input=document.querySelector('.volume')
    const button=document.querySelector('.speaker')
    const ru=document.documentElement.lang==='ru'
    // Some mobile browsers always delegate volume to the hardware buttons.
    try { this.media.volume=this.volume } catch {}
    this.adjustable=Math.abs(this.media.volume-this.volume)<.001
    if (!this.adjustable) {
      this.volume=1
      input.hidden=true
    }
    const show=()=>{
      const quiet=this.muted || !this.volume
      input.value=quiet ? '0' : String(Math.round(this.volume*100))
      input.setAttribute('aria-valuetext',input.value+'%')
      input.style.setProperty('--level',input.value+'%')
      button.setAttribute('aria-pressed',String(quiet))
      button.title=quiet ? (ru?'Включить звук':'Unmute') : (ru?'Выключить звук':'Mute')
      button.setAttribute('aria-label',button.title)
      this.setLevel(this.amp)
    }
    input.addEventListener('input',()=>{
      this.volume=Number(input.value)/100
      this.muted=this.volume===0
      show()
    })
    button.addEventListener('click',()=>{
      this.muted=!this.muted
      if (!this.muted && !this.volume) this.volume=this.adjustable ? .7 : 1
      show()
    })
    show()
  }
  setLevel(gain) {
    this.amp=gain
    this.media.muted=this.muted || gain===0
    if (this.adjustable) this.media.volume=gain*this.volume
    if (this.fx?.mix) this.fx.mix.gain.value=this.muted ? 0 : this.volume*.88
  }
  ramp(gain,ms) {
    cancelAnimationFrame(this.fadeFrame)
    clearTimeout(this.fadeEnd)
    if (!this.adjustable || document.hidden || !ms) return this.setLevel(gain)
    const start=performance.now(),from=this.amp
    const frame=now=>{
      const t=Math.max(0,Math.min(1,(now-start)/ms))
      this.setLevel(from+t*(gain-from))
      if(t<1)this.fadeFrame=requestAnimationFrame(frame)
    }
    this.fadeFrame=requestAnimationFrame(frame)
    // Animation frames can cease when a visitor switches tabs mid-tune.
    this.fadeEnd=setTimeout(()=>{
      cancelAnimationFrame(this.fadeFrame)
      this.setLevel(gain)
    },ms+60)
  }
  effect() {
    if (!(window.AudioContext||window.webkitAudioContext)) return
    try {
      if (!this.fx) {
        this.fx=new window.FMRadio(this.tracks,null,()=>{},()=>{},i=>this.stream.read(i,0))
      }
      this.fx.open()
      this.fx.mix.gain.value=this.muted ? 0 : this.volume*.88
      return this.fx
    } catch { return undefined }
  }
  waiting() {
    this.loading=this.epoch
    this.onWaiting?.()
  }
  playing() {
    const s=this.session
    if (!s?.ready || !this.valid(s) || this.media.paused || this.media.seeking) return
    this.loading=null
    if (!s.started) {
      s.started=true
      this.ramp(1,s.soft?105:0)
    }
    this.onPlaying?.(s.index)
  }
  advance() {
    const s=this.session
    if (!s?.ready || !this.valid(s)) return
    if ((!s.started || this.loading!=null) && !this.media.paused && this.media.readyState>=3) this.playing()
    if (s.buffer) this.pump(s)
    const position=this.position(s.index)
    if (position==null) return
    const remaining=s.duration-position
    const complete=!s.source || s.source.readyState==='ended'
    if (remaining<18 || (complete && position>1.5 && remaining<60)) this.onApproach?.(s.index)
  }
  position(index) {
    const s=this.session
    if (!s || s.index!==index || this.dragging) return null
    if (!s.ready) return s.offset
    return Math.max(0,Math.min(s.duration,s.base+this.media.currentTime))
  }
  async prefetch(index) {
    if (!this.active || !this.tracks[index]) return
    // Queue the first 20s of the next station in order, while the current
    // recording is already buffered. Avoid parallel background downloads.
    const epoch=this.epoch
    try {
      await this.stream.warm(index,0)
      if (!this.saving && this.active && epoch===this.epoch && this.stream.records[index].parts[1])
        await this.stream.warm(index,1)
    } catch {} // Playback will retry if a speculative request was interrupted.
  }
  valid(s) {
    return this.session===s && this.active && s.index===this.target
  }
  drop() {
    const old=this.session
    this.session=null
    clearTimeout(old?.timer)
    this.media.pause()
    if (old?.url) URL.revokeObjectURL(old.url)
  }
  stop() {
    this.epoch++
    this.active=false
    this.dragging=false
    this.loading=null
    clearTimeout(this.retune)
    clearTimeout(this.session?.timer)
    cancelAnimationFrame(this.fadeFrame)
    clearTimeout(this.fadeEnd)
    this.media.pause()
    this.fx?.stop()
    // Pause also stops further network use. Completed segments remain in
    // the local buffer for resume and rapid switching.
    this.stream.focus(null)
  }
  drag(index,distance,speed,position) {
    if (!this.dragging) {
      this.stop()
      this.dragging=true
    }
    if (this.target!==index) this.stream.focus(index,0)
    this.target=index
    this.effect()?.drag(index,distance,speed,position)
  }
  lock(index) { this.cue(index,0,'land') }
  cue(index,offset,style='direct') {
    const previous=this.target
    const epoch=++this.epoch
    this.active=true
    this.target=index
    this.dragging=false
    clearTimeout(this.retune)
    cancelAnimationFrame(this.fadeFrame)
    clearTimeout(this.fadeEnd)
    this.fx?.stop()
    try { if (navigator.audioSession) navigator.audioSession.type='playback' } catch {}
    this.waiting()
    const soft=style==='tune'||style==='land'
    const s=this.session
    const audio=this.media
    if (s?.index===index && s.ready && !audio.error && this.contains(offset)) {
      if (Math.abs(s.base+audio.currentTime-offset)>.025 || audio.ended) audio.currentTime=offset-s.base
      this.setLevel(1)
      this.play(s)
      this.advance()
      return
    }
    const begin=()=>{
      if (this.epoch!==epoch || !this.active) return
      this.openTrack(index,offset,soft,!this.MSE)
    }
    if (style==='tune') {
      const fx=this.effect()
      fx?.sweep(.108,index-previous)
      // Fade the outgoing station only when a native play gesture already
      // succeeded. The very first play() must stay in the user's click event.
      if (!audio.paused && s?.started && !audio.ended && !document.hidden) {
        this.ramp(0,70)
        this.retune=setTimeout(begin,80)
        return
      }
    }
    begin()
  }
  contains(absolute) {
    const local=absolute-this.session.base
    const ranges=this.media.buffered
    if (!this.session.source) return local>=0
    for(let i=0;i<ranges.length;i++) if(local>=ranges.start(i)-.001 && local<ranges.end(i)-.015) return true
    return false
  }
  openTrack(index,offset,soft,whole) {
    this.drop()
    clearTimeout(this.fadeEnd)
    cancelAnimationFrame(this.fadeFrame)
    const {parts,duration}=this.stream.records[index]
    // Keep a little preroll for the MP3 bit reservoir on a distant seek.
    let first=0
    if (!whole) while (first+1<parts.length && parts[first+1].at<offset-.16) first++
    this.stream.focus(index,first,whole)
    const s=this.session={index,parts,duration,offset,base:parts[first].at,next:first,first,soft,whole}
    this.setLevel((soft || offset-s.base>.005) && this.adjustable ? .002 : 1)
    if (whole) {this.file(s);return}
    const source=s.source=new this.MSE()
    source.addEventListener('sourceopen',()=>{
      if (this.session!==s || s.buffer) return
      try {
        s.buffer=source.addSourceBuffer(this.mime)
        source.duration=s.duration-s.base
        s.buffer.addEventListener('error',()=>this.recover(s,Error('Media segment error')))
        s.buffer.addEventListener('updateend',()=>{
          if (this.session!==s) return
          if (!s.ready) {
            s.ready=true
            if (s.offset-s.base>.005) this.media.currentTime=s.offset-s.base
            if (!this.media.seeking && this.media.readyState>=3) this.playing()
          }
          this.pump(s)
        })
        this.pump(s)
      } catch(error) {this.recover(s,error)}
    })
    source.addEventListener('startstreaming',()=>this.pump(s))
    this.media.src=s.url=URL.createObjectURL(source)
    this.play(s)
  }
  play(s) {
    if (!this.valid(s))return
    const epoch=this.epoch
    const result=this.media.play()
    result?.then(()=>{
      if (this.valid(s) && epoch===this.epoch && this.media.readyState>=3) this.playing()
    }).catch(error=>{
      if (!this.valid(s) || epoch!==this.epoch || error.name==='AbortError') return
      if (error.name==='NotSupportedError') this.recover(s,error)
      else this.fail(s,error)
    })
  }
  async pump(s) {
    if (!this.valid(s)||s.busy||!s.buffer||s.buffer.updating||s.source.readyState!=='open')return
    const epoch=this.epoch
    const sb=s.buffer
    try {
      if (s.next>=s.parts.length) {
        s.source.endOfStream()
        return
      }
      if (s.source.streaming===false) return
      const now=this.media.currentTime
      if (sb.buffered.length && now-sb.buffered.start(0)>92) {
        sb.remove(0,now-30)
        return
      }
      const j=s.next
      if (s.parts[j].at-s.base-now>this.ahead) return
      s.busy=true
      // Fetch one packet in parallel so that slow connections can fill a
      // buffer before the short startup packet runs out.
      const current=this.stream.read(s.index,j)
      if (!this.saving && j+1<s.parts.length) this.stream.warm(s.index,j+1).catch(()=>{})
      const bytes=await current
      if (!this.valid(s)) return
      sb.appendBuffer(bytes)
      s.next++
    } catch(error) {
      if (!this.valid(s))return
      if (epoch!==this.epoch && error.name==='AbortError') {
        queueMicrotask(()=>this.pump(s))
      } else if (error.name==='QuotaExceededError' && this.media.currentTime>8) {
        sb.remove(0,this.media.currentTime-5)
      } else if (error.name==='NotSupportedError') this.recover(s,error)
      else this.fail(s,error)
    } finally {s.busy=false}
  }
  async file(s) {
    // Older browsers without an MPEG SourceBuffer can still play a complete
    // decrypted track with the system decoder. No clear audio is persisted.
    try {
      const data=[]
      for(let j=0;j<s.parts.length;j+=3) {
        const batch=await Promise.all(s.parts.slice(j,j+3).map((_,k)=>this.stream.read(s.index,j+k)))
        if (!this.valid(s)) return
        data.push(...batch)
      }
      this.media.src=s.url=URL.createObjectURL(new Blob(data,{type:this.mime}))
      s.ready=true
      if (s.offset) this.media.currentTime=s.offset
      this.play(s)
    } catch (e) {this.fail(s,e)}
  }
  recover(s,error) {
    if (!this.valid(s))return
    if (s.whole) return this.fail(s,error)
    this.MSE=null
    this.openTrack(s.index,this.position(s.index) || s.offset,false,true)
  }
  fail(s,error) {
    if (!this.valid(s))return
    const position=this.position(s.index)
    this.stop()
    this.drop()
    this.onError(error,position)
  }
}

;
function mountReceiver(options) {
  'use strict'
  const {tracks, offline, stream} = options
  const root = document.documentElement
  const get = selector => document.querySelector(selector)
  const all = selector => [...document.querySelectorAll(selector)]
  const ru = root.lang === 'ru'
  const t = (en, russian) => ru ? russian : en
  const art = get('.full-art')
  if (art.showModal) {
    get('.jacket').addEventListener('click', event => {
      event.preventDefault()
      art.showModal()
    })
    get('.full-art .dismiss').addEventListener('click', () => art.close())
    art.addEventListener('click', event => { if (event.target === art) art.close() })
  }

  const pane = get('.receiver')
  const dial = get('.dial')
  const keys = all('.frequency')
  const readout = get('.read-mhz span')
  const unit = get('.read-mhz small')
  const rows = all('.station-row')
  const pilot = get('.pilot')
  const play = get('.listen')
  const repeat = get('.repeat')
  const slider = get('.wave input')
  const clock = all('.clock span')
  const progress = get('#progress-mask rect')
  const alert = get('.problem')
  const announce = get('.announce')
  const formatted = time => Math.floor(time/60)+':'+String(Math.floor(time%60)).padStart(2,'0')
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
  const canPlay = (window.AudioContext || window.webkitAudioContext) && window.FMRadio
  if (!stream && !canPlay) return // Plain offline links still work without Web Audio.
  const radio = stream ? new AlbumRadio(tracks,stream,finish,failed) : new window.FMRadio(tracks,offline,finish,failed)
  let selected = stream?0:1, wantsAudio = false, pausedAt = 0, loop = false
  let lastShown = -1, progressFrame = 0, movement = null
  let centers = [], focusIndex = 1, prefetched = -1
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  let pointer = 1, tipFrame = 0
  const help = get('#dial-help')
  const instructions = help.textContent
  let loadingTimer

  function loading(active) {
    clearTimeout(loadingTimer)
    pane.toggleAttribute('data-tuning',active)
    if (!active) {
      help.textContent = instructions
      return
    }
    help.textContent = t('Tuning in…','Идёт настройка…')
    announce.textContent = help.textContent
  }
  function preloadNext(index) {
    if (prefetched===index || (index===tracks.length-1 && !loop)) return
    prefetched = index
    radio.prefetch((index+1)%tracks.length)
  }
  if (stream) {
    radio.onApproach=preloadNext
    radio.onPause=()=>{if(wantsAudio) pause()}
    radio.onWaiting=()=>{
      clearTimeout(loadingTimer)
      loadingTimer=setTimeout(()=>{
        if (wantsAudio && !movement?.drag && radio.loading===radio.epoch) loading(true)
      },320)
    }
    radio.onPlaying=index=>{
      if (index!==selected || !wantsAudio) return
      const wasWaiting=pane.hasAttribute('data-tuning')
      loading(false)
      if (wasWaiting) announce.textContent=t('Playing','В эфире')+' · '+tracks[index].station
    }
  }

  function measure() {
    const box = dial.getBoundingClientRect()
    centers = keys.map(key => {
      const b = key.getBoundingClientRect()
      return b.left + b.width/2 - box.left
    })
    point(pointer)
  }
  function point(value) {
    pointer = clamp(value,1,keys.length)
    const k = Math.min(keys.length-2, Math.floor(pointer)-1)
    const left = centers[k] + (centers[k+1]-centers[k])*(pointer-1-k)
    dial.style.setProperty('--tip',left+'px')
  }
  function glide(index, instant=false) {
    cancelAnimationFrame(tipFrame)
    if (!index) return
    if (instant || reduce.matches || Math.abs(index-pointer)<.01) return point(index)
    const from = pointer, start = performance.now()
    const duration = 212 + Math.abs(from-index)*9
    function tick(now) {
      const f = clamp((now-start)/duration,0,1)
      point(from+(index-from)*(f*f*(3-2*f)))
      if (f<1) tipFrame = requestAnimationFrame(tick)
    }
    tipFrame = requestAnimationFrame(tick)
  }
  function readAt(x) {
    const offset = x - dial.getBoundingClientRect().left
    const i = centers.findIndex(c => c >= offset)
    if (i===-1) return keys.length
    if (i===0) return 1
    return i + (offset-centers[i-1])/(centers[i]-centers[i-1])
  }
  function frequency(index,position=index) {
    // Interpolate locally between printed presets. The two neighbours at
    // 93.0 and 93.7 keep the same physical target size as the wider gaps.
    let number = tracks[index].mhz || 'FM'
    if (index && position!==index) {
      const lower = Math.floor(position)
      const a = +tracks[lower].mhz, b = +tracks[lower+1].mhz
      number = (a+(b-a)*(position-lower)).toFixed(1)
    }
    if (readout.textContent!==number) readout.textContent = number
    unit.toggleAttribute('hidden',!index)
    pane.style.setProperty('--lock',String(1-1.10*Math.abs(position-index)))
  }
  function show(index) {
    frequency(index)
    if (lastShown===index) return
    lastShown = index
    pane.dataset.current = index
    dial.toggleAttribute('data-pilot', !index)
    const clip = tracks[index]
    get('.now h2').textContent = clip.station
    get('.now p').textContent = clip.program
    get('#signal-shape').setAttribute('d',clip.wave)
    slider.max = clip.duration
    slider.removeAttribute('aria-valuetext')
    clock[1].textContent = formatted(Math.round(clip.duration))
    keys.forEach((key,i) => key.setAttribute('aria-pressed',String(i+1===index)))
    rows.forEach((row,i) => {
      if (index===i) row.setAttribute('aria-current','true')
      else row.removeAttribute('aria-current')
    })
    paint(0)
  }
  function paint(time) {
    const span = tracks[lastShown].duration
    const seconds = clamp(time,0,span)
    progress.setAttribute('width',(seconds/span*432).toFixed(2))
    slider.value = seconds
    const next = formatted(seconds>=span-.002?Math.round(span):seconds)
    if (next!==clock[0].textContent || !slider.hasAttribute('aria-valuetext')) {
      clock[0].textContent = next
      slider.setAttribute('aria-valuetext',next+' / '+formatted(Math.round(span)))
    }
  }
  function update() {
    cancelAnimationFrame(progressFrame)
    const item = movement?.drag ? lastShown : selected
    const time = radio.position(item) ?? pausedAt
    if (!seeking) paint(time)
    if (wantsAudio) {
      if (!movement && tracks[item].duration-time < 2) preloadNext(item)
      progressFrame = requestAnimationFrame(update)
    }
  }
  function controls(speak=true) {
    if (stream && (!wantsAudio || movement?.drag)) loading(false)
    const action = wantsAudio ? t('Pause','Пауза') : t('Play','Слушать')
    const track = tracks[lastShown]
    pane.toggleAttribute('data-playing',wantsAudio)
    play.setAttribute('aria-label',action+' · '+track.station)
    pilot.setAttribute('aria-pressed',String(!lastShown && wantsAudio))
    pilot.setAttribute('aria-label',(!lastShown ? action : t('Start with the intro','Включить с интро'))+' · '+tracks[0].station)
    rows.forEach((row,i) => {
      const playing = wantsAudio && i===lastShown
      row.toggleAttribute('data-playing',playing)
      const {mhz,station,program,duration} = tracks[i]
      row.setAttribute('aria-label', [playing ? action : t('Play','Слушать'),station,
        mhz && mhz+' MHz',program,formatted(Math.round(duration))].filter(Boolean).join(' · '))
      row.setAttribute('aria-pressed',String(playing))
    })
    keys.forEach((key,i) => key.tabIndex = focusIndex===i+1 ? 0 : -1)
    if (speak) announce.textContent = [wantsAudio?t('Playing','В эфире'):t('Paused','Пауза'),
      track.station, track.mhz && track.mhz+' MHz', track.program].filter(Boolean).join(' · ')
    update()
  }
  function failed(error,position) {
    if (position!=null) pausedAt=position
    console.warn('Playback',error.message)
    releasePointer()
    wantsAudio = false
    alert.hidden = false
    alert.textContent = error.name==='NotAllowedError'
      ? t('Press play to allow audio in this browser.', 'Нажмите «Слушать», чтобы разрешить звук в браузере.')
      : t('Playback stopped. Check your connection and press play to resume.', 'Воспроизведение остановилось. Проверьте соединение и нажмите «Слушать».')
    show(selected)
    glide(selected)
    controls(false)
  }
  function start(index,style='direct',time=0) {
    seeking=false
    const wasPilot = !lastShown
    selected = index
    focusIndex = index || 1
    pausedAt = time >= tracks[index].duration-.02 ? 0 : time
    alert.hidden = true
    wantsAudio = true
    prefetched = -1
    if (stream) loading(false)
    show(index)
    glide(index,wasPilot)
    try {
      if (style==='land') radio.lock(index)
      else radio.cue(index,pausedAt,style)
      controls()
    } catch (e) { radio.stop(); failed(e) }
  }
  function pause() {
    seeking=false
    if (movement?.drag) selected = lastShown
    releasePointer()
    pausedAt = radio.position(selected) ?? pausedAt
    wantsAudio = false
    radio.stop()
    show(selected)
    focusIndex = selected || 1
    glide(selected,true)
    controls()
  }
  function choose(index) {
    if (movement?.drag) {
      const current = lastShown
      pause()
      if (current===index) return
    }
    if (index===selected) {
      if (wantsAudio) pause()
      else start(index,'direct',pausedAt)
    } else start(index,index && selected ? 'tune' : 'direct')
  }
  function finish(index) {
    if (index !== selected || !wantsAudio || movement?.drag) return
    if (index < tracks.length-1) start(index+1,!stream && index ? 'tune' : 'direct')
    else if (loop) start(0)
    else {
      wantsAudio = false
      radio.stop()
      pausedAt = tracks[index].duration
      controls(false)
      announce.textContent = t('End of the last station','Конец эфира')
    }
  }
  function skip(delta) {
    const next = (selected+delta+tracks.length)%tracks.length
    choose(next)
  }
  play.addEventListener('click',()=>wantsAudio ? pause() : choose(selected))
  pilot.addEventListener('click',()=>choose(0))
  get('.prev').addEventListener('click',()=>skip(-1))
  get('.next').addEventListener('click',()=>skip(1))
  repeat.addEventListener('click',()=>{
    loop = !loop
    repeat.setAttribute('aria-pressed', String(loop))
    if (stream && loop && wantsAudio && selected===tracks.length-1) radio.advance()
  })
  rows.forEach((row,index)=>{
    row.setAttribute('role','button')
    row.addEventListener('click',event=>{event.preventDefault(); choose(index)})
    row.addEventListener('keydown',event=>{
      if (event.key===' ') { event.preventDefault(); if (!event.repeat) choose(index) }
    })
  })
  let seeking=false
  function commitSeek() {
    if (movement) return
    const time = +slider.value
    seeking=false
    if (wantsAudio) {
      pausedAt = Math.min(time,tracks[selected].duration-.08)
      prefetched = -1
      radio.cue(selected,pausedAt,'direct')
    } else pausedAt = time
    paint(time)
  }
  slider.addEventListener('input',()=>{
    if (movement) return
    if (stream && slider.matches(':active')) {
      seeking=true
      paint(+slider.value)
    } else commitSeek()
  })
  slider.addEventListener('change',()=>{if (seeking) commitSeek()})
  slider.addEventListener('pointercancel',()=>{seeking=false})
  slider.addEventListener('keydown',e=>{
    if (!['ArrowLeft','ArrowRight'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    slider.value = +slider.value + (e.key==='ArrowRight' ? 1 : -1)
    slider.dispatchEvent(new Event('input',{bubbles:true}))
  })

  // Let vertical swipes scroll. Capture horizontal movement on the original
  // button so taps and native keyboard activation keep working normally.
  let suppressClick = false
  function releasePointer() {
    const m = movement
    movement = null
    if (!m) return
    if (m.drag) suppressClick = true
    if (m.handle.hasPointerCapture(m.id)) m.handle.releasePointerCapture(m.id)
    dial.classList.remove('dragging')
  }
  dial.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0 || movement) return
    const handle = e.target.closest('.frequency')
    if (!handle) return
    suppressClick = false
    measure()
    movement = {handle,id:e.pointerId,x:e.clientX,y:e.clientY,last:e.timeStamp,drag:false}
    handle.setPointerCapture(e.pointerId)
  })
  dial.addEventListener('pointermove', e => {
    const m = movement
    if (!m || e.pointerId!==m.id) return
    if (!m.drag) {
      const dx = Math.abs(e.clientX-m.x), dy = Math.abs(e.clientY-m.y)
      if (dx<4 || (e.pointerType==='touch' && dy>dx)) return
      m.drag = true
      wantsAudio = true
      alert.hidden = true
      pausedAt = 0
      dial.classList.add('dragging')
      cancelAnimationFrame(tipFrame)
    }
    const value = readAt(e.clientX)
    const index = Math.round(value)
    const changed = index !== lastShown || m.at === undefined
    const speed = clamp(74*Math.abs(value-(m.at ?? pointer))/Math.max(1,e.timeStamp-m.last),0,1)
    m.last = e.timeStamp
    m.at = value
    point(value)
    if (changed) {
      show(index)
      controls(false)
    }
    frequency(index,value)
    try { radio.drag(index,Math.abs(value-index)*2,speed,value) }
    catch (error) { radio.stop(); failed(error) }
  })
  dial.addEventListener('pointerup', e => {
    if (!movement || e.pointerId!==movement.id) return
    const { drag } = movement
    releasePointer()
    if (drag) {
      start(Math.round(readAt(e.clientX)),'land')
      if (dial.contains(document.activeElement)) keys[selected-1].focus({preventScroll:true})
    }
  })
  function cancelDrag(e) {
    if (movement && e.pointerId===movement.id) {
      if (movement.drag) pause()
      else releasePointer()
    }
  }
  dial.addEventListener('pointercancel',cancelDrag)
  dial.addEventListener('lostpointercapture',cancelDrag)
  keys.forEach((key,i) => {
    key.addEventListener('click', e => {
      if (suppressClick && e.detail) {suppressClick=false; return}
      choose(i+1)
    })
    key.addEventListener('keydown', e => {
      if (e.altKey || e.ctrlKey || e.metaKey || movement) return
      const targets = {ArrowLeft:i,ArrowRight:i+2,ArrowUp:i+2,ArrowDown:i,Home:1,End:keys.length}
      if (!(e.key in targets)) return
      e.preventDefault()
      const next = clamp(targets[e.key],1,keys.length)
      keys[next-1].focus({preventScroll:true})
      if (next!==selected || !wantsAudio && next!==i+1) choose(next)
    })
  })
  // With the mouse held, Space on an active button can dispatch an extra
  // keyboard click on keyup, even when keydown was prevented.
  let cancelSpace = false
  document.addEventListener('keyup', e => {
    if (e.key===' ' && cancelSpace) {
      e.preventDefault()
      cancelSpace = false
    }
  })
  document.addEventListener('keydown',e => {
    if (art.open || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return
    if (e.key==='Escape' && movement) {pause();return}
    const free = e.target===document.body || e.target===root
    if (e.key===' ' && (free || movement?.drag || cancelSpace)) {
      e.preventDefault()
      cancelSpace = true
      if (!e.repeat) wantsAudio ? pause() : choose(selected)
    }
    if ((free || e.target.closest('.keys')) && ['ArrowLeft','ArrowRight'].includes(e.key)) {
      e.preventDefault()
      skip(e.key==='ArrowRight' ? 1 : -1)
    }
  })
  window.addEventListener('blur',()=>{ cancelSpace = false; if (movement?.drag) pause(); else releasePointer() })
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden && movement?.drag) pause()
  })
  window.addEventListener('pagehide',()=>{ if (wantsAudio) pause() })
  root.classList.add('fm-enabled')
  show(selected)
  controls(false)
  measure()
  if (window.ResizeObserver) new ResizeObserver(measure).observe(dial)
  else window.addEventListener('resize',measure)
}

if (document.getElementById('signals')) {
  mountReceiver(JSON.parse(document.getElementById('signals').textContent))
}

;
// The link fragment is processed locally. No cookies, storage or analytics.
const query = new URLSearchParams(location.search)
const forced = query.get('lang')
const language = forced==='ru'||forced==='en' ? forced :
  /^ru(?:[-_]|$)/i.test(navigator.language || navigator.languages?.[0] || '') ? 'ru' : 'en'
const ru = language==='ru'
const translate = (en, russian) => ru ? russian : en
const root = document.documentElement
root.lang = language
const notice = document.querySelector('.invitation')
const heading = notice.querySelector('h1')
const details = notice.querySelector('p')
const missing = () => {
  notice.dataset.state = 'locked'
  heading.textContent = translate('Private link', 'Закрытая ссылка')
  details.textContent = translate('Open the full link, including the key after\u00a0#.', 'Откройте ссылку целиком, включая ключ после знака\u00a0#.')
}
const unavailable = () => {
  notice.dataset.state = 'unavailable'
  heading.textContent = translate('Open in a browser', 'Откройте в браузере')
  details.textContent = translate('Copy the complete link into a current version of Safari, Chrome or Firefox.', 'Скопируйте полную ссылку в актуальную версию Safari, Chrome или Firefox.')
}

function navigation(view) {
  const menu = view.querySelector('#menu')
  const toggle = view.querySelector('.toggle')
  const sections = Array.from(menu.querySelectorAll('a[href^="#"]'))
  const lang = view.querySelector('.lang-link')
  const nextURL = new URL(location.href)
  nextURL.search = '?lang='+(ru?'en':'ru')
  lang.href = nextURL.href
  const setOpen = open => {
    toggle.setAttribute('aria-expanded',String(open))
    menu.classList.toggle('expanded',open)
  }
  toggle.addEventListener('click',()=>{
    const open = !menu.classList.contains('expanded')
    setOpen(open)
    if (open) sections[0].focus({preventScroll:true})
  })
  document.addEventListener('click',event=>{ if (!toggle.contains(event.target)) setOpen(false) })
  document.addEventListener('keydown',event=>{
    if (event.key==='Escape' && menu.classList.contains('expanded')) {
      setOpen(false)
      toggle.focus({preventScroll:true})
    }
  })
  document.addEventListener('focusin',event=>{
    if (!toggle.contains(event.target) && !menu.contains(event.target)) setOpen(false)
  })
  matchMedia('(max-width:850px)').addEventListener('change',()=>setOpen(false))
  // In-page jumps must never replace the access fragment.
  view.querySelectorAll('a[href^="#"]').forEach(a=>{
    const id = a.hash.slice(1)
    const target = document.getElementById(id)
    if (!target) return
    a.addEventListener('click',event=>{
      event.preventDefault()
      setOpen(false)
      target.scrollIntoView({block:'start'})
      target.setAttribute('tabindex','-1')
      target.focus({preventScroll:true})
    })
  })
  let last
  function highlight() {
    const atStory = document.getElementById('air').getBoundingClientRect().top <=
      view.querySelector('.bar').offsetHeight+Math.min(180,innerHeight*.27)
    if (last===atStory) return
    last = atStory
    for (const link of sections) {
      if ((link.hash==='#air')===atStory) link.setAttribute('aria-current','location')
      else link.removeAttribute('aria-current')
    }
    if (atStory) nextURL.searchParams.set('section','air')
    else nextURL.searchParams.delete('section')
    lang.href = nextURL.href
  }
  addEventListener('scroll',highlight,{passive:true})
  addEventListener('resize',highlight)
  root.classList.add('ready')
  if (query.get('section')==='air') document.getElementById('air').scrollIntoView({behavior:'instant'})
  highlight()
}

async function unlock() {
  const token = location.hash.slice(1)
  if (!/^[\w-]{43}$/.test(token)) return missing()
  const raw = Uint8Array.from(atob(token.replace(/-/g,'+').replace(/_/g,'/')+'='),ch=>ch.charCodeAt(0))
  if (btoa(String.fromCharCode(...raw)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')!==token) return missing()
  if (!window.isSecureContext || !window.crypto?.subtle) return unavailable()
  heading.textContent = translate('Opening…','Открываем…')
  const key = await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['decrypt'])
  raw.fill(0)
  // Bound memory use on phones. Only ciphertext is stored in this short LRU.
  const cache = new Map()
  const pending = new Map()
  async function download(name,priority,signal) {
    // Retry transport errors once. A missing file, an invalid link or an
    // authentication failure should never trigger a retry.
    for (let attempt=0;attempt<2;attempt++) {
      if (signal.aborted) throw new DOMException('Station changed','AbortError')
      const controller = new AbortController()
      const cancel = ()=>controller.abort()
      signal.addEventListener('abort',cancel,{once:true})
      let timeout = setTimeout(cancel,attempt?40000:20000)
      try {
        const result = await fetch('./'+name, {signal:controller.signal, mode:'same-origin', credentials:'omit',
          redirect:'error', referrerPolicy:'no-referrer', cache:'force-cache', priority})
        if ([502,503,504].includes(result.status)) throw new TypeError('Temporary network error')
        if (!result.ok) throw Error('Missing asset')
        clearTimeout(timeout)
        // A slow but advancing transfer is still healthy. Time out only
        // when there has been no progress, not after 45s of useful work.
        timeout = setTimeout(cancel,45000)
        if (!result.body?.getReader) return new Uint8Array(await result.arrayBuffer())
        // Keep the native body reader for the original response and observe
        // progress on a copy. Each authenticated part is at most 1 MiB.
        const reader=result.clone().body.getReader()
        const watch=async()=>{
          try {
            while(!(await reader.read()).done){
              clearTimeout(timeout)
              timeout=setTimeout(cancel,45000)
            }
          } finally { reader.releaseLock() }
        }
        const [bytes]=await Promise.all([result.arrayBuffer(),watch()])
        return new Uint8Array(bytes)
      } catch (error) {
        if (signal.aborted || attempt || (!controller.signal.aborted && error.name!=='TypeError')) throw error
      } finally {
        clearTimeout(timeout)
        signal.removeEventListener('abort',cancel)
      }
      await new Promise(resolve=>setTimeout(resolve,650))
    }
  }
  function getBytes(name,priority='high') {
    if (!/^[a-f0-9]{24}\.bin$/.test(name)) throw Error('Invalid asset')
    let promise = cache.get(name)
    if (promise) cache.delete(name)
    else {
      const controller=new AbortController()
      pending.set(name,controller)
      promise = download(name,priority,controller.signal).catch(error=>{
        if (cache.get(name)===promise) cache.delete(name)
        throw error
      }).finally(()=>{
        if(pending.get(name)===controller) pending.delete(name)
      })
    }
    cache.set(name,promise)
    if (cache.size>28) cache.delete(cache.keys().next().value)
    return promise
  }
  async function read(name,label) {
    const bytes = await getBytes(name)
    try {
      const params = {name:'AES-GCM',iv:bytes.subarray(0,12),tagLength:128,
        additionalData:new TextEncoder().encode('alexei.systems/listen/v1/'+label)}
      return await crypto.subtle.decrypt(params,key,bytes.subarray(12))
    } catch (error) {
      cache.delete(name)
      throw error
    }
  }
  const pack = JSON.parse(new TextDecoder().decode(await read('df3f47f9e953b974d92c372d.bin','page')))
  const stream = {
    records:pack.records,
    // Drop unfinished transfers on pause, skip or distant seek. Retain all
    // complete segments and any active request needed by the next station.
    focus:(i,first,whole=false)=>{
      const keep=new Set(i==null ? [] : pack.records[i].parts.slice(first,whole?undefined:first+3).map(p=>p.name))
      for (const [name,controller] of pending) {
        if (keep.has(name)) continue
        pending.delete(name)
        cache.delete(name)
        controller.abort()
      }
    },
    read:(i,j)=>read(pack.records[i].parts[j].name,'song/'+i+'/'+j),
    warm:(i,j)=>getBytes(pack.records[i].parts[j].name,'low')
  }
  const page = pack[language]
  const fragment = document.createElement('template')
  // Only authenticated, prebuilt markup goes into the page.
  fragment.innerHTML = page.body
  const content = fragment.content
  const art = new Blob([await read(pack.cover,'art')],{type:'image/jpeg'})
  const picture = URL.createObjectURL(art)
  content.querySelectorAll('img[data-art]').forEach(img=>img.src=picture)
  content.querySelector('.jacket').href = picture
  if (location.hash.slice(1)!==token) return
  document.title = page.title
  document.body.replaceChildren(content)
  navigation(document.body)
  mountReceiver({tracks:page.tracks,stream})
}

addEventListener('hashchange',()=>location.reload())
unlock().catch(error=>{
  if (error.name==='OperationError' || error.name==='InvalidCharacterError') return missing()
  notice.dataset.state = 'error'
  heading.textContent = translate('Couldn’t load the page','Не удалось загрузить страницу')
  details.textContent = translate('Check your connection and try again.', 'Проверьте соединение и попробуйте ещё раз.')
  const retry = document.createElement('button')
  retry.type = 'button'
  retry.className = 'btn outline'
  retry.textContent = translate('Try again','Повторить')
  retry.addEventListener('click',()=>location.reload())
  notice.append(retry)
  document.body.replaceChildren(notice)
})

;})()