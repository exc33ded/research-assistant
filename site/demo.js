/*
 * "Watch the demo" turns the page into the first scene of the film. A few letters of the page write
 * its first line, the paper becomes the empty paper in it, and the film goes on from there.
 */
const demo = document.querySelector('.demo')
const video = demo.querySelector('video')
const canvas = demo.querySelector('canvas')
const pen = canvas.getContext('2d')
const [scene, desk] = ['demo-start.webp', 'desk.webp'].map((src) => Object.assign(new Image(), { src }))

/** The first line, as it stands in the film: from where, how low, and in which letters. Places and sizes are parts of the film. */
const FIRST_LINE = [
  { text: 'Every paper', x: 0.0669, y: 0.4667, weight: 400, color: [255, 244, 241] },
  { text: 'starts ', x: 0.0663, y: 0.5822, weight: 400, color: [255, 244, 241] },
  { text: 'empty.', y: 0.5822, weight: 700, color: [240, 179, 174] }
]
const LETTER = 0.0619
const PAPER = { x: 0.503, y: 0.082, w: 0.4455, turn: 0.0205 }
/** In milliseconds. */
const TOTAL = 2900
/** The voice begins just after the first of these seconds of the film, and the knock of the falling paper is over. At the second one the film looks like the last picture here. */
const VOICE = 1.25
const SAME = 1.9
const CREAM = [255, 244, 241]
const INK = [27, 31, 29]
const WINE = [150, 38, 62]

const between = (t, from, to) => clamp((t - from) / (to - from))
let film, paper, chosen
let time = 0
/** 1 while it opens, -1.6 while it closes, and 0 when it rests. */
let way = 0
let before = 0

/** Where the paper of the page is now, also when it is turned or small. */
function readPaper() {
  const sheet = document.querySelector('.sheet')
  const box = sheet.getBoundingClientRect()
  const { a, b } = new DOMMatrix(getComputedStyle(sheet).transform)
  const [size, turn] = [Math.hypot(a, b), Math.atan2(b, a)]
  const [w, h] = [sheet.offsetWidth * size, sheet.offsetHeight * size]
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
  paper = { x: box.x + box.width / 2 - (w * cos - h * sin) / 2, y: box.y + box.height / 2 - (w * sin + h * cos) / 2, w, turn, size, box }
}

/** Every letter that can be seen on the page. */
function readLetters() {
  const found = []
  for (const root of document.querySelectorAll('.stage, footer')) {
    // The paper goes on under the edge of its stage.
    const { top, bottom } = root.getBoundingClientRect()
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node = walker.currentNode
      const parent = node.parentElement
      if (!node.data.trim() || parent.closest('.ghost') || !parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      const isOnPaper = Boolean(parent.closest('.sheet'))
      const { fontSize, fontWeight } = getComputedStyle(parent)
      for (let i = 0; i < node.length; i++) {
        if (!/[a-z.]/i.test(node.data[i])) continue
        const range = document.createRange()
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        const { x, y, width, height } = range.getBoundingClientRect()
        const at = { x: x + width / 2, y: y + height / 2 }
        if (!width || at.x < 0 || at.x > innerWidth || at.y < Math.max(0, top, isOnPaper ? paper.box.y : 0) || at.y > Math.min(innerHeight, bottom)) continue
        found.push({ ...at, was: node.data[i], size: parseFloat(fontSize) * (isOnPaper ? paper.size : 1), weight: fontWeight >= 600 ? 700 : 400, isOnPaper })
      }
    }
  }
  return found
}

/** Finds each letter of the first line on the page. One that is not there comes up from below. */
function chooseLetters() {
  const free = readLetters()
  const size = film.width * LETTER
  const space = -0.025 * size
  chosen = []
  let end = 0
  for (const { text, x, y, weight, color } of FIRST_LINE) {
    pen.font = `${weight} ${size}px Pagella`
    // The film places letters by their feet, and here they are drawn from their middle, so that they can turn.
    const [feet, middle] = ['alphabetic', 'middle'].map((line) => {
      pen.textBaseline = line
      return pen.measureText('H').actualBoundingBoxAscent
    })
    const start = x === undefined ? end : film.x + film.width * x
    ;[...text].forEach((letter, i) => {
      const left = start + pen.measureText(text.slice(0, i)).width + i * space
      const width = pen.measureText(letter).width
      end = left + width + space
      if (letter === ' ') return
      const same = free.filter(({ was }) => was.toLowerCase() === letter.toLowerCase())
      const source = same[Math.floor(Math.random() * same.length)] ?? { x: left, y: innerHeight + size, was: letter, size, weight }
      if (same.length) free.splice(free.indexOf(source), 1)
      chosen.push({
        ...source, letter, color, toX: left + width / 2, toY: film.y + film.height * y - (feet - middle), toSize: size, toWeight: weight,
        wait: 620 + chosen.length * 48, bow: 60 + Math.random() * 70, turn: (Math.random() - 0.5) * 0.9
      })
    })
  }
}

function measure() {
  const dots = Math.min(2, devicePixelRatio)
  canvas.width = innerWidth * dots
  canvas.height = innerHeight * dots
  pen.setTransform(dots, 0, 0, dots, 0, 0)
  film = video.getBoundingClientRect()
  readPaper()
  chooseLetters()
  pen.textAlign = 'center'
  pen.textBaseline = 'middle'
}

