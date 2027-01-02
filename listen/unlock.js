/* This file contains no credentials. Open only the authenticated package for
   this route. Store neither the invitation nor the decoded media on disk. */
;(() => {
  'use strict'
  const choice=new URLSearchParams(location.search).get('lang')
  const ru=choice==='ru'||(choice!=='en'&&/^ru(?:[-_]|$)/i.test(navigator.language||''))
  const t=(a,b)=>ru?a:b
  document.documentElement.lang=ru?'ru':'en'
  const screen=document.querySelector('.keyhole')
  function status(mode,title,body) {
    screen.dataset.state=mode
    screen.querySelector('h1').textContent=title
    screen.querySelector('p').textContent=body
    const button=screen.querySelector('button')
    button.hidden=mode!=='retry'
    button.textContent=t('Повторить','Try again')
    button.onclick=()=>location.reload()
  }
  function locked(){
    status('locked',t('Закрытая ссылка','Private link'),
      t('Откройте ссылку целиком, включая ключ после знака #.','Open the full invitation, including the key after #.'))
  }
  async function open(){
    const token=location.hash.substring(1)
    if(!/^[\w-]{43}$/.test(token))return locked()
    if(!window.isSecureContext || !window.crypto?.subtle) return status('browser',
      t('Откройте в браузере','Open in a browser'),
      t('Скопируйте полную ссылку в Safari или Chrome.','Copy the complete invitation into Safari or Chrome.'))
    const text=token.replace(/-/g,'+').replace(/_/g,'/')+'='
    const raw=atob(text)
    if(raw.length!==32 || btoa(raw)!==text)return locked()
    status('opening',t('Открываем…','Opening…'),'')
    const key=await crypto.subtle.importKey('raw',Uint8Array.from(raw,c=>c.charCodeAt(0)),'AES-GCM',false,['decrypt'])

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


    const packet=JSON.parse(new TextDecoder().decode(await read('a8d6d0ca7f7555f1a6951503.bin','page')))
    if(location.hash!=='#'+token) return
    const records=packet.tracks
    const pictures=new Map()
    const covers=new Set(Object.values(packet.cover))
    const assets={
      records,
      preview:lang=>packet.thumb[lang],
      focus(index,first=0,whole=false){
        const keep=new Set(index==null?[]:records[index].parts.slice(first,whole?undefined:first+3).map(p=>p.name))
        for(const [name,controller] of pending){
          if(covers.has(name) || keep.has(name))continue
          pending.delete(name)
          cache.delete(name)
          controller.abort()
        }
      },
      block:(i,j)=>read(records[i].parts[j].name,'song/'+i+'/'+records[i].parts[j].slot),
      async part(i,j){
        const full=await assets.block(i,j)
        return records[i].parts[j].cut ? full.slice(records[i].parts[j].cut):full
      },
      warm:(i,j=0)=>getBytes(records[i].parts[j].name,'low').catch(()=>{}),
      async image(lang){
        if(!pictures.has(lang)){
          const request=read(packet.cover[lang],'art/'+lang)
            .then(data=>URL.createObjectURL(new Blob([data],{type:'image/jpeg'})))
            .catch(error=>{pictures.delete(lang);throw error})
          pictures.set(lang,request)
        }
        return pictures.get(lang)
      }
    }
    const template=document.createElement('template')
    template.innerHTML=packet.body
    const start=document.createElement('script')
    const source=URL.createObjectURL(new Blob([packet.app],{type:'text/javascript'}))
    packet.app=null
    start.src=source
    window.RECEIVING=records
    window.broadcastAssets=assets
    document.title=packet.title
    document.body.replaceChildren(template.content)
    await new Promise((resolve,reject)=>{
      start.onload=()=>{URL.revokeObjectURL(source);start.remove();resolve()}
      start.onerror=()=>{URL.revokeObjectURL(source);reject(Error('Could not open interface'))}
      document.head.append(start)
    })
    if (!document.getElementById('chassis')) throw Error('Could not start interface')
  }
  addEventListener('hashchange',()=>location.reload())
  open().catch(error=>{
    if(error.name==='OperationError' || error.name==='InvalidCharacterError')return locked()
    document.body.replaceChildren(screen)
    status('retry',t('Страница не загрузилась','Unable to open the page'),
      t('Проверьте соединение и попробуйте ещё раз.','Check your connection and try again.'))
  })
})()
