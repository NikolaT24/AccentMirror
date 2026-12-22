let clock = 0,
  energy = 0,
  live = false,
  field,
  tick = 0
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const fit = (canvas) => {
  const w = canvas.clientWidth,
    h = canvas.clientHeight,
    scale = Math.min(devicePixelRatio || 1, 2)
  if (!w || !h) return null
  if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
    canvas.width = Math.round(w * scale)
    canvas.height = Math.round(h * scale)
  }
  const c = canvas.getContext('2d')
  c.setTransform(scale, 0, 0, scale, 0, 0)
  c.clearRect(0, 0, w, h)
  return [c, w, h]
}

function ribbons() {
  const view = fit(field)
  if (!view) return
  const [ctx, w, h] = view
  const t = clock * 0.0007
  ctx.lineCap = 'round'
  ctx.lineWidth = 1
  for (let i = 0; i < w; i += 14) {
    ctx.fillStyle = 'rgba(167,185,240,.15)'
    ctx.fillRect(i, h / 2, 1.3, 1.3)
  }
  for (const side of [0, 1]) {
    ctx.save()
    if (side) {
      ctx.translate(w, 0)
      ctx.scale(-1, 1)
    }
    const max = w / 2 - Math.min(45, w * 0.102)
    const glint = side ? '182,147,255' : '79,246,220'
    const shade = side ? '111,80,224' : '26,169,186'
    const grad = ctx.createLinearGradient(0, 0, max, 0)
    grad.addColorStop(0, 'rgba(' + shade + ',0.18)')
    grad.addColorStop(0.24, 'rgba(' + glint + ',.65)')
    grad.addColorStop(0.64, 'rgba(' + glint + ',.95)')
    grad.addColorStop(1, 'rgba(' + glint + ',0.05)')
    ctx.strokeStyle = grad
    for (let i = 0; i < 39; i++) {
      const layer = i / 38,
        z = layer - 0.5
      ctx.globalAlpha = 0.2 + 0.58 * (1 - layer) ** 2
      ctx.lineWidth = i === 0 ? 1.7 : 0.9
      ctx.beginPath()
      for (let x = 0; x <= max; x += 1.35) {
        const u = x / max
        const locus = u + 0.038 * Math.sin(t + side + u * 5)
        const envelope = (0.28 + 0.72 * Math.sin(Math.PI * locus) ** 2) * Math.min(1, 3 * (1 - u))
        const amp = h * (0.26 + energy * 0.14) * envelope
        const phase =
          2 * Math.PI * (1.55 * u + 0.21 * u * u) +
          side * 0.84 +
          0.27 * Math.sin(t + side) +
          z * 1.6
        const y =
          amp *
          (Math.sin(phase) * (0.74 + z * 0.86) +
            0.36 * Math.sin(phase * 1.74 + 1.35 + z * 2 + side) +
            z * 0.74 * Math.cos(u * 11 + side))
        ctx.lineTo(x, h * 0.5 + y * (side ? -1 : 1))
      }
      ctx.stroke()
    }
    ctx.restore()
  }
}
function draw(time) {
  if (!live || document.hidden) return
  if (time - tick >= 42) {
    clock = time
    tick = time
    ribbons()
  }
  requestAnimationFrame(draw)
}
export function attach(canvas) {
  field = canvas
  new ResizeObserver(() => ribbons()).observe(canvas)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && live && !reduced.matches) requestAnimationFrame(draw)
  })
  ribbons()
}
export function listen(active) {
  live = active
  if (active && !reduced.matches) requestAnimationFrame(draw)
  else {
    energy = 0
    clock = 0
    ribbons()
  }
}
export function meter(v) {
  energy = v
}
// Do not rescan up to 15 seconds of PCM on every animation frame.
const levelsByTake = new WeakMap()
export function plot(canvas, x, fraction) {
  const view = fit(canvas)
  if (!view || !x) return
  const [c, w, h] = view,
    bars = Math.ceil(w / 5)
  let cached = levelsByTake.get(x)
  if (cached?.bars !== bars) {
    const heights = Array.from({ length: bars }, (_, i) => {
      const a = Math.floor((x.length * i) / bars)
      const b = Math.floor((x.length * (i + 1)) / bars)
      return Math.sqrt(x.subarray(a, b).reduce((s, v) => s + v * v, 0) / Math.max(1, b - a))
    })
    cached = { heights, bars, max: Math.max(0.001, ...heights) }
    levelsByTake.set(x, cached)
  }
  const { heights, max } = cached
  for (const [i, power] of heights.entries()) {
    const height = 3 + Math.pow(power / max, 0.68) * (h - 6)
    c.fillStyle = i / bars < fraction ? '#70edda' : '#aa98eb'
    c.beginPath()
    c.roundRect(i * 5, (h - height) / 2, 3.2, height, 2)
    c.fill()
  }
}
