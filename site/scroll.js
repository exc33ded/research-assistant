/*
 * Everything on the stage follows from one number: how many screens have been scrolled.
 * So each moment looks the same whether it is reached from above or from below.
 * All times below are in screens. Only the knock when something hits the paper runs by the clock.
 */

/** What the headline says from which moment on. The words are deleted and typed, as by a writer. */
const LINES = [
  [0, 'You are the\nwriter.'],
  [0.5, 'You are the\nresearcher.'],
  [1, 'You are the\neditor.'],
  [1.5, 'You are the\nboss.'],
  [2.1, 'Every word\nis yours.'],
  [5.9, 'Your sources\nfall into place.'],
  [8.3, 'AI asks.\nYou decide.'],
  [10.6, 'Bring your\nown AI.']
]
const RETYPE = 0.35
/** When the text under the headline changes. */
const NOTES = [0, 2.1, 5.9, 8.3, 10.6]

/** From when to when each part of the paper falls or is typed. */
const PARTS = {
  title: [2.3, 3.1], author: [3.1, 3.25], intro: [3.25, 3.55], first: [3.55, 4.2], second: [4.2, 4.8],
  method: [4.8, 5.05], third: [5.05, 5.4], formula: [5.4, 5.65], last: [5.65, 5.85]
}
const SOURCES = { come: 6, go: 8.2, each: [6.5, 7.05, 7.6] }
const AI = [8.5, 8.95]
const REMARKS = [[9.1, 9.75], [9.9, 10.55]]
const PLUGS = { come: 10.8, go: 13, each: [11.25, 11.75, 12.25], names: ['Ollama', 'Your own plan', 'Your API key'] }
/** The line comes with the last piece of the app. */
const REVEAL = { words: 12.95, line: [14.55, 14.8], sheet: [13.1, 13.8] }
/** Cut out of one picture of the app: where, and when they fall. */
const PICTURE = [1360, 820]
/** The place of the paper in it. The paper itself stays, and the rest lands around it. */
const MIDDLE = [240, 127, 790, 693]
const PIECES = {
  side: { box: [0, 0, 240, 820], when: [13.7, 14.2], turn: -24 },
  bar: { box: [240, 0, 790, 127], when: [13.95, 14.45], turn: 9 },
  review: { box: [1030, 0, 330, 820], when: [14.2, 14.7], turn: 26 }
}
/** The real editor takes the place of the picture in the middle, below the first row of buttons. It is loaded a little before. */
const EDITOR = { load: 12, show: [14.75, 14.9], box: [240, 50, 790, 770] }
const EXPORT = { lower: [15.2, 15.8], files: 15.8 }
const END = 16.8
/** Where the pictures for people without movement are taken: the end of each scene. */
const STILLS = [0, 5.87, 8.18, 10.45, 12.85, 15.1, END]

const isTall = matchMedia('(max-width: 1024px) and (orientation: portrait)')

const clamp = (value, least = 0, most = 1) => Math.min(most, Math.max(least, value))
const part = (at, [from, to]) => clamp((at - from) / (to - from))
const soft = (t) => t * t * (3 - 2 * t)
const mix = (a, b, t) => a + (b - a) * t
/** Falls faster and faster, and then holds on to what it has hit. */
const hit = (t) => Math.min(1, (t / 0.75) ** 2)
const hitTime = ([from, to]) => mix(from, to, 0.75)
/** Knocked away and back again, less each time. `since` is in seconds. */
const spring = (since) => Math.exp(-since * 9) * Math.sin(since * 28)
/** How long a knock lasts, in seconds. */
const KNOCK = 0.7
/** Pale over the desk, ink on the paper. `above` is how many pixels something is above the paper. */
const colorAt = (above) => `color-mix(in oklab, var(--rose) ${clamp(above * 4 + 40, 0, 100)}%, var(--ink))`
/** The same for each letter every time, but without a pattern: from -1 to 1. */
const chance = (i) => (Math.sin(i * 127.1 + 3) * 43758.5453) % 1