function drawOpening() {
  pen.clearRect(0, 0, innerWidth, innerHeight)
  demo.style.setProperty('--dark', between(time, 0, 600))
  // The whole page shrinks into the picture of the film.
  const go = soft(between(time, 650, 2000))
  const view = [mix(0, film.x, go), mix(0, film.y, go), mix(innerWidth, film.width, go), mix(innerHeight, film.height, go)]
  pen.save()
  pen.beginPath()
  pen.rect(...view)
  pen.clip()
  pen.globalAlpha = between(time, 0, 500)
  pen.drawImage(desk, ...view)
  pen.globalAlpha = between(time, 150, 600)
  const left = mix(paper.x, film.x + film.width * PAPER.x, go)
  pen.translate(left, mix(paper.y, film.y + film.height * PAPER.y, go))
  pen.rotate(mix(paper.turn, PAPER.turn, go))
  pen.shadowColor = '#0009'
  pen.shadowBlur = 40
  pen.shadowOffsetY = 18
  pen.fillStyle = '#fff'
  pen.fillRect(0, 0, mix(paper.w, film.width * PAPER.w, go), innerHeight * 2)
  pen.restore()

  for (const each of chosen) {
    // It lights up where it is, flies in a bow, and comes down in its place.
    const t = between(time, each.wait, each.wait + 780)
    const s = soft(t)
    const size = mix(each.size, each.toSize, s)
    const x = mix(each.x, each.toX, s)
    // Dark as long as it is over the white paper.
    const pale = each.isOnPaper ? between(left - x, -size * 0.3, size * 0.5) : soft(between(t, 0, 0.5))
    const lit = soft(between(time, 100, 450))
    const from = each.isOnPaper ? INK.map((value, i) => mix(value, WINE[i], lit)) : CREAM
    const isNew = t > 0.3
    pen.save()
    pen.globalAlpha = between(time, 0, 100)
    pen.translate(x, mix(each.y, each.toY, s) - Math.sin(Math.PI * t) * each.bow)
    pen.rotate(Math.sin(Math.PI * t) * each.turn)
    pen.fillStyle = `rgb(${from.map((value, i) => Math.round(mix(value, each.color[i], pale)))})`
    pen.font = `${isNew ? each.toWeight : each.weight} ${size * (1 + 0.4 * Math.sin(Math.PI * between(time, 100, 600)))}px Pagella`
    pen.fillText(isNew ? each.letter : each.was, 0, 0)
    pen.restore()
  }
  pen.globalAlpha = soft(between(time, 2450, 2800))
  pen.drawImage(scene, film.x, film.y, film.width, film.height)
  pen.globalAlpha = 1
}

function step(now) {
  if (!demo.open || !way) return
  time = clamp(time + (now - before) * way, 0, TOTAL)
  before = now
  drawOpening()
  if (way < 0 && !time) demo.close()
  else if (way > 0 && time === TOTAL) play()
  else requestAnimationFrame(step)
}

/** The voice begins under the last picture. The film takes over when it looks the same. */
async function play() {
  way = 0
  video.currentTime = VOICE
  const latest = performance.now() + 3000
  // Some browsers do not allow it. Then the visitor presses play.
  const isAllowed = await video.play().then(() => true, () => false)
  while (isAllowed && !way && demo.open && video.currentTime < SAME && performance.now() < latest) await new Promise(requestAnimationFrame)
  if (!way) demo.classList.add('is-playing')
}

async function open() {
  // From here on, the page stands still: see `follow` in scroll.js.
  demo.showModal()
  if (isStill.matches) {
    demo.style.setProperty('--dark', 1)
    demo.classList.add('is-playing')
    video.play().catch(() => {})
    return
  }
  video.preload = 'auto'
  await Promise.allSettled([scene.decode(), desk.decode()])
  if (!demo.open) return
  measure()
  start(1)
}

function start(direction) {
  const isRunning = way !== 0
  way = direction
  before = performance.now()
  if (!isRunning) requestAnimationFrame(step)
}

function close() {
  video.pause()
  if (isStill.matches || !chosen) return demo.close()
  if (way < 0) return
  // The window may have another size by now.
  if (!way) measure()
  demo.classList.remove('is-playing')
  start(-1.6)
}

document.querySelector('a[href="demo.html"]').addEventListener('click', (event) => {
  // A new tab was asked for.
  if (event.ctrlKey || event.metaKey || event.shiftKey) return
  event.preventDefault()
  void open()
})
demo.querySelector('.close').addEventListener('click', close)
demo.addEventListener('click', ({ target }) => target === demo && close())
demo.addEventListener('cancel', (event) => {
  event.preventDefault()
  close()
})
// The page behind does not scroll, also not with what is left of a swing of the wheel or a finger.
for (const name of ['wheel', 'touchmove']) demo.addEventListener(name, (event) => event.preventDefault(), { passive: false })
// Also when the browser closes it without asking.
demo.addEventListener('close', () => {
  video.pause()
  way = time = 0
  chosen = null
  demo.classList.remove('is-playing')
  dispatchEvent(new Event('scroll'))
})
