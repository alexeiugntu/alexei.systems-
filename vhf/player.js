(() => {
  'use strict'
  const album = document.querySelector('.record')
  const ru = document.documentElement.lang === 'ru'
  const status = album.querySelector('.play-status')
  const art = album.querySelector('.artwork')
  const sleeve = art.querySelector('img')
  const zoom = album.querySelector('#sleeve')
  const rows = [...album.querySelectorAll('.track')]
  let active = null

  if (zoom.showModal) {
    const large = zoom.querySelector('img')
    const caption = zoom.querySelector('p')
    const covers = [
      {src:sleeve.src, title:ru ? 'Альбом' : 'Album', alt:sleeve.alt},
      ...rows.map((row,i) => ({
        src:row.querySelector('.track-thumb').dataset.cover,
        title:String(i+1).padStart(2, '0') + ' · ' + row.dataset.title,
        alt:(ru ? 'Обложка трека ' : 'Cover for ') + row.dataset.title
      }))
    ]
    let current = 0
    function show(index) {
      current = (index + covers.length) % covers.length
      const {src, title, alt} = covers[current]
      large.src = src
      large.alt = alt
      caption.textContent = current ? title : title + ' · Still Somewhere'
    }
    art.disabled = false
    art.addEventListener('click', () => {
      show(rows.indexOf(active) + 1)
      zoom.showModal()
    })
    zoom.querySelector('.dismiss').addEventListener('click', () => zoom.close())
    zoom.addEventListener('click', event => { if (event.target === zoom) zoom.close() })
    zoom.querySelectorAll('[data-cover-step]').forEach(button => {
      button.addEventListener('click', () => show(current + Number(button.dataset.coverStep)))
    })
    zoom.addEventListener('keydown', event => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        show(current + (event.key === 'ArrowLeft' ? -1 : 1))
      }
    })
    let start
    large.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary) return
      start = event
      large.setPointerCapture(event.pointerId)
    })
    large.addEventListener('pointercancel', () => {start = null})
    large.addEventListener('pointerup', event => {
      if (!start || event.pointerId !== start.pointerId) return
      const dx = event.clientX - start.clientX
      const dy = event.clientY - start.clientY
      if (Math.abs(dx) > Math.max(35, Math.abs(dy)*1.3)) show(current + (dx < 0 ? 1 : -1))
      start = null
    })
  }

  for (const row of rows) {
    const title = row.dataset.title
    const button = row.querySelector('.play')
    button.disabled = false
    const link = row.querySelector('.clip-link')
    const audio = document.createElement('audio')
    audio.preload = 'none'
    audio.src = link.href
    link.replaceWith(audio)
    const timeline = row.querySelector('.timeline')
    const slider = timeline.querySelector('input')
    const timer = row.querySelector('.counter')
    const action = button.querySelector('.clip-action')
    const label = action.textContent
    const pause = ru ? 'Пауза' : 'Pause'
    const duration = Number(slider.max)

    function setPlaying(playing) {
      row.classList.toggle('playing', playing)
      action.textContent = playing ? pause : label
    }
    function position(time) {
      const t = Math.min(duration, time)
      const now = '0:' + String(Math.floor(t)).padStart(2, '0')
      timer.textContent = now + ' / 0:20'
      slider.value = String(t)
      slider.setAttribute('aria-valuetext', now + ' / 0:20')
      timeline.style.setProperty('--position', (t/duration*100) + '%')
    }
    function select() {
      if (active === row) return
      if (active) {
        const previous = active.querySelector('audio')
        previous.pause()
        if (previous.readyState) previous.currentTime = 0
        active.classList.remove('selected')
      }
      active = row
      row.classList.add('selected')
      sleeve.src = row.querySelector('.track-thumb').dataset.cover
      sleeve.alt = (ru ? 'Обложка трека ' : 'Cover for ') + title
      art.setAttribute('aria-label', (ru ? 'Увеличить обложку ' : 'Enlarge cover for ') + title)
      status.textContent = ''
    }
    audio.addEventListener('play', () => {
      if (row !== active) { audio.pause(); return }
      setPlaying(true)
    })
    audio.addEventListener('pause', () => setPlaying(false))
    audio.addEventListener('timeupdate', () => position(audio.currentTime))
    audio.addEventListener('ended', () => {
      setPlaying(false)
      position(duration)
    })
    // Tiny static preview servers may deliver a whole MP3 without HTTP range support.
    // In that case, keep a seekable object URL only for a clip the listener scrubs.
    let loadingFile = false
    let targetTime = 0
    slider.addEventListener('input', async () => {
      targetTime = +slider.value
      position(targetTime)
      if (loadingFile || !audio.readyState) return
      if (audio.src.startsWith('http') && (!audio.seekable.length || audio.seekable.end(0) === 0)) {
        loadingFile = true
        try {
          const response = await fetch(audio.src)
          if (!response.ok) throw new Error('Audio unavailable')
          const blob = await response.blob()
          if (active !== row) return
          const resume = !audio.paused
          audio.src = URL.createObjectURL(blob)
          await new Promise((resolve,reject) => {
            audio.addEventListener('loadedmetadata', resolve, {once:true})
            audio.addEventListener('error', reject, {once:true})
            audio.load()
          })
          if (active !== row) return
          audio.currentTime = targetTime
          if (resume) await audio.play()
        } catch {
          if (active === row) status.textContent = ru ? 'Перемотка недоступна.' : 'Seeking unavailable.'
        } finally {
          loadingFile = false
        }
      } else {
        audio.currentTime = targetTime
      }
    })
    button.addEventListener('click', async () => {
      select()
      const replay = audio.ended || audio.currentTime >= duration
      if (!audio.paused && !replay) { audio.pause(); return }
      if (replay) audio.currentTime = 0
      status.textContent = ''
      try {
        await audio.play()
      } catch (error) {
        if (active !== row || error.name === 'AbortError') return
        setPlaying(false)
        status.textContent = ru ? 'Не удалось воспроизвести фрагмент. Попробуйте ещё раз.' : 'The preview could not play. Please try again.'
      }
    })
  }
  window.addEventListener('pagehide', () => active?.querySelector('audio').pause())
  album.classList.add('enhanced')
})()
