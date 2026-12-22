// Minimal browser adapter for the studio's event handlers. No layout or audio decoding.
import { readFile } from 'node:fs/promises'
import { resolveObjectURL } from 'node:buffer'
import { Worker as NodeWorker } from 'node:worker_threads'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const dist = new URL('../dist/', import.meta.url)
export const assets = (name) => readFile(new URL(name, dist))
export const downloads = []
export const workers = []

class Element {
  children = []
  dataset = {}
  attributes = {}
  textContent = ''
  hidden = false
  classList = {
    add: (name) => { this.className = (this.className || '') + ' ' + name },
    remove: (name) => { this.className = (this.className || '').split(' ').filter(x => x !== name).join(' ') },
  }
  constructor(tag) { this.tag = tag }
  append(...items) {
    for (const x of items) {
      if (x instanceof Element) {
        this.children.push(x)
        x.parent = this
      }
    }
  }
  replaceChildren(...items) { this.children = []; this.append(...items) }
  setAttribute(name, value) {
    this.attributes[name] = String(value)
    if (name.startsWith('data-')) this.dataset[name.slice(5)] = String(value)
    if (name === 'class') this.className = value
    if (name === 'hidden') this.hidden = true
  }
  getAttribute(name) { return this.attributes[name] ?? null }
  matches(s) {
    if (s.startsWith('#')) return this.attributes.id === s.slice(1)
    if (s.startsWith('.')) return this.className?.split(/\s+/).includes(s.slice(1))
    if (s.startsWith('[')) return s.slice(1, -1) in this.attributes
    return this.tag === s
  }
  querySelectorAll(selector) {
    const [head, ...rest] = selector.split(' ')
    const found = []
    for (const child of this.children) {
      if (child.matches(head)) {
        if (rest.length) found.push(...child.querySelectorAll(rest.join(' ')))
        else found.push(child)
      }
      found.push(...child.querySelectorAll(selector))
    }
    return found
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] }
  click() {
    if (this.tag === 'a') {
      downloads.push({ filename: this.download, blob: resolveObjectURL(this.href), url: this.href })
      return
    }
    assert(!this.disabled, 'Control is disabled')
    return this.onclick({ target: this })
  }
  showModal() { this.open = true }
  close() { this.open = false }
  scrollIntoView() {}
  focus() {}
  getContext() { return { clearRect() {} } }
  addEventListener() {}
  set innerHTML(markup) { this.replaceChildren(...parse(markup).children) }
}

// Read the actual element IDs, nesting, attributes and mode buttons from the bundled HTML.
function parse(html) {
  const page = new Element('document')
  let el = page
  for (const [, end, name, attrs] of html.matchAll(/<(\/?)(\w+)\b([^>]*)>/g)) {
    if (end) {
      assert.equal(el.tag, name)
      el = el.parent
      continue
    }
    const child = new Element(name)
    for (const [, key, value] of attrs.matchAll(/([\w:-]+)(?:="([^"]*)")?/g))
      child.setAttribute(key, value ?? '')
    el.append(child)
    if (!attrs.trim().endsWith('/') && !['meta', 'link', 'input', 'img', 'br', 'hr'].includes(name))
      el = child
  }
  assert.equal(el, page)
  return page
}

const page = parse((await assets('index.html')).toString())
export const byId = (id) => page.querySelector('#' + id)
export const all = (selector) => page.querySelectorAll(selector)
page.getElementById = byId
page.createElement = (name) => new Element(name)
page.createTextNode = (text) => text

class Audio {
  paused = true
  currentTime = 0
  constructor(src) { this.src = src }
  async play() { this.paused = false; this.onplay?.() }
  pause() { this.paused = true; this.onpause?.() }
  removeAttribute(key) { delete this[key] }
  load() { this.currentTime = 0 }
}

class Worker {
  sent = []
  constructor(url) {
    assert.equal(url.href, new URL('voice-worker.mjs', dist).href)
    workers.push(this)
    if (process.env.ACCENTMIRROR_ENGINE === '1') {
      this.thread = new NodeWorker(new URL('player-worker.mjs', import.meta.url))
      this.thread.on('error', (err) => { this.error = err; this.onerror(err) })
    }
  }
  postMessage(data) {
    this.sent.push(data)
    if (this.thread) {
      this.result = this.forward()
      this.thread.postMessage(data)
    }
  }
  async forward() {
    for (;;) {
      const [data] = await once(this.thread, 'message')
      this.onmessage({ data })
      if (data.error) throw Error(data.error)
      if (!data.message) return data
    }
  }
  terminate() { this.terminated = true; this.thread?.terminate() }
}

Object.assign(globalThis, {
  document: page,
  location: new URL('http://127.0.0.1:8765/'),
  window: new EventTarget(),
  matchMedia: () => ({ matches: true }),
  devicePixelRatio: 1,
  ResizeObserver: class { observe() {} },
  requestAnimationFrame: () => 1,
  cancelAnimationFrame() {},
  Audio,
  Worker,
  fetch: async (name) => {
    if (name === '/api/health') return Response.json({ free: false })
    assert.match(name, /^audio\/demo\//)
    return new Response(await assets(name))
  },
})
