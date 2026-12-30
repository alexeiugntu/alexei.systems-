(() => {
  'use strict'
  const root = document.documentElement
  const ru = root.lang === 'ru'
  const one = selector => document.querySelector(selector)
  const all = selector => Array.from(document.querySelectorAll(selector))
  const menu = one('#menu')
  const toggle = one('.toggle')
  const lang = one('.lang-link')
  const links = all('#menu a[href^="#"]')
  const locations = links.map(a => document.getElementById(a.hash.slice(1)))
  const setMenu = open => {
    toggle.setAttribute('aria-expanded', String(open))
    menu.classList.toggle('expanded', open)
  }
  toggle.addEventListener('click', () => {
    const open = !menu.classList.contains('expanded')
    setMenu(open)
    if (open) links[0].focus({preventScroll:true})
  })
  document.addEventListener('click', event => {
    if (!toggle.contains(event.target)) setMenu(false)
  })
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.classList.contains('expanded')) {
      setMenu(false)
      toggle.focus({preventScroll:true})
    }
  })
  document.addEventListener('focusin', event => {
    if (!toggle.contains(event.target) && !menu.contains(event.target)) setMenu(false)
  })
  matchMedia('(max-width:850px)').addEventListener('change', () => setMenu(false))
  // Keep the relative links directly usable from the downloaded folder as well.
  if (/^https?:$/.test(location.protocol)) {
    // Keep an explicit English choice across pages without writing a cookie.
    const english = new URL(location.href).searchParams.get('lang') === 'en'
    const preferRussian = /^ru(?:[-_]|$)/i.test(navigator.language || navigator.languages?.[0] || '')
    all('a[href*="index.html"]').forEach(a => {
      const url = new URL(a.href)
      url.pathname = url.pathname.replace(/index\.html$/, '')
      if ((a === lang && ru && preferRussian) || (a !== lang && !ru && english)) {
        url.searchParams.set('lang', 'en')
      }
      a.href = url.href
    })
  } else if (location.protocol === 'file:') {
    all('a[download]').forEach(a => { a.target = '_blank'; a.rel = 'noopener' })
  }
  let pending = false
  let activeSection
  function highlight() {
    pending = false
    const limit = one('.bar').offsetHeight + Math.min(innerHeight * .26, 180)
    let index = 0
    locations.forEach((section,i) => {
      if (section.getBoundingClientRect().top <= limit) index = i
    })
    if (scrollY + innerHeight >= root.scrollHeight - 2) index = links.length-1
    const active = locations[index]
    if (activeSection === active) return
    activeSection = active
    links.forEach((a,i) => {
      if (index === i) a.setAttribute('aria-current','location')
      else a.removeAttribute('aria-current')
    })
    lang.hash = index ? active.id : ''
  }
  function queueHighlight() {
    if (!pending) requestAnimationFrame(highlight)
    pending = true
  }
  addEventListener('scroll', queueHighlight, { passive:true })
  addEventListener('resize', queueHighlight)
  addEventListener('pageshow', queueHighlight)
  lang.addEventListener('click', () => {
    // A fragment jump can complete just before the next animation frame.
    highlight()
    if (location.hash && scrollY === 0 && locations.some(s => s.id === location.hash.slice(1))) {
      lang.hash = location.hash
    }
  })
  if (window.ResizeObserver) new ResizeObserver(queueHighlight).observe(document.body)
  root.classList.add('ready')
  highlight()

  const drawing = one('.drawing')
  if (drawing) {
    const figures = all('.slide')
    let current = 0
    function step(n) {
      current = (current + n + figures.length) % figures.length
      figures.forEach((el,i) => {
        el.classList.toggle('current', i === current)
        el.setAttribute('aria-hidden',String(i !== current))
      })
      one('.serial').textContent = (ru ? 'РИС. ' : 'FIG. ') + String(current + 1).padStart(2,'0')
      one('.figure-title').textContent = figures[current].dataset.title
    }
    all('[data-step]').forEach(button => button.addEventListener('click', () => step(+button.dataset.step)))
    drawing.addEventListener('keydown', event => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        step(event.key === 'ArrowLeft' ? -1 : 1)
      }
    })
    let start
    const plate = one('.plate')
    plate.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary) return
      start = event
      plate.setPointerCapture(event.pointerId)
    })
    plate.addEventListener('pointercancel', () => {start = null})
    plate.addEventListener('pointerup', event => {
      if (!start || start.pointerId !== event.pointerId) return
      const dx = event.clientX - start.clientX
      const dy = event.clientY - start.clientY
      if (Math.abs(dx) > Math.max(35, Math.abs(dy)*1.3)) step(dx < 0 ? 1 : -1)
      start = null
    })
  }

  const modal = one('#detail')
  if (modal) {
    const filters = all('[data-filter]')
    const projects = all('.project')
    const projectFor = hash => projects.find(p => hash === '#' + p.id)
    const container = modal.querySelector('.contents')
    let opened = null
    function filter(group) {
      projects.forEach(p => {p.hidden = group !== 'all' && group !== p.dataset.group})
      filters.forEach(b => b.setAttribute('aria-pressed',String(b.dataset.filter === group)))
      queueHighlight()
    }
    filters.forEach(b => b.addEventListener('click', () => {
      filter(b.dataset.filter)
      if (location.hash in oldSections) history.replaceState(null, '', '#projects')
    }))

    function hide() {
      if (!opened) return
      modal.close()
      opened.append(container.firstElementChild)
      opened = null
    }
    function show(project, push) {
      if (!project || opened === project) return
      if (project.hidden) filter('all')
      if (!modal.showModal) {
        project.open = true
        project.scrollIntoView()
        return
      }
      hide()
      if (push) history.pushState({detail:project.id}, '', '#' + project.id)
      opened = project
      container.append(project.querySelector('article'))
      modal.setAttribute('aria-labelledby','title-' + project.id)
      modal.showModal()
      modal.scrollTop = 0
    }
    function dismiss() {
      if (!opened) return
      if (history.state?.detail === opened.id) {
        history.back()
      } else {
        const project = opened
        hide()
        history.replaceState(null, '', '#projects')
        project.querySelector('summary').focus({preventScroll:true})
      }
    }
    const oldSections = { '#engineering':'engineering', '#creative':'creative', '#music-tech':'audio' }
    function syncLocation() {
      const project = projectFor(location.hash)
      if (project) show(project,false)
      else {
        hide()
        const group = oldSections[location.hash]
        if (group) {
          filter(group)
          one('#projects').scrollIntoView()
        }
      }
    }
    projects.forEach(project => {
      const trigger = project.querySelector('summary')
      if (modal.showModal) trigger.setAttribute('aria-haspopup','dialog')
      trigger.addEventListener('click', event => {
        if (!modal.showModal) return
        event.preventDefault()
        show(project, true)
      })
    })
    all('a[href^="#"]').forEach(a => {
      const project = projectFor(a.hash)
      if (project) a.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) return
        event.preventDefault()
        show(project,true)
      })
    })
    modal.addEventListener('cancel', event => {event.preventDefault(); dismiss()})
    modal.addEventListener('click', event => {if (event.target === modal) dismiss()})
    modal.querySelector('.dismiss').addEventListener('click', dismiss)
    addEventListener('popstate', syncLocation)
    addEventListener('hashchange', syncLocation)
    syncLocation()
  }

  const copy = one('.copy')
  if (copy) {
    const feedback = one('.copy-status')
    const address = one('.address a').textContent.trim()
    let timer
    copy.addEventListener('click', async () => {
      clearTimeout(timer)
      try {
        await navigator.clipboard.writeText(address)
        copy.classList.add('ok')
        feedback.textContent = ru ? 'Адрес скопирован' : 'Email copied'
      } catch {
        const range = document.createRange()
        range.selectNodeContents(one('.address a'))
        getSelection().removeAllRanges()
        getSelection().addRange(range)
        feedback.textContent = ru ? 'Адрес выделен. Выберите «Копировать».' : 'Email selected. Choose Copy.'
      }
      timer = setTimeout(() => {
        copy.classList.remove('ok')
        feedback.textContent = ''
      }, 3200)
    })
  }
})()