function headline(at) {
  const now = LINES.findLastIndex(([from]) => at >= from)
  const [from, text] = LINES[now]
  const old = LINES[now - 1]?.[1] ?? text
  let same = 0
  while (same < text.length && text[same] === old[same]) same++
  const deleted = old.length - same
  const done = Math.round(part(at, [from, from + RETYPE]) * (deleted + text.length - same))
  return done <= deleted ? old.slice(0, old.length - done) : text.slice(0, same + done - deleted)
}

const make = (name, text = '') => Object.assign(document.createElement('span'), { className: name, textContent: text })

/** Only what is different, because each change makes the browser lay out the page again. */
function setText(element, text) {
  if (element.textContent !== text) element.textContent = text
}

/** Something that cannot be seen is also not in the way. */
function show(element, opacity) {
  element.style.opacity = opacity
  element.classList.toggle('is-off', opacity <= 0)
}

/** Gets a stage ready, and returns what draws it at a moment. That returns whether it has come to rest. `redraw` asks for that. The editor is loaded from the moment `editorFrom` on. */
function prepare(stage, redraw, editorFrom) {
  const find = (selector) => [...stage.querySelectorAll(selector)]
  const one = (selector) => stage.querySelector(selector)
  const [line, sheet, feed, hint, words, ai, app, files, title] =
    ['.headline', '.sheet', '.feed', '.hint', '.words', '.ai', '.app', '.files', '[data-fall]'].map(one)
  const notes = find('.notes p')
  const cites = find('.cite')
  const signs = find('.sign')
  const flying = find('.flying')
  const remarks = find('.remark')
  const finales = find('.finale')
  const plain = make('')
  const role = document.createElement('em')
  line.append(plain, role, make('caret'))

  // The title falls letter by letter.
  const titleWords = title.textContent.split(' ')
  title.textContent = ''
  const letters = titleWords.flatMap((text, i) => {
    const word = make('word')
    word.append(...[...text].map((letter) => make('letter', letter)))
    title.append(...(i ? [' ', word] : [word]))
    return [...word.children]
  })

  // Text that is not typed yet is there but cannot be seen, so that lines do not break anew at each letter.
  const typed = find('[data-type]').map((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, (node) =>
      node.parentElement.closest('.slot') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
    const nodes = []
    while (walker.nextNode()) nodes.push(walker.currentNode)
    const pieces = nodes.map((node) => {
      const piece = { text: node.data, shown: make(''), ghost: make('ghost') }
      node.replaceWith(piece.shown, piece.ghost)
      return piece
    })
    return { element, pieces, length: pieces.reduce((sum, { text }) => sum + text.length, 0), when: PARTS[element.dataset.type] }
  })
  const drops = find('[data-drop]').map((element, i) => ({ element, side: i % 2 ? 1 : -1, when: PARTS[element.dataset.drop] }))
  const caret = make('caret')
  title.before(caret)

  // The lines of the plugs pass behind the paper.
  const wires = [...SOURCES.each, ...PLUGS.each].map((_, i) => {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('pathLength', 1)
    one(i < 3 ? '.lines.over' : '.lines.under').append(path)
    return path
  })
  const pieces = Object.entries(PIECES).map(([name, { box: [x, y, w, h], ...rest }]) => {
    const element = make(`piece ${name}`)
    const [W, H] = PICTURE
    Object.assign(element.style, {
      left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%`, width: `${(w / W) * 100}%`, height: `${(h / H) * 100}%`,
      backgroundSize: `${(W / w) * 100}% ${(H / h) * 100}%`,
      backgroundPosition: `${W === w ? 0 : (x / (W - w)) * 100}% ${H === h ? 0 : (y / (H - h)) * 100}%`
    })
    app.append(element)
    return { element, ...rest }
  })

  // What lands gives the paper a small knock, once, on the way down. `push` is in pixels, to the right and down.
  // It also leaves two echoes in its own color: `around` it, or as a soft light `under` it or along an edge of the app.
  const hits = [
    // The last letter of the title lands at 3.
    ...[{ element: title, time: 3 }, ...drops.map(({ element, when }) => ({ element, time: hitTime(when) }))]
      .map(({ element, time }) => ({ time, push: [0, 5], under: element })),
    ...cites.map((cite, i) => ({ time: SOURCES.each[i] + 0.5, push: [0, 3], around: cite, grow: 7, color: '#b04a5a' })),
    ...signs.map((sign, i) => ({ time: REMARKS[i][0] + 0.15, push: [0, 3], around: sign, grow: 7, color: getComputedStyle(sign).backgroundColor })),
    ...[hitTime(AI), ...PLUGS.each.map((from) => from + 0.2)].map((time) => ({ time, around: ai, grow: 12 })),
    { time: hitTime(PIECES.side.when), push: [8, 0], from: [0, 0], to: [0, 1] },
    { time: hitTime(PIECES.bar.when), push: [0, 7], from: [0, 0], to: [1, 0] },
    { time: hitTime(PIECES.review.when), push: [-8, 0], from: [1, 0], to: [1, 1] }
  ].map((each) => ({
    ...each,
    since: KNOCK,
    echoes: [0, 1].map(() => {
      const echo = document.createElementNS('http://www.w3.org/2000/svg', each.around ? 'rect' : 'path')
      echo.setAttribute('class', 'echo')
      if (each.color) echo.style.stroke = each.color
      one('.waves').append(echo)
      return echo
    })
  }))
  // The visitor can point at a mark or a citation to open its card. The marks also open by themselves, once, while scrolling.
  const tips = [...signs, ...cites].map((anchor, i) => ({ anchor, card: remarks[i], when: REMARKS[i] }))
  let pointed = null
  let leaving = 0
  const point = (tip) => {
    clearTimeout(leaving)
    if (tip === pointed) return
    if (tip?.card.classList.contains('is-off')) tip.card.animate([{ opacity: 0 }, {}], 150)
    pointed = tip
    redraw()
  }
  for (const tip of tips) {
    for (const element of [tip.anchor, tip.card]) {
      element.addEventListener('pointerenter', () => point(tip))
      // Time to move from the mark to its card. A finger that is lifted has not left.
      element.addEventListener('pointerleave', ({ pointerType }) => {
        if (pointerType !== 'touch') leaving = setTimeout(point, 250, null)
      })
    }
  }
  let isTouch = false
  addEventListener('pointerdown', ({ target, pointerType }) => {
    isTouch = pointerType === 'touch'
    if (!tips.some(({ anchor, card }) => anchor.contains(target) || card.contains(target))) point(null)
  })
  // A finger cannot point first, so its tap only opens the card, which has the link too.
  for (const cite of cites) cite.addEventListener('click', (event) => isTouch && event.preventDefault())

  let editor = null
  let isEditorReady = false
  /** While somebody writes, the app moves up to the top of the screen, to give the paper more room. From 0 to 1. */
  let isWriting = false
  let raised = 0
  function setWriting(is) {
    if (is === isWriting) return
    isWriting = is
    redraw()
  }
  function loadEditor() {
    editor = Object.assign(document.createElement('iframe'), { className: 'editor is-off', src: 'editor.html', title: 'The editor of the app, to try out' })
    // Everything else here is told in the text for screen readers. The editor is not.
    for (const child of stage.children) child.setAttribute('aria-hidden', true)
    stage.removeAttribute('aria-hidden')
    app.after(editor)
    addEventListener('message', ({ source, data }) => {
      if (source !== editor.contentWindow) return
      if (data === 'ready') {
        isEditorReady = true
        redraw()
      } else if (data === 'used') setWriting(document.activeElement === editor)
      else if (data === 'done') editor.blur()
      else if (data.wheel) scrollBy(0, data.wheel)
    })
    // The page gets the focus back when the visitor clicks next to the editor.
    addEventListener('focus', () => setWriting(isWriting && document.activeElement === editor))
  }

  let before = Infinity
  let clock = 0

  /** How far the paper has been moved up, as in a typewriter, to keep what matters in view. */
  let lift = 0

  function drawWords(at) {
    const said = headline(at)
    const start = said.startsWith('You are the\n') ? 12 : said.length
    setText(plain, said.slice(0, start))
    setText(role, said.slice(start))
    notes.forEach((note, i) => {
      const come = i ? part(at, [NOTES[i] + 0.15, NOTES[i] + 0.35]) : 1
      const go = i + 1 < NOTES.length ? part(at, [NOTES[i + 1] - 0.05, NOTES[i + 1] + 0.15]) : 0
      show(note, come - go)
    })
    show(hint, 1 - part(at, [0.05, 0.3]))
    show(words, 1 - part(at, [REVEAL.words, REVEAL.words + 0.2]))
  }

  function drawPaper(at, high) {
    /** From just above the screen, so that the whole fall can be seen. */
    const above = (top) => sheet.offsetTop + top - lift + 120
    const titleTop = title.offsetTop
    const tops = drops.map(({ element }) => element.offsetTop)
    const titleFall = above(titleTop)
    letters.forEach((letter, i) => {
      const begin = PARTS.title[0] + 0.4 * Math.abs(chance(i))
      const t = part(at, [begin, begin + 0.4])
      const rest = 1 - hit(t)
      letter.style.opacity = t ? 1 : 0
      letter.style.transform = `translate(${chance(i + 50) * 14 * rest}vw, ${-titleFall * rest}px) rotate(${chance(i + 90) * 220 * rest}deg) scale(${1 + 2.2 * rest})`
      letter.style.color = colorAt(titleFall * rest - titleTop)
    })
    drops.forEach(({ element, side, when }, i) => {
      const t = part(at, when)
      const rest = 1 - hit(t)
      element.style.opacity = t ? 1 : 0
      element.style.transform = `translate(${side * 12 * rest}vw, ${-above(tops[i]) * rest}px) rotate(${side * 40 * rest}deg)`
      element.style.color = colorAt(above(tops[i]) * rest - tops[i])
    })

    let writing = null
    let place = null
    for (const { element, pieces, length, when } of typed) {
      let left = Math.round(part(at, when) * length)
      if (left) writing = element
      for (const { text, shown, ghost } of pieces) {
        const count = Math.min(left, text.length)
        left -= count
        setText(shown, text.slice(0, count))
        setText(ghost, text.slice(count))
        if (count && writing === element) place = shown
      }
    }
    if (place && place.nextSibling !== caret) place.after(caret)
    if (!place && title.previousSibling !== caret) title.before(caret)
    caret.classList.toggle('is-first', !writing)
    caret.classList.toggle('is-off', (!writing && at >= PARTS.title[0]) || at > SOURCES.come)

    const open = (slot, t) => {
      slot.style.display = t === 0 ? 'none' : t === 1 ? 'inline' : 'inline-block'
      slot.style.maxWidth = t < 1 ? `${t * 8}em` : ''
    }
    cites.forEach((cite, i) => open(cite, part(at, [SOURCES.each[i] + 0.4, SOURCES.each[i] + 0.55])))
    signs.forEach((sign, i) => {
      const t = part(at, [REMARKS[i][0], REMARKS[i][0] + 0.2])
      sign.style.display = t ? 'inline-block' : 'none'
      // They light up when the last plug is in.
      const pulse = Math.sin(part(at, [PLUGS.each[2] + 0.25, PLUGS.each[2] + 0.5]) * Math.PI)
      sign.style.transform = `translateY(${-above(sign.offsetTop) * (1 - hit(t))}px) scale(${1 + pulse * 0.7})`
    })

    // What is being written or added has to be in view.
    const focus = at < SOURCES.come ? writing && caret
      : at < SOURCES.go ? cites[clamp(SOURCES.each.findLastIndex((from) => at >= from - 0.1), 0, 2)]
      : at < PLUGS.come ? signs[at < REMARKS[1][0] - 0.1 ? 0 : 1] : null
    const shownAt = focus && (focus.offsetParent ? focus : focus.parentElement).offsetTop
    // Under it there is room for a card.
    const room = !isTall.matches ? high - sheet.offsetTop - 190 : high * (focus === caret ? 0.36 : 0.2)
    return Math.max(0, (shownAt ?? 0) - room)
  }

  /**
   * Where the app is: the whole of it under one line of text, then larger and lower, with room for the end.
   * On a tall screen it is first too wide to see at once, so the view goes along it, from the side bar to the Review panel.
   */
  function appBox(at, wide, high) {
    const room = finales[1].offsetHeight
    const top = high > 500 ? 84 : 60
    const whole = Math.min(wide * (isTall.matches ? 2.2 : 0.9), ((high - top - 24 - finales[0].offsetHeight - 24) * PICTURE[0]) / PICTURE[1])
    const wholeHigh = (whole * PICTURE[1]) / PICTURE[0]
    const first = Math.min(high - wholeHigh - 24, top + finales[0].offsetHeight + (high - top - wholeHigh) * 0.3)
    const lastHigh = (wide * 0.9 * PICTURE[1]) / PICTURE[0]
    const last = top + room + (isTall.matches ? Math.max(130, (high - top - room - lastHigh) / 2) : 28)
    const t = soft(part(at, EXPORT.lower))
    const w = mix(whole, wide * 0.9, t)
    const over = Math.max(0, w - wide * 0.9)
    const x = over ? wide * 0.05 - over * soft(part(at, PIECES.review.when)) : (wide - w) / 2
    return { x, y: mix(first, last, t), w, h: (w * PICTURE[1]) / PICTURE[0], top }
  }

  return (at, isStill = false) => {
    const wide = stage.clientWidth
    const high = stage.clientHeight
    const now = performance.now()
    for (const each of hits) {
      // Not after a jump to somewhere far below it.
      const isHit = !isStill && before < each.time && at >= each.time && at - each.time < 0.4
      each.since = isStill ? KNOCK : isHit ? 0 : Math.min(KNOCK, each.since + (now - clock) / 1000)
    }
    before = at
    clock = now
    drawWords(at)
    const goal = drawPaper(at, high)
    lift = isStill || Math.abs(goal - lift) < 0.5 ? goal : lift + (goal - lift) * 0.14
    feed.style.translate = `0 ${-lift}px`
    // What has moved over the edge of the paper is gone. Before that, things may still fall in from above.
    feed.style.clipPath = `inset(${lift ? `${lift}px` : '-200vh'} -100vw -100vh)`

    // ---- The paper becomes the middle of the app ----
    const box = appBox(at, wide, high)
    if (isWriting && at < EDITOR.show[1]) {
      isWriting = false
      editor.blur()
    }
    const wanted = Number(isWriting)
    raised = isStill || Math.abs(wanted - raised) < 0.004 ? wanted : raised + (wanted - raised) * 0.16
    // Not higher than it has to be to be seen whole.
    box.y = mix(box.y, Math.min(box.y, Math.max(box.top - 12, high - 24 - box.h)), raised)
    const [mx, my, mw, mh] = MIDDLE.map((value) => (value / PICTURE[0]) * box.w)
    const go = soft(part(at, REVEAL.sheet))
    const size = mix(1, mw / sheet.offsetWidth, go)
    const centered = (length) => (length - length * size) / 2
    const x = go * (box.x + mx - sheet.offsetLeft - centered(sheet.offsetWidth))
    const y = go * (box.y + my - sheet.offsetTop - centered(sheet.offsetHeight))
    const lie = 1 - part(at, [1.5, 2.3])
    for (const each of hits) {
      if (each.around === ai) each.push = isTall.matches ? [0, 9] : [9, 0]
    }
    const knock = [0, 1].map((side) => hits.reduce((sum, { since, push }) => sum + (since < KNOCK ? push[side] * spring(since) : 0), 0))
    sheet.style.transform = `translate(${x + knock[0]}px, ${y + knock[1]}px) rotate(${-2.2 * lie}deg) scale(${size})`
    sheet.style.clipPath = go ? `inset(0 -100vw ${go * Math.max(0, sheet.offsetHeight - mh / size)}px)` : ''

    app.style.cssText = `width:${box.w}px;height:${box.h}px;transform:translate(${box.x + knock[0]}px,${box.y + knock[1]}px)`
    app.classList.toggle('is-whole', at >= PIECES.review.when[1])
    for (const { element, when, turn } of pieces) {
      const t = part(at, when)
      show(element, t ? 1 : 0)
      element.style.boxShadow = t === 1 ? 'none' : ''
      const from = box.y + element.offsetTop + element.offsetHeight + 80
      element.style.transform = `translateY(${-from * (1 - hit(t))}px) rotate(${turn * (1 - hit(t))}deg)`
    }

    // On a phone it would be too small to write in.
    const canWrite = !isTall.matches && wide >= 900
    if (canWrite && !editor && at >= editorFrom) loadEditor()
    if (editor) {
      const scale = box.w / PICTURE[0]
      const [left, top, w, h] = EDITOR.box
      const y = box.y + top * scale
      // Only as high as what can be seen, so that the cursor is never below the screen.
      editor.style.width = `${w}px`
      editor.style.height = `${Math.min(h, Math.max(0, high - y) / scale)}px`
      editor.style.transform = `translate(${box.x + left * scale + knock[0]}px, ${y + knock[1]}px) scale(${scale})`
      show(editor, canWrite && isEditorReady ? part(at, EDITOR.show) : 0)
    }

    // ---- Everything below is placed on the stage by where the paper is now ----
    const base = stage.getBoundingClientRect()
    const rect = (element) => {
      const { left, top, width, height } = element.getBoundingClientRect()
      return { x: left - base.left, y: top - base.top, w: width, h: height }
    }
    const paper = rect(sheet)

    const dropNodes = (name, come, go) => {
      const list = one(name)
      const there = part(at, [come - 0.15, come])
      list.style.transform = `translateY(${100 * (1 - there)}%)`
      show(list, there - part(at, [go, go + 0.2]))
      return [...list.children].map((node, i) => {
        const t = part(at, [come + i * 0.08, come + i * 0.08 + 0.35])
        // From the side, along their own row, so that they do not cover the words.
        node.style.transform = `translateX(${-100 * (1 - t) ** 3}vw)`
        node.style.opacity = t ? 1 : 0
        return node
      })
    }
    /** A line that is drawn from one point to another, and its points on the way. */
    const wire = (path, from, to, t, opacity, along = 0.8) => {
      // Along the bottom first, so that nothing passes over the headline.
      const bend = { x: mix(from.x, to.x, along), y: mix(from.y, to.y, 0.05) }
      path.setAttribute('d', `M${from.x} ${from.y}Q${bend.x} ${bend.y} ${to.x} ${to.y}`)
      path.style.strokeDashoffset = 1 - t
      path.style.opacity = t ? opacity : 0
      return (t) => ({ x: mix(mix(from.x, bend.x, t), mix(bend.x, to.x, t), t), y: mix(mix(from.y, bend.y, t), mix(bend.y, to.y, t), t) })
    }
    const dotOf = (node) => {
      const { x, y } = rect(node)
      return { x: x + 17, y }
    }

    dropNodes('.sources', SOURCES.come, SOURCES.go).forEach((node, i) => {
      const from = SOURCES.each[i]
      const slot = cites[i]
      const place = rect(slot.offsetParent ? slot : slot.previousElementSibling)
      const to = { x: place.x + (slot.offsetParent ? place.w / 2 : 0), y: place.y + (slot.offsetParent ? place.h / 2 : place.h - 10) }
      const along = wire(wires[i], dotOf(node), to, part(at, [from, from + 0.2]), 1 - part(at, [from + 0.5, from + 0.7]))
      const t = part(at, [from + 0.08, from + 0.48])
      const { x, y } = along(soft(t))
      const { offsetWidth: w, offsetHeight: h } = flying[i]
      const size = Math.min(1, t * 6) * mix(1, 0.12, soft(clamp((t - 0.45) / 0.55)))
      flying[i].style.transform = `translate(${x - w / 2}px, ${y - h / 2}px) rotate(${mix(-16, 6, t)}deg) scale(${size})`
      show(flying[i], t === 0 || t === 1 ? 0 : 1 - clamp((t - 0.9) / 0.1))
    })

    // From the side, against the edge of the paper.
    const away = 1 - hit(part(at, AI))
    ai.style.transform = `translate(${-26 * away}vw, ${-(sheet.offsetTop + 120) * away}px) rotate(${-50 * away}deg)`
    show(ai, (at > AI[0] ? 1 : 0) - part(at, [REVEAL.words, REVEAL.words + 0.2]))
    const plugged = PLUGS.each.findLastIndex((from) => at >= from + 0.2)
    setText(one('.ai-name'), plugged < 0 ? 'AI reviewer' : PLUGS.names[plugged])
    const socket = rect(ai)
    dropNodes('.plugs', PLUGS.come, PLUGS.go).forEach((node, i) => {
      const from = PLUGS.each[i]
      const isLast = i === PLUGS.each.length - 1
      const t = part(at, [from, from + 0.2]) - (isLast ? 0 : part(at, [from + 0.4, from + 0.5]))
      wire(wires[i + 3], dotOf(node), { x: socket.x + (isTall.matches ? 4 : 14), y: socket.y + socket.h / 2 }, t, 1 - part(at, [PLUGS.go, PLUGS.go + 0.2]), isTall.matches ? 1 : 0.8)
      node.classList.toggle('is-in', i === plugged)
    })

    for (const { since, echoes, push, around, grow, under, from, to } of hits) {
      if (since === KNOCK) {
        for (const echo of echoes) echo.style.opacity = 0
        continue
      }
      echoes.forEach((echo, n) => {
        const t = clamp((since - n * 0.12) / 0.5)
        const far = 1 - (1 - t) ** 2
        echo.style.opacity = t && (1 - t) * (around ? 1 : under ? 0.45 : 0.6)
        if (around) {
          const { x, y, w, h } = rect(around)
          // It has been taken away again.
          if (!w) echo.style.opacity = 0
          const wider = 1 + grow * far
          const round = Math.min(h / 2, parseFloat(getComputedStyle(around).borderRadius) || 4)
          const outline = { x: x - wider, y: y - wider, width: w + 2 * wider, height: h + 2 * wider, rx: round + wider }
          for (const [name, value] of Object.entries(outline)) echo.setAttribute(name, value)
        } else if (under) {
          const range = document.createRange()
          range.selectNodeContents(under)
          const { x, y, w, h } = rect(range)
          echo.setAttribute('d', `M${x} ${y + h + 10 * far}h${w}`)
        } else {
          // Along the whole edge, and from there into the paper.
          const point = (corner) => [mx, my].map((start, side) =>
            [box.x, box.y][side] + start + [mw, mh][side] * corner[side] + Math.sign(push[side]) * (4 + 34 * far)).join(' ')
          echo.setAttribute('d', `M${point(from)}L${point(to)}`)
        }
      })
    }

    // Scrolled back to before it was there.
    if (!pointed?.anchor.offsetWidth) pointed = null
    for (const tip of tips) {
      const { anchor, card, when } = tip
      const t = pointed ? Number(tip === pointed) : when ? soft(part(at, [when[0] + 0.2, when[0] + 0.32])) - part(at, [when[1], when[1] + 0.1]) : 0
      show(card, t)
      if (!t) continue
      const mark = rect(anchor)
      const { offsetWidth: w, offsetHeight: h } = card
      const left = Math.max(8, clamp(mark.x + mark.w / 2 - w / 2, paper.x + 12, paper.x + paper.w - w - 12))
      const under = mark.y + mark.h + 10
      card.style.transform = `translate(${left}px, ${under + h > high - 8 ? mark.y - h - 10 : under}px) scale(${mix(0.9, 1, t)})`
    }

    // ---- The end ----
    const lower = part(at, EXPORT.lower)
    finales.forEach((finale, i) => {
      const t = i ? part(at, [EXPORT.lower[0] + 0.35, EXPORT.lower[1]]) : part(at, REVEAL.line) - part(at, [EXPORT.lower[0], EXPORT.lower[0] + 0.15])
      finale.style.transform = `translate(${Math.max(box.x, wide * 0.05)}px, ${box.top + 14 * (1 - t)}px)`
      finale.style.maxWidth = `${Math.min(box.w, wide * 0.9)}px`
      show(finale, t * (1 - raised))
    })
    // They come up from behind the app.
    files.style.width = `${box.w - 24}px`
    files.style.transform = `translate(${box.x}px, ${box.y}px)`
    ;[...files.children].forEach((file, i) => {
      const t = part(at, [EXPORT.files + i * 0.12, EXPORT.files + i * 0.12 + 0.35])
      const out = 1 - (1 - t) ** 3
      file.style.transform = `translateY(${-out * file.offsetHeight * 0.8}px) rotate(${(i - 1) * 4 * out}deg)`
      show(file, lower === 1 && t ? 1 - raised : 0)
    })
    return lift === goal && raised === wanted && hits.every(({ since }) => since === KNOCK)
  }
}

const isStill = matchMedia('(prefers-reduced-motion: reduce)')
isStill.addEventListener('change', () => location.reload())
const track = document.querySelector('.track')
const stage = document.querySelector('.stage')

if (isStill.matches) {
  const stages = STILLS.map(() => stage.cloneNode(true))
  track.style.height = 'auto'
  track.replaceChildren(...stages)
  const draws = stages.map((stage) => prepare(stage, () => drawAll(), END))
  const drawAll = () => draws.forEach((draw, i) => draw(STILLS[i], true))
  drawAll()
  addEventListener('resize', drawAll)
  document.fonts.ready.then(drawAll)
} else {
  const draw = prepare(stage, () => wake(), EDITOR.load)
  track.style.setProperty('--screens', END + 1)
  let shown = -1
  let running = false
  const length = () => track.offsetHeight - stage.offsetHeight
  const wanted = () => clamp(scrollY / length()) * END
  /** A mouse wheel moves in jumps, so the picture follows a little later. */
  function follow() {
    // Under the demo the page stands still, so that its letters can fly from where they are. Closing it wakes this again.
    if (document.querySelector('dialog[open]')) {
      running = false
      return
    }
    const goal = wanted()
    const isFirst = shown < 0
    shown = isFirst || Math.abs(goal - shown) < 0.002 ? goal : shown + (goal - shown) * 0.16
    const isAtRest = draw(shown, isFirst)
    running = shown !== goal || !isAtRest
    stage.classList.toggle('is-moving', running)
    if (running) requestAnimationFrame(follow)
  }
  const wake = () => {
    if (!running) {
      running = true
      requestAnimationFrame(follow)
    }
  }
  const again = () => {
    shown = -1
    wake()
  }
  addEventListener('scroll', wake, { passive: true })
  // The length of the page depends on the window, so the same moment is somewhere else after a phone is turned.
  const sizeOf = () => `${stage.clientWidth} ${stage.clientHeight}`
  let size = sizeOf()
  addEventListener('resize', () => {
    // Phones also report this when the address bar goes away, which changes nothing here.
    if (sizeOf() === size) return
    size = sizeOf()
    if (shown >= 0) scrollTo(0, (shown / END) * length())
    again()
  })
  follow()
  document.fonts.ready.then(again)
}
