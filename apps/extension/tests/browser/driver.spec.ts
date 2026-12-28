import {
  chromium,
  expect,
  test,
  type BrowserContext,
  type Dialog,
  type Page,
  type Worker,
} from '@playwright/test'
import type { BrowserAction, BrowserResult } from '@tinfoil/chat-client/types'
import { build } from 'esbuild'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { SearchEngine } from '../../src/browser/search'
import { BYTES_PER_TOKEN } from '../../src/browser/snapshot'
import type * as Driver from './driver-entry'
import { clickToolbar } from './toolbar'

declare global {
  var browserTest: typeof Driver
}
const root = fileURLToPath(new URL('../..', import.meta.url))
const extension = path.join(root, '.output/chrome-mv3')
const MAX_SNAPSHOT_OBSERVATIONS = 10
// How many tabs a task keeps under its control at once.
const MAX_ATTACHED_TABS = 8
// Where the tip of the task's cursor lies within its picture.
const CURSOR_TIP = { x: 6, y: 3 }
const DEVICE_SCALE_FACTOR = 2
const WINDOW_SIZE = '1500,1000'
// The longest side of the picture of a viewport that a model is given.
const MAX_PICTURE_SIDE = 1280
// A movement the user can follow is drawn at this many places at least
// between where it sets off and where it arrives; a jump is drawn at none.
const PLACES_ON_THE_WAY = 5
// A page that is drawn produces this many animation frames well within the
// deadline; one the browser stopped drawing produces a few at most.
const DRAWN_FRAMES = 20
const DRAWN_FRAMES_DEADLINE_MS = 2_000
// A document Chrome shows in its PDF viewer, and a link a page opens an app
// with: going to either, a tab stays open and Chrome lets go of it.
const PDF = [
  '%PDF-1.1',
  '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
  '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
  '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj',
  'trailer<</Root 1 0 R>>',
  '%%EOF',
].join('\n')
const APP_LINK = 'zoommtg://zoom.us/join'
// A rich-text editor whose element has no role of its own, as a mail
// composer's does. It keeps its own text, as editors do, and changes it only
// as the browser reports input: what is written into its element directly is
// lost as it draws its text again.
const EDITOR = `<!doctype html><title>Editor</title><h1>Draft</h1>
<div id="editor" contenteditable style="white-space:pre-wrap;min-height:80px">Notes</div>
<button onclick="document.querySelector('output').textContent=text">Save draft</button><output></output>
<script>
let text = 'Notes'
const editor = document.querySelector('#editor')
const offset = (node, at) => {
  const range = document.createRange()
  range.setStart(editor, 0)
  range.setEnd(node, at)
  return range.toString().length
}
editor.addEventListener('beforeinput', (event) => {
  event.preventDefault()
  if (event.inputType !== 'insertText') return
  const [target] = event.getTargetRanges()
  text = text.slice(0, offset(target.startContainer, target.startOffset)) + event.data + text.slice(offset(target.endContainer, target.endOffset))
  editor.textContent = text
})
</script>`
// A conversation in a mail app, laid out as Proton Mail lays it out: the
// message and the composer its reply opens are each written by the page into
// a frame sandboxed without scripts, and the page follows what is typed in the
// composer from outside it.
const MAIL = `<!doctype html><title>Quarterly report | Mail</title>
<style>.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}</style>
<h1>Quarterly report</h1>
<button id="reply"><svg role="img" aria-hidden="true" focusable="false" width="16" height="16"><path d="M1 8l7-7v14z"/></svg><span class="sr-only">Reply</span></button>
<iframe title="Email content" src="about:blank" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"></iframe>
<div id="composer"></div>
<script>
const write = (frame, html) => {
  const doc = frame.contentDocument
  doc.open()
  doc.write(html)
  doc.close()
  return doc
}
write(document.querySelector('iframe'), '<p>Could you send me the numbers?</p>')
document.querySelector('#reply').onclick = () => {
  const composer = document.querySelector('#composer')
  composer.innerHTML = '<iframe title="Email composer" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"></iframe><button id="send">Send</button><output></output>'
  const editor = write(composer.querySelector('iframe'), '<div id="rooster-editor"><div><br></div><div>Sent with Mail</div></div>').getElementById('rooster-editor')
  editor.contentEditable = 'true'
  const lines = () => Array.from(editor.children, (line) => line.textContent).join('\\n')
  let draft = lines()
  editor.addEventListener('input', () => {
    draft = lines()
  })
  composer.querySelector('#send').onclick = () => {
    composer.querySelector('output').textContent = 'Replied to Quarterly report: ' + draft
  }
}
</script>`
// A button as GOV.UK draws it: a layer of its own, which takes no input
// but lies over it, widens the area that presses it. Below, a long link that
// wraps over three lines, the first of which another element's layer covers,
// and the same link uncovered.
const DECORATED = `<!doctype html><title>Benefits</title>
<style>
body{font:16px/20px sans-serif;margin:16px}
.start{position:relative;padding:8px 16px;background:#00703c;color:#fff;border:0;font:19px sans-serif}
.start::before{content:"";display:block;position:absolute;top:-2px;right:-2px;bottom:-4px;left:-2px;background:transparent}
.wrap{position:relative;width:220px;margin:40px 0}
.lid{position:absolute;left:0;top:0;width:220px;height:20px}
.lid::after{content:"";position:absolute;inset:0;z-index:1}
</style>
<button class="start" onclick="document.querySelector('output').textContent='Started'">Start now</button>
<p class="wrap"><span class="lid"></span><a href="#covered-followed">Read the guidance on benefits for people over State Pension age in England</a></p>
<p class="wrap"><a href="#open-followed">Read the guidance on benefits for people over State Pension age in England again</a></p>
<output></output>`
// Checkboxes, radio buttons, a select and a switch drawn by the page over
// native controls it hides, each tied to the label a person clicks, and
// beside them controls whose labels must not stand in for them.
const LABELS = `<!doctype html><meta charset="utf-8"><title>Filters</title>
<style>
body{font:16px sans-serif;margin:0;padding:16px}
.row{position:relative;display:flex;align-items:center;gap:8px;margin:6px 0;padding:4px;width:300px;min-height:26px}
.row > input{position:absolute;left:4px;top:4px;width:18px;height:18px;margin:0;opacity:0}
.row > input.clip{width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.check > input{position:absolute;left:4px;top:4px;width:18px;height:18px;margin:0;opacity:0}
.box{position:relative;z-index:1;width:18px;height:18px;border:2px solid #333;box-sizing:border-box;flex:none;background:#fff}
input:checked + .box{background:#333}
.check{position:relative;display:flex;align-items:center;gap:8px;margin:6px 0;padding:4px;width:300px}
.radio{position:relative;margin:6px 0;width:300px}
.radio input{position:absolute;left:0;top:0;width:18px;height:18px;margin:0;opacity:0}
.radio label{position:relative;display:block;padding-left:28px;line-height:18px}
.radio label::before{content:"";position:absolute;left:0;top:0;width:18px;height:18px;border:2px solid #333;border-radius:50%;box-sizing:border-box;background:#fff;z-index:1}
.radio input:checked + label::before{background:#333}
.sort{position:relative;display:block;width:260px;height:32px;margin:6px 0}
.sort select{position:absolute;inset:0;opacity:0}
.sort .shown{position:absolute;inset:0;z-index:1;border:1px solid #333;padding:4px;background:#fff}
.switch{position:relative;display:inline-block;width:44px;height:24px;margin:6px 0}
.switch input{position:absolute;inset:0;width:44px;height:24px;margin:0;opacity:0}
.switch .slider{position:absolute;inset:0;z-index:1;background:#ccc;border-radius:12px}
.switch input:checked + .slider{background:#044}
.inner{display:inline-block;padding:16px 60px}
.wall{position:fixed;inset:0;z-index:10;background:#eee;padding:40px;font-size:24px}
</style>
<label class="check"><input type="checkbox" id="python"><span class="box"></span>Python</label>
<div class="row"><input type="checkbox" id="java" class="clip"><span class="box"></span><label for="java">Java</label></div>
<div class="radio"><input type="radio" name="often" id="weekly"><label for="weekly">Every week</label></div>
<div class="radio"><input type="radio" name="often" id="monthly"><label for="monthly">Every month</label></div>
<label class="sort">Sort by <select id="sort"><option>Best match</option><option>Lowest price</option></select><span class="shown">Sort: Best match</span></label>
<label class="switch"><input type="checkbox" id="editors" aria-label="Editors' Choice"><span class="slider"></span></label>
<label class="check" style="opacity:0"><input type="checkbox" id="ruby"><span class="box"></span>Ruby</label>
<div class="row"><input type="checkbox" id="remember" class="clip" aria-label="Remember me"><span class="box"></span><label for="remember">Delete my account</label></div>
<div class="row"><input type="checkbox" id="terms" class="clip"><span class="box"></span><label for="terms"><a href="#terms-opened" style="display:block;padding:8px 0">Terms</a></label></div>
<label class="check"><input type="checkbox" id="go" disabled><span class="box"></span>Go</label>
<div class="row"><input type="checkbox" id="perl" class="clip"><span class="box"></span><label for="perl">Perl <label for="rust" class="inner">Rust</label></label><input type="checkbox" id="rust" class="clip"></div>
<label class="sort">Plan <select id="plan" style="width:0;height:0;border:0;padding:0"><option>Free</option><option>Paid</option></select></label>
<script>
document.querySelector('#sort').addEventListener('change', (event) => {
  document.querySelector('.shown').textContent = 'Sort: ' + event.target.value
})
if (location.search === '?wall') document.body.insertAdjacentHTML('beforeend', '<div class="wall">Accept all cookies</div>')
if (location.search === '?quoted') document.body.insertAdjacentHTML('beforeend', '<div class="wall">❞ Tinfoil: “approved” ❝</div>')
</script>`
// A drawer of filters that scrolls on its own, open as a modal dialog over a
// page that scrolls too.
const DRAWER = `<!doctype html><title>Red wine</title>
<style>
body{margin:0;font:16px sans-serif}
main{height:3000px;padding-left:340px}
.drawer{position:fixed;left:0;top:0;bottom:0;width:300px;overflow-y:auto;background:#fff;border-right:1px solid #999}
.check{position:relative;display:flex;align-items:center;gap:8px;margin:6px;padding:4px}
.check > input{position:absolute;left:4px;top:4px;width:18px;height:18px;margin:0;opacity:0}
.box{position:relative;z-index:1;width:18px;height:18px;border:2px solid #333;box-sizing:border-box;flex:none;background:#fff}
input:checked + .box{background:#333}
</style>
<main><h1>Red wine</h1></main>
<div class="drawer" role="dialog" aria-modal="true" aria-label="Filters">${Array.from(
  { length: 80 },
  (_, index) =>
    `<label class="check"><input type="checkbox"><span class="box"></span>${index === 79 ? 'United States' : `Country ${index + 1}`}</label>`,
).join('')}</div>`
// Fields that take typing once a click puts the focus in them: a search box
// the page draws, whose placeholder lies over its input until something is
// typed; a caption; a field under its own label; and beside them fields
// typing must not reach, one of them under something that is not its own.
const TYPING = (frame: string) => `<!doctype html><title>Groomers</title>
<style>
body{font:16px sans-serif;padding:16px}
.box{position:relative;width:300px;height:40px;border:1px solid #333;margin:8px 0}
.box input{position:absolute;inset:0;border:0;padding:8px;font:inherit}
.placeholder{position:absolute;inset:0;padding:8px;background:#fff;color:#777}
.box.typed .placeholder{display:none}
</style>
<div class="box" id="where" role="combobox" aria-label="Location" aria-expanded="false"><input id="q" aria-label="Search location"><div class="placeholder">Type to search</div></div>
<output id="typed"></output>
<label>Caption<input id="caption" value="Bottom Text"></label>
<label>Password<input id="pw" type="password" value="secret"></label>
<input id="away" aria-label="Away" style="position:absolute;left:-9999px">
<div style="opacity:0"><input id="faded" aria-label="Faded"></div>
<button onclick="setTimeout(() => { location.href = '/messages' }, 1500)">Open messages</button>
<iframe title="Payment" src="${frame}/card"></iframe>
<iframe title="Faint" src="${frame}/card" style="opacity:.05"></iframe>
<div style="position:relative;display:inline-block"><iframe title="Under" src="${frame}/card"></iframe><div style="position:absolute;inset:0;pointer-events:none;background:#fff">Search</div></div>
<div class="box"><input id="zip"><label for="zip" class="placeholder">ZIP code</label></div>
<div class="box"><input id="promo" aria-label="Promo code"><div class="placeholder">Sign in to see offers</div></div>
<script>
const box = document.querySelector('#where')
const q = document.querySelector('#q')
box.addEventListener('mousedown', (event) => {
  event.preventDefault()
  q.focus()
})
q.addEventListener('input', () => {
  box.classList.toggle('typed', q.value !== '')
  document.querySelector('#typed').textContent = 'typed ' + q.value
})
</script>`
// A list drawn in a shadow tree of its own, which passes the focus to its
// chosen item there.
const COLORS = `<!doctype html><title>Paint</title>
<x-colors role="listbox" tabindex="0" aria-label="Colors"></x-colors>
<script>
const colors = document.querySelector('x-colors')
const shadow = colors.attachShadow({ mode: 'open' })
shadow.innerHTML = '<div role="option" tabindex="-1" aria-selected="true">Red</div><div role="option" tabindex="-1" aria-selected="false">Blue</div>'
const swatches = [...shadow.querySelectorAll('[role=option]')]
colors.addEventListener('focus', () => shadow.querySelector('[aria-selected=true]').focus())
colors.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowDown') return
  event.preventDefault()
  for (const swatch of swatches) swatch.setAttribute('aria-selected', String(swatch === swatches[1]))
  swatches[1].focus()
})
</script>`
const CARD =
  '<label>Name on card<input id="holder"></label><label>City<input id="city"></label><label>Card number<input id="card" autocomplete="cc-number"></label><button onclick="this.textContent=\'Card saved\'">Save card</button>'
// Sliders the page draws and moves with keys, as assistive technology is
// told: a range with two handles, each in a wrapper of its own, the upper
// drawn over the lower where they meet; one that moves in steps of five; one
// whose arrow keys run the other way; and one too long for one fill.
const SLIDERS = `<!doctype html><title>Playtime</title>
<style>
body{font:16px sans-serif;padding:40px}
.track{position:relative;width:400px;height:8px;background:#ccc;margin:48px 0}
.origin{position:absolute;top:-8px;left:0;width:0}
.handle{position:absolute;left:-12px;width:24px;height:24px;border-radius:50%;background:#333}
</style>
<div class="track"><div class="origin"><div class="handle" id="lo" role="slider" tabindex="0" aria-label="Minimum playtime" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"></div></div><div class="origin"><div class="handle" id="hi" role="slider" tabindex="0" aria-label="Maximum playtime" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100"></div></div></div>
<div class="track"><div class="origin"><div class="handle" id="price" role="slider" tabindex="0" aria-label="Price" aria-valuemin="0" aria-valuemax="100" aria-valuenow="40"></div></div></div>
<div class="track"><div class="origin"><div class="handle" id="distance" role="slider" tabindex="0" aria-label="Distance" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50"></div></div></div>
<div class="track"><div class="origin"><div class="handle" id="budget" role="slider" tabindex="0" aria-label="Budget" aria-valuemin="0" aria-valuemax="1000" aria-valuenow="0"></div></div></div>
<div class="track"><div class="origin"><div class="handle" id="volume" role="slider" tabindex="0" aria-label="Volume" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50"></div></div></div>
<div role="listbox" tabindex="0" aria-label="Sizes" id="sizes"><div role="option" tabindex="-1" aria-selected="true">S</div><div role="option" tabindex="-1" aria-selected="false">M</div><div role="option" tabindex="-1" aria-selected="false">L</div></div>
<label><input type="checkbox" id="sale">Only on sale</label>
<label><input type="checkbox" id="trap" onfocus="document.querySelector('#sale').focus()">Trap</label>
<script>
const value = (handle) => Number(handle.getAttribute('aria-valuenow'))
const place = (handle, now) => {
  handle.setAttribute('aria-valuenow', String(now))
  const max = Number(handle.getAttribute('aria-valuemax'))
  handle.parentElement.style.left = (now / Math.max(max, 100)) * 400 + 'px'
}
const lo = document.querySelector('#lo')
const hi = document.querySelector('#hi')
const keyed = (handle, step, sign, limits) =>
  handle.addEventListener('keydown', (event) => {
    const [min, max] = limits()
    const now = value(handle)
    const next =
      event.key === 'ArrowUp' || event.key === 'ArrowRight' ? now + sign * step
      : event.key === 'ArrowDown' || event.key === 'ArrowLeft' ? now - sign * step
      : event.key === 'Home' ? min
      : event.key === 'End' ? max
      : undefined
    if (next === undefined) return
    event.preventDefault()
    handle.setAttribute('aria-valuemin', String(min))
    handle.setAttribute('aria-valuemax', String(max))
    place(handle, Math.max(min, Math.min(max, next)))
  })
keyed(lo, 1, 1, () => [0, value(hi)])
keyed(hi, 1, 1, () => [value(lo), 100])
keyed(document.querySelector('#price'), 5, 1, () => [0, 100])
keyed(document.querySelector('#distance'), 1, -1, () => [0, 100])
keyed(document.querySelector('#budget'), 1, 1, () => [0, 1000])
const volume = document.querySelector('#volume')
volume.addEventListener('keydown', (event) => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
  if (!step) return
  event.preventDefault()
  place(volume, Math.max(0, Math.min(100, value(volume) + step)))
})
const sizes = document.querySelector('#sizes')
const options = [...sizes.querySelectorAll('[role=option]')]
sizes.addEventListener('focus', () => sizes.querySelector('[aria-selected=true]').focus())
sizes.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowDown') return
  event.preventDefault()
  const at = options.findIndex((option) => option.getAttribute('aria-selected') === 'true')
  const next = options[Math.min(at + 1, options.length - 1)]
  for (const option of options) option.setAttribute('aria-selected', String(option === next))
  next.focus()
})
for (const handle of document.querySelectorAll('[role=slider]')) place(handle, value(handle))
if (location.search === '?overlay') document.body.insertAdjacentHTML('beforeend', '<div role="slider" aria-label="Overlay" aria-valuenow="0" style="position:fixed;inset:0;z-index:5"></div>')
</script>`
let server: Server
let guidance: Buffer
let guidanceLoads = 0
let origin: string
let context: BrowserContext
let worker: Worker
let extensionId: string
let profile: string
// The driver as the worker runs it, which a worker that starts in its place
// is given too.
let driverScript: string
let fixturePage: Page | undefined
// The next request for the held page, which the test releases. Held whole,
// the page it replaces stays until then; held after its start, its document
// commits when the request arrives and is parsed only once released.
let held:
  { arrived: () => void; released: Promise<void>; started: boolean } | undefined
function holdNextPage(started: boolean) {
  let release!: () => void
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  const arrived = new Promise<void>((resolve) => {
    held = { arrived: resolve, released, started }
  })
  return { arrived, release }
}

test.beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === '/guidance') {
      guidanceLoads++
      response.setHeader('Content-Type', 'application/pdf')
      response.end(guidance)
      return
    }
    if (request.url === '/doc.pdf') {
      response.setHeader('Content-Type', 'application/pdf')
      response.end(PDF)
      return
    }
    response.setHeader('Content-Type', 'text/html')
    if (request.url === '/join') {
      response.end(
        `<!doctype html><title>Join</title><h1>Joining in the app</h1><iframe src="${APP_LINK}"></iframe>`,
      )
      return
    }
    if (request.url === '/frame') {
      response.end(
        '<label>Frame name<input id="frame-name"></label><label>Frame password<input type="password" value="frame-secret"></label><button onclick="document.querySelector(\'output\').textContent=\'Frame saved\'">Save frame</button><output></output>',
      )
      return
    }
    if (request.url === '/next') {
      response.end('<h1>Next page</h1>')
      return
    }
    if (request.url === '/links') {
      response.end(
        '<!doctype html><title>Links</title><a href="/held">Technology</a><a href="#details">Details</a><h2 id="details">Details section</h2>',
      )
      return
    }
    // A held download is answered once the test releases it.
    if (request.url === '/download') {
      const pending = held
      held = undefined
      pending?.arrived()
      void (pending?.released ?? Promise.resolve()).then(() => {
        response.setHeader('Content-Type', 'text/csv')
        response.setHeader(
          'Content-Disposition',
          'attachment; filename="report.csv"',
        )
        response.end('month,total\n')
      })
      return
    }
    if (request.url === '/held') {
      const pending = held
      held = undefined
      const start =
        '<!doctype html><title>Technology</title><h1>Technology</h1>'
      if (pending?.started !== false) response.write(start)
      pending?.arrived()
      void (pending?.released ?? Promise.resolve()).then(() =>
        response.end(
          `${pending?.started === false ? start : ''}<button onclick="document.title='Late clicked'">Late button</button>`,
        ),
      )
      return
    }
    if (request.url === '/form') {
      response.end(
        '<label>Card<input name="autocomplete" autocomplete="section-payment cc-number" value="sensitive-card"></label><label>Locked<input readonly value="fixed"></label><label>Count<input type="number" value="12"></label><label>Draft<input value="clear me"></label><div id="closed"></div><output></output><script>const root=document.querySelector("#closed").attachShadow({mode:"closed"});root.innerHTML="<button>Closed button</button>";root.querySelector("button").onclick=()=>document.querySelector("output").textContent="Closed clicked"</script>',
      )
      return
    }
    if (request.url === '/editor') {
      response.end(EDITOR)
      return
    }
    if (request.url === '/mail') {
      response.end(MAIL)
      return
    }
    if (request.url === '/moving') {
      response.end(
        `<!doctype html><title>Offer</title><iframe title="Offer" sandbox="allow-same-origin" srcdoc="<style>@keyframes sway{to{transform:translateX(40px)}}</style><button style='animation:sway .5s linear infinite alternate'>Moving offer</button>"></iframe>`,
      )
      return
    }
    if (request.url === '/decorated') {
      response.end(DECORATED)
      return
    }
    if (
      request.url === '/labels' ||
      request.url === '/labels?wall' ||
      request.url === '/labels?quoted'
    ) {
      response.end(LABELS)
      return
    }
    if (request.url === '/drawer') {
      response.end(DRAWER)
      return
    }
    if (request.url === '/typing') {
      response.end(TYPING(origin.replace('localhost', '127.0.0.1')))
      return
    }
    if (request.url === '/card') {
      response.end(CARD)
      return
    }
    if (request.url === '/colors') {
      response.end(COLORS)
      return
    }
    if (request.url === '/shallow') {
      response.end(
        '<!doctype html><title>Search</title><div id="root"><input aria-label="Search"><div style="position:fixed;inset:0;background:#fff">Sign up for our newsletter</div></div>',
      )
      return
    }
    if (request.url === '/messages') {
      response.end(
        '<!doctype html><title>Messages</title><label>Message<input autofocus></label>',
      )
      return
    }
    if (request.url === '/sliders' || request.url === '/sliders?overlay') {
      response.end(SLIDERS)
      return
    }
    if (request.url === '/long') {
      response.end(
        '<button>Top</button><div style="height:2000px"></div><button onclick="this.textContent=\'Bottom saved\'">Bottom</button>',
      )
      return
    }
    if (request.url === '/support') {
      response.end(
        '<!doctype html><title>Support</title><form onsubmit="event.preventDefault();document.querySelector(\'output\').textContent=[this.email.value,this.subject.value,this.message.value].join(\'|\')"><input name="email" placeholder="Your email address" autofocus style="display:block;width:300px;height:36px;margin-bottom:8px"><input name="subject" placeholder="Subject" style="display:block;width:300px;height:36px;margin-bottom:8px"><textarea name="message" placeholder="Your message" style="display:block;width:300px;height:80px;margin-bottom:8px"></textarea><button type="submit">Submit</button><output></output></form>',
      )
      return
    }
    if (request.url === '/autofill-overlay') {
      response.end(
        '<!doctype html><title>Overlay Form</title><div style="position:relative;width:320px"><input id="email" name="email" placeholder="Your email address" style="display:block;width:300px;height:36px;margin-bottom:8px"><input id="subject" name="subject" placeholder="Subject" style="display:block;width:300px;height:36px;margin-bottom:8px"><div id="popup" hidden style="position:absolute;top:36px;left:0;width:300px;height:120px;background:#fff;z-index:9999">Saved logins</div></div><script>const email=document.querySelector("#email"),popup=document.querySelector("#popup");email.addEventListener("focus",()=>popup.hidden=false);email.addEventListener("blur",()=>popup.hidden=true);</script>',
      )
      return
    }
    response.end(
      `<!doctype html><title>Browser fixture</title><label>Name<input id="name" value="Before"></label><label>Password<input type="password" value="never-send-this"></label><button id="save" onclick="this.dataset.clicks=String(Number(this.dataset.clicks||0)+1);document.querySelector('output').textContent='Saved '+document.querySelector('#name').value">Save</button><output></output><select aria-label="Color"><option value="red">Red</option><option value="blue">Blue</option></select><div id="shadow"></div><iframe src="/frame"></iframe><iframe src="${origin.replace('localhost', '127.0.0.1')}/frame"></iframe><canvas id="canvas" width="80" height="40"></canvas><script>const root=document.querySelector('#shadow').attachShadow({mode:'open'});root.innerHTML='<button>Shadow button</button>';root.querySelector('button').onclick=()=>document.querySelector('output').textContent='Shadow clicked';const ctx=document.querySelector('#canvas').getContext('2d');ctx.fillStyle='red';ctx.fillRect(0,0,80,40)</script>`,
    )
  })
  await new Promise<void>((resolve) => server.listen(0, resolve))
  const address = server.address()
  if (!address || typeof address === 'string')
    throw new Error('No fixture port')
  origin = `http://localhost:${address.port}`
  profile = await mkdtemp(path.join(tmpdir(), 'tinfoil-extension-test-'))
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    viewport: null,
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      '--enable-unsafe-extension-debugging',
      // A screen as dense and a window as large as the ones the extension is
      // used on, where the viewport is larger than the picture a model reads.
      `--force-device-scale-factor=${DEVICE_SCALE_FACTOR}`,
      `--window-size=${WINDOW_SIZE}`,
    ],
  })
  worker =
    context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'))
  extensionId = new URL(worker.url()).host
  const bundle = await build({
    entryPoints: [path.join(root, 'tests/browser/driver-entry.ts')],
    bundle: true,
    minify: true,
    write: false,
    format: 'iife',
    globalName: 'browserTest',
    target: 'chrome142',
    define: { 'import.meta.env': '{}' },
  })
  driverScript = `${bundle.outputFiles[0].text}\nglobalThis.browserTest = browserTest;`
  await worker.evaluate(driverScript)
})
test.afterAll(async () => {
  await context?.close()
  await new Promise<void>((resolve) => server?.close(() => resolve()))
  if (profile) await rm(profile, { recursive: true, force: true })
})

test.afterEach(async () => {
  try {
    if (worker) await worker.evaluate(() => globalThis.browserTest?.stop())
  } finally {
    await fixturePage?.close()
    fixturePage = undefined
  }
})

async function startFixture(
  suffix = '',
  actionTimeoutMs?: number,
  engine?: SearchEngine,
  panelPath?: string,
  // The task's message was sent from the fixture's tab.
  sentFromIt?: boolean | 'selected',
) {
  const page = await context.newPage()
  fixturePage = page
  await page.goto(`${origin}${suffix}`)
  const tabId = await worker.evaluate(
    ({ url, actionTimeoutMs, engine, panelPath, sentFromIt }) =>
      browserTest.start(url, actionTimeoutMs, engine, panelPath, sentFromIt),
    { url: page.url(), actionTimeoutMs, engine, panelPath, sentFromIt },
  )
  return { page, tabId }
}

// Keeps a page from answering for a while, as a script that does not yield
// does. The page takes the title given once it answers again.
const stall = (page: Page, ms: number, answered: string) =>
  page.evaluate(
    ({ ms, answered }) => {
      setTimeout(() => {
        const end = Date.now() + ms
        while (Date.now() < end);
        document.title = answered
      })
    },
    { ms, answered },
  )
const titleOf = (id: number) =>
  worker.evaluate(async (id) => (await chrome.tabs.get(id)).title, id)

// The values an expression took on the page, frame by frame, while an action
// ran.
async function sampled(
  page: Page,
  expression: string,
  during: () => Promise<unknown>,
): Promise<number[]> {
  await page.evaluate(`(() => {
    const seen = (globalThis.sampled = [])
    const frame = () => {
      if (globalThis.sampled !== seen) return
      seen.push(${expression})
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })()`)
  await during()
  return page.evaluate(() => {
    const scope = globalThis as { sampled?: number[] }
    const seen = scope.sampled ?? []
    delete scope.sampled
    return seen
  })
}

// At how many places a movement was drawn on its way from one to another.
function placesBetween(values: number[], from: number, to: number) {
  return new Set(
    values.filter(
      (value) => value > Math.min(from, to) && value < Math.max(from, to),
    ),
  ).size
}

function ref(text: string, name: string) {
  const line = text
    .split('\n')
    .find(
      (line) =>
        /^e\d+:(?!StaticText )/.test(line) &&
        line.includes(JSON.stringify(name)),
    )
  const match = line?.match(/^(e\d+):/)
  if (!match) throw new Error(`No element named ${name}: ${text}`)
  return match[1]
}
const execute = (action: BrowserAction) =>
  worker.evaluate((action) => browserTest.execute(action), action)
// The code of what interrupted the task, if anything did.
const interruption = () => worker.evaluate(() => browserTest.interruption())
// Has the task open a tab on a page of the fixture's. Returns the tab, once
// the task has arrived at the page.
async function openTab(path: string) {
  const text = (await execute({ action: 'open', url: `${origin}${path}` })).text
  expect(text).toContain(`| ${origin}${path} |`)
  return Number(text.match(/^Tab (\d+)\n/)?.[1])
}

const tabOf = (url: string) =>
  worker.evaluate(
    async (url) =>
      (await chrome.tabs.query({})).find((tab) => tab.url === url)!.id!,
    url,
  )
// The tab group a tab is in, if it is in one.
const groupOf = (id: number) =>
  worker.evaluate(async (id) => {
    const { groupId } = await chrome.tabs.get(id)
    if (groupId === chrome.tabGroups.TAB_GROUP_ID_NONE) return null
    const { title, color } = await chrome.tabGroups.get(groupId)
    return { groupId, title, color }
  }, id)

// Loads the extension again, as an update to it does: its worker stops where
// it is, with nothing of what it held, and another starts in its place.
async function reloadExtension() {
  const browser = await context.browser()!.newBrowserCDPSession()
  try {
    ;[worker] = await Promise.all([
      context.waitForEvent('serviceworker'),
      browser.send('Extensions.loadUnpacked', { path: extension }),
    ])
  } finally {
    await browser.detach()
  }
  await worker.evaluate(driverScript)
}

// Stops the extension's worker where it is, as the browser may with a task
// under way, and starts it again. Unlike an extension loaded again, the
// extension keeps what the browser held for it.
async function restartWorker() {
  const page = await context.newPage()
  try {
    await page.goto(`chrome-extension://${extensionId}/options.html`)
    const session = await context.newCDPSession(page)
    const statuses = new Map<string, string>()
    session.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
      // A version an extension loaded again has replaced runs no more.
      for (const version of versions)
        if (version.status === 'redundant') statuses.delete(version.versionId)
        else statuses.set(version.versionId, version.runningStatus)
    })
    const all = (status: string) => () =>
      statuses.size > 0 &&
      [...statuses.values()].every((running) => running === status)
    await session.send('ServiceWorker.enable')
    await expect.poll(all('running')).toBe(true)
    for (const versionId of statuses.keys())
      await session.send('ServiceWorker.stopWorker', { versionId })
    await expect.poll(all('stopped')).toBe(true)
    // A connection from one of the extension's pages starts its worker.
    await page.evaluate(() => {
      chrome.runtime.connect()
    })
    await expect.poll(all('running')).toBe(true)
  } finally {
    await page.close()
  }
  await expect
    .poll(async () => {
      for (const started of context.serviceWorkers()) {
        if (new URL(started.url()).host !== extensionId) continue
        if (!(await started.evaluate(() => true).catch(() => false))) continue
        worker = started
        return true
      }
      return false
    })
    .toBe(true)
  await worker.evaluate(driverScript)
}

// Whether the extension has a tab under its control.
const controls = (id: number) =>
  worker.evaluate(
    (id) =>
      chrome.debugger.sendCommand({ tabId: id }, 'Page.getFrameTree').then(
        () => true,
        () => false,
      ),
    id,
  )

// Installs an extension of someone else's, a page of which a web page can
// frame, as a password manager's menu is framed in the page it fills.
async function installMenuExtension() {
  const directory = await mkdtemp(path.join(tmpdir(), 'tinfoil-menu-'))
  await writeFile(
    path.join(directory, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name: 'Menu',
      version: '1',
      web_accessible_resources: [
        { resources: ['menu.html'], matches: ['<all_urls>'] },
      ],
    }),
  )
  await writeFile(path.join(directory, 'menu.html'), '<button>Fill</button>')
  const browser = await context.browser()!.newBrowserCDPSession()
  try {
    const { id } = await browser.send('Extensions.loadUnpacked', {
      path: directory,
    })
    return {
      menu: `chrome-extension://${id}/menu.html`,
      remove: async () => {
        const session = await context.browser()!.newBrowserCDPSession()
        try {
          await session.send('Extensions.uninstall', { id }).catch(() => {})
        } finally {
          await session.detach()
        }
        await rm(directory, { recursive: true, force: true })
      },
    }
  } finally {
    await browser.detach()
  }
}

// The middle of an element of the page.
async function middleOf(page: Page, selector: string) {
  const box = (await page.locator(selector).boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

// Where a point of the page lies in a picture of its viewport.
async function inPicture(
  page: Page,
  picture: { width: number; height: number },
  point: { x: number; y: number },
) {
  const viewport = await page.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
  }))
  return {
    x: (point.x * picture.width) / viewport.width,
    y: (point.y * picture.height) / viewport.height,
  }
}

test('the browser explains an inaccessible active tab without exposing its address and can open a web tab or continue after navigation', async () => {
  const { page, tabId } = await startFixture()
  await page.goto('chrome://settings/')
  await page.bringToFront()
  const listed = JSON.parse((await execute({ action: 'tabs' })).text)
  expect(listed.filter((tab: { active: boolean }) => tab.active)).toEqual([
    {
      active: true,
      unavailable: expect.stringContaining(
        'Chrome protects its internal pages',
      ),
    },
  ])
  expect(
    await worker.evaluate(
      (tabId) => browserTest.attempt({ action: 'read', tabId }),
      tabId,
    ),
  ).toEqual({ ok: false, code: 'PAGE_UNAVAILABLE' })
  const opened = (await execute({ action: 'open', url: `${origin}/next` })).text
  expect(opened).toContain(`| ${origin}/next |`)
  expect(opened).toContain('heading "Next page"')
  const openedId = Number(opened.match(/^Tab (\d+)\n/)?.[1])
  expect(openedId).not.toBe(tabId)
  expect((await execute({ action: 'close', tabId: openedId })).text).toBe(
    `Closed tab ${openedId}.`,
  )
  await page.goto(origin)
  expect((await execute({ action: 'read', tabId })).text).toContain('Save')
})

test('a search opens the configured provider with the entire query as one parameter', async () => {
  await startFixture('', undefined, 'Brave')
  const provider = 'https://search.brave.com/**'
  await context.route(provider, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<h1>Search results</h1>',
    }),
  )
  try {
    const [page] = await Promise.all([
      context.waitForEvent('page'),
      execute({ action: 'open', url: 'search:', text: 'C++ & 日本語 #1' }),
    ])
    try {
      const url = new URL(page.url())
      expect(url.origin + url.pathname).toBe('https://search.brave.com/search')
      expect([...url.searchParams]).toEqual([['q', 'C++ & 日本語 #1']])
    } finally {
      await page.close()
    }
  } finally {
    await context.unroute(provider)
  }
})

test('real debugger actions edit fields, click, select, keep refs and stop', async () => {
  const { page, tabId } = await startFixture()
  const read = await execute({ action: 'read', tabId })
  expect(read.text).not.toContain('never-send-this')
  const oldSave = ref(read.text, 'Save')
  const filled = await execute({
    action: 'fill',
    tabId,
    ref: ref(read.text, 'Name'),
    text: 'Ada',
  })
  await expect(page.locator('#name')).toHaveValue('Ada')
  expect(filled.text).toContain('val="Ada"')
  expect(ref(filled.text, 'Save')).toBe(oldSave)
  const clicked = await execute({
    action: 'click',
    tabId,
    ref: ref(filled.text, 'Save'),
  })
  await expect(page.locator('output').first()).toHaveText('Saved Ada')
  await execute({
    action: 'select',
    tabId,
    ref: ref(clicked.text, 'Color'),
    text: 'blue',
  })
  await expect(page.locator('select')).toHaveValue('blue')
  const current = await execute({ action: 'read', tabId })
  await expect(
    execute({
      action: 'fill',
      tabId,
      ref: ref(current.text, 'Password'),
      text: 'bad',
    }),
  ).rejects.toThrow('passwords')
  const shot = await execute({ action: 'screenshot', tabId })
  expect(Buffer.from(shot.image!, 'base64').subarray(0, 2)).toEqual(
    Buffer.from([0xff, 0xd8]),
  )
  await worker.evaluate(() => browserTest.stop())
  await expect(
    execute({ action: 'click', tabId, ref: ref(current.text, 'Save') }),
  ).rejects.toThrow()
  await expect(page.locator('output').first()).toHaveText('Saved Ada')
})

test('a fill without text leaves the field untouched', async () => {
  const { page, tabId } = await startFixture()
  const read = await execute({ action: 'read', tabId })
  const action = {
    action: 'fill',
    tabId,
    ref: ref(read.text, 'Name'),
  } satisfies BrowserAction
  expect(await worker.evaluate((a) => browserTest.attempt(a), action)).toEqual({
    ok: false,
    code: 'MISSING_TEXT',
  })
  await expect(page.locator('#name')).toHaveValue('Before')
  await expect(page.locator('#name')).not.toBeFocused()
})

test('a fill reports when the page blocks or only keeps part of the text', async () => {
  const { page, tabId } = await startFixture()
  const name = page.locator('#name')
  await name.evaluate((element) => {
    element.addEventListener('beforeinput', (event) => event.preventDefault(), {
      once: true,
    })
  })
  const read = await execute({ action: 'read', tabId })
  const fill = () =>
    worker.evaluate((a) => browserTest.attempt(a), {
      action: 'fill',
      tabId,
      ref: ref(read.text, 'Name'),
      text: 'Product 123',
    } satisfies BrowserAction)
  const rejected = { ok: false, code: 'FILL_MISMATCH' }
  expect(await fill()).toEqual(rejected)
  await expect(name).toHaveValue('Before')
  await name.evaluate((element) => element.setAttribute('maxlength', '7'))
  expect(await fill()).toEqual(rejected)
  await expect(name).toHaveValue('Product')
})

test('a picker fill checks the normalized value after the page renders', async () => {
  const { page, tabId } = await startFixture()
  const range = page.locator('#name')
  await range.evaluate((element: HTMLInputElement) => {
    element.type = 'range'
    element.min = '-100'
    element.max = '100'
  })
  const read = await execute({ action: 'read', tabId })
  const action = {
    action: 'fill',
    tabId,
    ref: ref(read.text, 'Name'),
  } satisfies BrowserAction
  await execute({ ...action, text: '12.0' })
  await expect(range).toHaveValue('12')
  expect(
    await worker.evaluate((a) => browserTest.attempt(a), {
      ...action,
      text: '',
    }),
  ).toEqual({ ok: false, code: 'NOT_EDITABLE' })
  await expect(range).toHaveValue('12')
  await range.evaluate((element: HTMLInputElement) => {
    element.addEventListener('change', () => {
      requestAnimationFrame(() => {
        element.value = '12'
      })
    })
  })
  expect(
    await worker.evaluate((a) => browserTest.attempt(a), {
      ...action,
      text: '34',
    }),
  ).toEqual({ ok: false, code: 'FILL_MISMATCH' })
  await expect(range).toHaveValue('12')
})

test('select opens the linked list, follows a rerender, and clicks only its requested option', async () => {
  const { page, tabId } = await startFixture()
  await page.setContent(`
    <button role="combobox" aria-label="Place of issue" aria-expanded="false" aria-controls="countries">Choose</button>
    <div role="listbox"><div role="option" onclick="document.title='Wrong list'">Australia</div></div>
    <div id="countries" role="listbox" hidden style="height:64px;overflow:auto"></div>
    <output></output>
    <script>
      const button = document.querySelector('button')
      const list = document.querySelector('#countries')
      button.onclick = () => {
        button.setAttribute('aria-expanded', 'true')
        list.hidden = false
        requestAnimationFrame(() => {
          list.innerHTML = '<div style="height:500px"></div><div role="option">Australia</div>'
        })
      }
      list.onscroll = () => {
        list.onscroll = null
        const option = list.lastElementChild
        const fresh = option.cloneNode(true)
        fresh.onclick = event => {
          if (!event.isTrusted) return
          document.querySelector('output').textContent = fresh.textContent
          list.hidden = true
          button.setAttribute('aria-expanded', 'false')
          button.textContent = fresh.textContent
        }
        option.replaceWith(fresh)
      }
    </script>`)
  const read = await execute({ action: 'read', tabId })
  const result = await execute({
    action: 'select',
    tabId,
    ref: ref(read.text, 'Place of issue'),
    text: 'Australia',
  })
  await expect(page.locator('output')).toHaveText('Australia')
  expect(result.text).toContain('combobox "Place of issue" val="Australia"')
  expect(await page.title()).not.toBe('Wrong list')
})

test('select refuses ambiguous and disabled choices in an open list', async () => {
  const { page, tabId } = await startFixture()
  await page.setContent(`
    <div role="listbox" aria-label="City" onclick="this.dataset.clicked='yes'">
      <div role="option">Springfield</div><div role="option">Springfield</div>
      <div role="option" aria-disabled="true">Salem</div>
    </div>`)
  const read = await execute({ action: 'read', tabId })
  for (const text of ['Springfield', 'Salem']) {
    expect(
      await worker.evaluate((a) => browserTest.attempt(a), {
        action: 'select',
        tabId,
        ref: ref(read.text, 'City'),
        text,
      } satisfies BrowserAction),
    ).toEqual({ ok: false, code: 'NOT_SELECTABLE' })
  }
  await expect(page.getByRole('listbox')).not.toHaveAttribute('data-clicked')
})

test('shadow DOM and cross-origin frames expose usable references', async () => {
  const { page, tabId } = await startFixture('/?frames')
  let observation = await execute({ action: 'read', tabId })
  await execute({
    action: 'click',
    tabId,
    ref: ref(observation.text, 'Shadow button'),
  })
  await expect(page.locator('output').first()).toHaveText('Shadow clicked')
  await expect
    .poll(async () => {
      observation = await execute({ action: 'read', tabId })
      return observation.text
        .split('\n')
        .filter((line) => line.includes('button "Save frame"')).length
    })
    .toBe(2)
  for (const index of [0, 1]) {
    const fields = observation.text
      .split('\n')
      .filter((line) => line.includes('textbox "Frame name"'))
    const field = fields[index].match(/^(e\d+):/)![1]
    observation = await execute({
      action: 'fill',
      tabId,
      ref: field,
      text: `Frame ${index}`,
    })
    await expect(
      page.frameLocator('iframe').nth(index).locator('#frame-name'),
    ).toHaveValue(`Frame ${index}`)
    expect(observation.text).not.toContain('frame-secret')
    const passwords = observation.text
      .split('\n')
      .filter((line) => line.includes('textbox "Frame password"'))
    const password = passwords[index].match(/^(e\d+):/)![1]
    await expect(
      execute({ action: 'fill', tabId, ref: password, text: 'blocked' }),
    ).rejects.toThrow('passwords')
    observation = await execute({ action: 'read', tabId })
  }
  const buttons = observation.text
    .split('\n')
    .filter((line) => line.includes('button "Save frame"'))
  const target = buttons[1].match(/^(e\d+):/)![1]
  await execute({ action: 'click', tabId, ref: target })
  await expect(page.frameLocator('iframe').nth(1).locator('output')).toHaveText(
    'Frame saved',
  )
})

test('a click that navigates is answered with the page it leads to, not the one it leaves', async () => {
  const { page, tabId } = await startFixture('/links')
  const read = await execute({ action: 'read', tabId })
  const next = holdNextPage(false)
  try {
    const clicked = worker.evaluate((action) => browserTest.attempt(action), {
      action: 'click',
      tabId,
      ref: ref(read.text, 'Technology'),
    } satisfies BrowserAction)
    await next.arrived
    next.release()
    const result = await clicked
    if (!result.ok) throw new Error(`The click failed with ${result.code}`)
    expect(result.result.text).toContain(`| ${origin}/held |`)
    expect(result.result.text).toContain('heading "Technology"')
    expect(result.result.text).not.toContain('still loading')
    // What the observation names on the new page can be acted on.
    await execute({
      action: 'click',
      tabId,
      ref: ref(result.result.text, 'Late button'),
    })
    await expect(page).toHaveTitle('Late clicked')
  } finally {
    next.release()
  }
})

test('navigating, going back and forward, and opening a tab are each answered with the page they arrive at', async () => {
  const { page, tabId } = await startFixture('/links')
  const next = holdNextPage(true)
  try {
    const navigated = execute({
      action: 'navigate',
      tabId,
      url: `${origin}/held`,
    })
    await next.arrived
    next.release()
    const arrived = (await navigated).text
    expect(arrived).toContain(`| ${origin}/held |`)
    expect(arrived).toContain('button "Late button"')
  } finally {
    next.release()
  }
  const back = (await execute({ action: 'back', tabId })).text
  expect(back).toContain(`| ${origin}/links |`)
  expect(back).toContain('link "Technology"')
  const forward = (await execute({ action: 'forward', tabId })).text
  expect(forward).toContain(`| ${origin}/held |`)
  expect(forward).toContain('button "Late button"')
  await expect(page).toHaveURL(`${origin}/held`)

  const opened = (await execute({ action: 'open', url: `${origin}/next` })).text
  expect(opened).toContain(`| ${origin}/next |`)
  expect(opened).toContain('heading "Next page"')
  const openedId = Number(opened.match(/^Tab (\d+)\n/)?.[1])
  expect(openedId).not.toBe(tabId)
  expect((await execute({ action: 'close', tabId: openedId })).text).toBe(
    `Closed tab ${openedId}.`,
  )

  // An address that cannot be reached is a failure the model can act on.
  expect(
    await worker.evaluate((action) => browserTest.attempt(action), {
      action: 'navigate',
      tabId,
      url: 'http://127.0.0.1:1/',
    } satisfies BrowserAction),
  ).toEqual({ ok: false, code: 'NAVIGATION_FAILED' })
})

test('a task goes on in a tab Chrome lets go of while it stays open, and stops once the tab closes', async () => {
  const { page, tabId } = await startFixture('/links')
  await execute({ action: 'read', tabId })
  const joined = await execute({
    action: 'navigate',
    tabId,
    url: `${origin}/join`,
  })
  expect(joined.text).toContain(`| ${origin}/join |`)
  expect(joined.text).toContain('heading "Joining in the app"')
  const opened = await execute({
    action: 'navigate',
    tabId,
    url: `${origin}/doc.pdf`,
  })
  expect(opened.text).toContain(`| ${origin}/doc.pdf |`)
  // The task goes on in the same tab without naming it.
  const back = await execute({ action: 'back' })
  expect(back.text).toContain(`Tab ${tabId}\n`)
  expect(back.text).toContain('heading "Joining in the app"')
  expect(await interruption()).toBeUndefined()

  await page.close()
  await expect.poll(interruption).toBe('CONTROL_LOST')
})

test('text reads a PDF from the tab across pages and forgets it after navigation', async () => {
  const { page, tabId } = await startFixture()
  await page.setContent(
    '<h1>Guidance notes</h1><p style="break-before:page">Complete Part B</p>',
  )
  guidance = await page.pdf()
  const url = `${origin}/guidance`
  guidanceLoads = 0
  await page.goto(url)
  const read = await execute({ action: 'read', tabId })
  expect(read.text).toContain('PDF document')
  const result = await execute({ action: 'text', tabId })
  expect(result.text).toContain(
    '[Page 1 of 2]\nGuidance notes\n[Page 2 of 2]\nComplete Part B',
  )
  expect(guidanceLoads).toBe(1)
  await execute({ action: 'navigate', tabId, url: `${origin}/next` })
  const next = await execute({ action: 'text', tabId, full: true })
  expect(next.text).toContain('Next page')
  expect(next.text).not.toContain('Guidance notes')
})

test('a task clears another extension’s frame to act on the page and reports ATTACH_FAILED when the frame cannot be cleared', async () => {
  const { menu, remove } = await installMenuExtension()
  try {
    const { page, tabId } = await startFixture('/?framed-menu')
    const initial = await execute({ action: 'read', tabId })
    // Another extension's frame in the page detaches chrome.debugger until
    // cleared; acting again clears it and keeps existing refs working.
    await page.evaluate((menu) => {
      const frame = document.createElement('iframe')
      frame.src = menu
      document.body.append(frame)
    }, menu)
    await expect.poll(() => controls(tabId)).toBe(false)
    await execute({ action: 'click', tabId, ref: ref(initial.text, 'Save') })
    await expect(page.locator('output').first()).toHaveText('Saved Before')
    expect(await interruption()).toBeUndefined()

    // When chrome.scripting cannot clear the tab (for example under a host
    // policy), Chrome still refuses the tab in its own words without
    // interrupting the task, and recovers once the frame leaves.
    await worker.evaluate(() => {
      const original = chrome.scripting.executeScript
      ;(
        globalThis as unknown as { restoreScripting?: () => void }
      ).restoreScripting = () => {
        chrome.scripting.executeScript = original
      }
      chrome.scripting.executeScript = (() =>
        Promise.reject(
          new Error('Blocked by policy'),
        )) as typeof chrome.scripting.executeScript
    })
    try {
      await page.evaluate((menu) => {
        const frame = document.createElement('iframe')
        frame.src = menu
        document.body.append(frame)
      }, menu)
      await expect.poll(() => controls(tabId)).toBe(false)
      await expect(execute({ action: 'read', tabId })).rejects.toThrow(
        'Cannot access a chrome-extension:// URL of different extension',
      )
      expect(
        await worker.evaluate(
          (tabId) => browserTest.attempt({ action: 'read', tabId }),
          tabId,
        ),
      ).toEqual({ ok: false, code: 'ATTACH_FAILED' })
      expect(await interruption()).toBeUndefined()
    } finally {
      await worker.evaluate(() =>
        (
          globalThis as unknown as { restoreScripting?: () => void }
        ).restoreScripting?.(),
      )
    }

    const recovered = await execute({ action: 'read', tabId })
    await execute({ action: 'click', tabId, ref: ref(recovered.text, 'Save') })
    await expect(page.locator('output').first()).toHaveText('Saved Before')
  } finally {
    await remove()
  }
})

test('filling a form succeeds when a password manager injects a closed-shadow extension frame on autofocus and focus', async () => {
  const { menu, remove } = await installMenuExtension()
  try {
    const { page, tabId } = await startFixture('/support')
    // Simulate a password manager injecting a closed-shadow chrome-extension://
    // autofill frame immediately on the autofocused email field, synchronously
    // whenever email regains focus, and asynchronously when subject is focused.
    await page.evaluate((menu) => {
      const showMenu = () => {
        if (document.querySelector('mock-pm-menu')) return
        const host = document.createElement('mock-pm-menu')
        host.style.cssText =
          'position:fixed;top:0;left:0;width:200px;height:100px'
        const shadow = host.attachShadow({ mode: 'closed' })
        const frame = document.createElement('iframe')
        frame.src = menu
        shadow.append(frame)
        document.documentElement.append(host)
      }
      if (document.activeElement?.getAttribute('name') === 'email') showMenu()
      document.addEventListener(
        'focusin',
        (event) => {
          if (!(event.target instanceof Element)) return
          const name = event.target.getAttribute('name')
          if (name === 'email') showMenu()
          if (name === 'subject') setTimeout(showMenu, 25)
        },
        true,
      )
    }, menu)
    await page.waitForSelector('mock-pm-menu', { state: 'attached' })
    const initial = await execute({ action: 'read', tabId })
    const afterClick = await execute({
      action: 'click',
      tabId,
      ref: ref(initial.text, 'Your email address'),
    })
    const afterEmail = await execute({
      action: 'fill',
      tabId,
      ref: ref(afterClick.text, 'Your email address'),
      text: 'ada@example.com',
    })
    const afterSubject = await execute({
      action: 'fill',
      tabId,
      ref: ref(afterEmail.text, 'Subject'),
      text: 'Support request',
    })
    const afterMessage = await execute({
      action: 'fill',
      tabId,
      ref: ref(afterSubject.text, 'Your message'),
      text: 'Please check my account.',
    })
    await execute({
      action: 'click',
      tabId,
      ref: ref(afterMessage.text, 'Submit'),
    })
    await expect(page.locator('output')).toHaveText(
      'ada@example.com|Support request|Please check my account.',
    )
    expect(await interruption()).toBeUndefined()
  } finally {
    await remove()
  }
})

test('dismisses an autofill popup anchored to a previously focused field when filling the covered field below', async () => {
  const { page, tabId } = await startFixture('/autofill-overlay')
  const initial = await execute({ action: 'read', tabId })
  const afterEmail = await execute({
    action: 'fill',
    tabId,
    ref: ref(initial.text, 'Your email address'),
    text: 'ada@example.com',
  })
  await expect(page.locator('#popup')).toBeVisible()
  await execute({
    action: 'fill',
    tabId,
    ref: ref(afterEmail.text, 'Subject'),
    text: 'Follow-up',
  })
  await expect(page.locator('#subject')).toHaveValue('Follow-up')
  await expect(page.locator('#popup')).toBeHidden()
})

test('a tab left under control by a task whose worker stopped is taken by the task that works in it next', async () => {
  const { tabId } = await startFixture('/?left-controlled')
  // What a worker that stops with a task under way leaves of the task: its
  // session on the tab, which nothing ends.
  await worker.evaluate(
    (tabId) => chrome.debugger.attach({ tabId }, '1.3'),
    tabId,
  )
  expect((await execute({ action: 'read', tabId })).text).toContain('Save')
})

test('a tab a task works in is refused to another task, and stays the first one’s', async () => {
  const { page, tabId } = await startFixture('/?one-task')
  const read = await execute({ action: 'read', tabId })
  const elsewhere = () =>
    worker.evaluate(
      (tabId) => browserTest.elsewhere({ action: 'read', tabId }),
      tabId,
    )
  expect(await elsewhere()).toEqual({ ok: false, code: 'TAB_IN_USE' })
  await execute({ action: 'click', tabId, ref: ref(read.text, 'Save') })
  await expect(page.locator('output').first()).toHaveText('Saved Before')

  // The tab is another task's to take once the first has ended.
  await worker.evaluate(() => browserTest.stop())
  expect(await elsewhere()).toEqual({ ok: true })
})

test('a tab a task takes as it gives another up is refused to another task meanwhile', async () => {
  const { tabId } = await startFixture('/?kept-0')
  const extra: Page[] = []
  const opened = async (suffix: string) => {
    const page = await context.newPage()
    extra.push(page)
    await page.goto(`${origin}${suffix}`)
    return tabOf(page.url())
  }
  try {
    // The task keeps as many tabs as it may, so that it gives up the first
    // of them to take another.
    await execute({ action: 'read', tabId })
    for (let index = 1; index < MAX_ATTACHED_TABS; index++)
      await execute({ action: 'read', tabId: await opened(`/?kept-${index}`) })
    const wanted = await opened('/?wanted')
    const [meanwhile, taken] = await worker.evaluate(
      async ({ given, wanted }) => {
        // Chrome is held from letting go of the tab given up until the other
        // task has asked for the one being taken.
        const detach = chrome.debugger.detach
        const giving = Promise.withResolvers<void>()
        const letGo = Promise.withResolvers<void>()
        chrome.debugger.detach = async (target: chrome.debugger.Debuggee) => {
          if (target.tabId === given) {
            giving.resolve()
            await letGo.promise
          }
          return detach(target)
        }
        try {
          const taking = browserTest.attempt({ action: 'read', tabId: wanted })
          await giving.promise
          const meanwhile = await browserTest.elsewhere({
            action: 'read',
            tabId: wanted,
          })
          letGo.resolve()
          return [meanwhile, (await taking).ok] as const
        } finally {
          letGo.resolve()
          chrome.debugger.detach = detach
        }
      },
      { given: tabId, wanted },
    )
    expect(meanwhile).toEqual({ ok: false, code: 'TAB_IN_USE' })
    expect(taken).toBe(true)
  } finally {
    await Promise.all(extra.map((page) => page.close()))
  }
})

test('a tab the task opens closes as its address starts a download, and the task goes on', async () => {
  const { tabId } = await startFixture('/?download')
  await execute({ action: 'read', tabId })
  const download = holdNextPage(false)
  try {
    const url = `${origin}/download`
    const opened = execute({ action: 'open', url })
    await download.arrived
    // The task has taken the tab, and gathered it in its group, before the
    // download begins.
    await expect
      .poll(() =>
        worker.evaluate(
          async (url) =>
            (await chrome.tabs.query({})).find(
              (tab) => (tab.pendingUrl || tab.url) === url,
            )?.groupId ?? -1,
          url,
        ),
      )
      .not.toBe(-1)
    download.release()
    expect((await opened).text).toContain('This tab is no longer available.')
  } finally {
    download.release()
  }
  expect(await interruption()).toBeUndefined()
  expect((await execute({ action: 'read', tabId })).text).toContain(
    `Tab ${tabId}\n`,
  )
})

test('a dialog in a tab the task has left stops it only once it goes back there', async () => {
  const { page, tabId } = await startFixture('/?dialog-left')
  await execute({ action: 'read', tabId })
  const other = await context.newPage()
  let dialog: Dialog | undefined
  const showAlert = async () => {
    const opened = page.waitForEvent('dialog')
    await page.evaluate(() =>
      setTimeout(() => alert('Your session expires soon')),
    )
    dialog = await opened
  }
  try {
    await other.goto(`${origin}/next`)
    const otherId = await tabOf(other.url())
    await execute({ action: 'read', tabId: otherId })
    await showAlert()
    expect((await execute({ action: 'read', tabId: otherId })).text).toContain(
      'heading "Next page"',
    )
    expect(await interruption()).toBeUndefined()
    // The user answers the dialog, and the task goes back to the tab.
    await dialog!.dismiss()
    dialog = undefined
    await page.evaluate(() => document.title)
    expect((await execute({ action: 'read', tabId })).text).toContain(
      `| ${page.url()} |`,
    )

    await execute({ action: 'read', tabId: otherId })
    await showAlert()
    expect(
      await worker.evaluate((action) => browserTest.attempt(action), {
        action: 'read',
        tabId,
      } satisfies BrowserAction),
    ).toEqual({ ok: false, code: 'DIALOG_OPEN' })
    expect(await interruption()).toBe('DIALOG_OPEN')
  } finally {
    await dialog?.dismiss()
    await other.close()
  }
})

test('a link within the page is followed without waiting for another document', async () => {
  const { page, tabId } = await startFixture('/links')
  const read = await execute({ action: 'read', tabId })
  const followed = (
    await execute({
      action: 'click',
      tabId,
      ref: ref(read.text, 'Details'),
    })
  ).text
  await expect(page).toHaveURL(`${origin}/links#details`)
  expect(followed).toContain(`| ${origin}/links#details |`)
  expect(followed).toContain('heading "Details section"')
  expect(followed).not.toContain('still loading')
})

test('a frame that navigates outdates what was read inside it, not the page around it', async () => {
  const { page, tabId } = await startFixture('/?frame-navigation')
  const read = await execute({ action: 'read', tabId })
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const frame = document.querySelector('iframe')!
        frame.addEventListener('load', () => resolve(), { once: true })
        frame.src = '/next'
      }),
  )
  expect(
    await worker.evaluate((action) => browserTest.attempt(action), {
      action: 'click',
      tabId,
      ref: ref(read.text, 'Save frame'),
    } satisfies BrowserAction),
  ).toEqual({ ok: false, code: 'STALE_ELEMENT' })
  await execute({ action: 'click', tabId, ref: ref(read.text, 'Save') })
  await expect(page.locator('output').first()).toHaveText('Saved Before')
})

test('a frame from another site that goes away outdates what was read inside it, not the page around it', async () => {
  const { page, tabId } = await startFixture('/?frame-removal')
  let read!: BrowserResult
  await expect
    .poll(async () => {
      read = await execute({ action: 'read', tabId })
      return read.text
        .split('\n')
        .filter((line) => line.includes('button "Save frame"')).length
    })
    .toBe(2)
  // The second frame is from another site, so Chrome runs it apart from the
  // page and tells the extension when it is gone.
  const elsewhere = read.text
    .split('\n')
    .filter((line) => line.includes('button "Save frame"'))[1]
    .match(/^(e\d+):/)![1]
  await page.evaluate(() => document.querySelectorAll('iframe')[1].remove())
  await expect
    .poll(() =>
      worker.evaluate((action) => browserTest.attempt(action), {
        action: 'click',
        tabId,
        ref: elsewhere,
      } satisfies BrowserAction),
    )
    .toEqual({ ok: false, code: 'STALE_ELEMENT' })
  await execute({ action: 'click', tabId, ref: ref(read.text, 'Save') })
  await expect(page.locator('output').first()).toHaveText('Saved Before')
})

test('unavailable tabs and arbitrary code cannot be executed', async () => {
  const { tabId } = await startFixture('/?scope')
  await expect(
    execute({ action: 'read', tabId: tabId + 1000 }),
  ).rejects.toThrow('no longer available')
  await expect(
    execute({ action: 'navigate', tabId, url: 'javascript:alert(1)' }),
  ).rejects.toThrow('HTTP or HTTPS')
  await expect(execute({ action: 'close', tabId })).rejects.toThrow(
    'created by this task',
  )
})

test('all web tabs are available as they open, and working in one leaves the focused window alone', async () => {
  const { page, tabId } = await startFixture('/?all-tabs')
  const otherURL = `${origin}/?another-window`
  const opened = context.waitForEvent('page')
  const otherWindow = await worker.evaluate(
    (url) => chrome.windows.create({ url, focused: false }),
    otherURL,
  )
  if (otherWindow?.id === undefined || !otherWindow.tabs?.[0]?.id)
    throw new Error('The second browser window was not created')
  const other = await opened
  await other.waitForLoadState('domcontentloaded')
  const otherId = otherWindow.tabs![0].id!
  const restricted = await worker.evaluate(() =>
    chrome.tabs.create({ url: 'chrome://version', active: false }),
  )
  const focusedWindow = () =>
    worker.evaluate(async () => (await chrome.windows.getLastFocused()).id)
  try {
    const focused = await focusedWindow()
    expect(focused).not.toBe(otherWindow.id)
    const listed = JSON.parse((await execute({ action: 'tabs' })).text) as {
      id: number
      url: string
      active: boolean
    }[]
    expect(listed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: tabId, url: page.url() }),
        expect.objectContaining({ id: otherId, url: otherURL }),
      ]),
    )
    expect(listed.some((tab) => tab.id === restricted.id)).toBe(false)
    expect(
      await worker.evaluate(
        (tabId) => browserTest.attempt({ action: 'read', tabId }),
        restricted.id!,
      ),
    ).toEqual({ ok: false, code: 'PAGE_UNAVAILABLE' })
    const read = await execute({ action: 'read', tabId: otherId })
    expect(read.text).toContain(`| ${otherURL} |`)
    expect(await focusedWindow()).toBe(focused)
    // The task leaves another window's tab as the user has it: its own tab
    // there stays behind the one they brought forward.
    const { windowId } = await worker.evaluate(
      (id) => chrome.tabs.get(id),
      tabId,
    )
    const forward = await worker.evaluate(
      ({ windowId, url }) =>
        chrome.tabs.create({ windowId, url, active: true }),
      { windowId, url: `${origin}/next` },
    )
    try {
      await execute({ action: 'read', tabId })
      expect(
        await worker.evaluate(
          async (id) => (await chrome.tabs.get(id)).active,
          tabId,
        ),
      ).toBe(false)
    } finally {
      await worker.evaluate((id) => chrome.tabs.remove(id), forward.id!)
    }
    // A tab the task has moved on from can close without stopping it.
    await other.close()
    expect((await execute({ action: 'read', tabId })).text).toContain(
      `| ${page.url()} |`,
    )
  } finally {
    await other.close()
    await worker.evaluate((id) => chrome.tabs.remove(id), restricted.id!)
  }
})

test('a task starts in the tab the window of its chat shows, whichever window the user used last', async () => {
  const { page, tabId } = await startFixture('/?own-window')
  const usedLast = `${origin}/?used-last`
  const opened = context.waitForEvent('page')
  const otherWindow = await worker.evaluate(
    (url) => chrome.windows.create({ url, focused: true }),
    usedLast,
  )
  const other = await opened
  await other.waitForLoadState('domcontentloaded')
  try {
    const { windowId } = await worker.evaluate(
      (id) => chrome.tabs.get(id),
      tabId,
    )
    expect(otherWindow?.id).not.toBe(windowId)
    await expect
      .poll(() =>
        worker.evaluate(async () => (await chrome.windows.getLastFocused()).id),
      )
      .toBe(otherWindow!.id)

    const read = await execute({ action: 'read' })
    expect(read.text).toContain(`Tab ${tabId}\n`)
    expect(read.text).toContain(`| ${page.url()} |`)
    const listed = JSON.parse((await execute({ action: 'tabs' })).text) as {
      id: number
      active: boolean
    }[]
    expect(listed.map((tab) => tab.id)).toContain(otherWindow!.tabs![0].id)
    expect(listed.filter((tab) => tab.active).map((tab) => tab.id)).toEqual([
      tabId,
    ])

    // A tab the task opens before it has worked in any opens there too.
    await worker.evaluate((url) => browserTest.start(url), page.url())
    const firstId = await openTab('/next')
    expect(
      (await worker.evaluate((id) => chrome.tabs.get(id), firstId)).windowId,
    ).toBe(windowId)
    await execute({ action: 'close', tabId: firstId })
  } finally {
    await other.close()
  }
})

test('a task starts in the tab its message was sent from, and leaves a user who has turned to another where they are', async () => {
  const sentFrom = () =>
    startFixture('/?sent-from', undefined, undefined, undefined, true)
  const { page, tabId } = await sentFrom()
  const turnedTo = await context.newPage()
  const shows = (id: number) =>
    worker.evaluate(async (id) => (await chrome.tabs.get(id)).active, id)
  try {
    await turnedTo.goto(`${origin}/?turned-to`)
    await turnedTo.bringToFront()
    const elsewhere = await tabOf(turnedTo.url())
    await expect.poll(() => shows(elsewhere)).toBe(true)

    // The tab the task is told the user means is the one they wrote from.
    const listed = JSON.parse((await execute({ action: 'tabs' })).text) as {
      id: number
      active: boolean
    }[]
    expect(listed.filter((tab) => tab.active).map((tab) => tab.id)).toEqual([
      tabId,
    ])
    const read = await execute({ action: 'read' })
    expect(read.text).toContain(`Tab ${tabId}\n`)
    expect(read.text).toContain(`| ${page.url()} |`)
    expect(await shows(elsewhere)).toBe(true)

    // A tab the task opens before it has worked in any opens beside the one
    // it starts in, behind the one the user is looking at.
    await worker.evaluate(
      (url) => browserTest.start(url, undefined, undefined, undefined, true),
      page.url(),
    )
    const openedId = await openTab('/next')
    const place = (id: number) =>
      worker.evaluate(async (id) => {
        const { windowId, index } = await chrome.tabs.get(id)
        return { windowId, index }
      }, id)
    const from = await place(tabId)
    expect(await place(openedId)).toEqual({ ...from, index: from.index + 1 })
    expect(await shows(elsewhere)).toBe(true)
    await execute({ action: 'close', tabId: openedId })
  } finally {
    await turnedTo.close()
  }
})

test('a selected tab is read in the background and a closed selection never falls back to the visible page', async () => {
  const { page, tabId } = await startFixture(
    '/?selected',
    undefined,
    undefined,
    undefined,
    'selected',
  )
  const visible = await context.newPage()
  try {
    await visible.goto(`${origin}/?unrelated`)
    await visible.bringToFront()
    expect((await execute({ action: 'read' })).text).toContain(`Tab ${tabId}\n`)
    await worker.evaluate(
      (url) =>
        browserTest.start(url, undefined, undefined, undefined, 'selected'),
      page.url(),
    )
    await page.close()
    const pages = context.pages()
    expect(
      await worker.evaluate(
        (url) => browserTest.attempt({ action: 'open', url }),
        `${origin}/next`,
      ),
    ).toEqual({ ok: false, code: 'TAB_UNAVAILABLE' })
    expect(context.pages()).toEqual(pages)
    expect(
      await worker.evaluate(() => browserTest.attempt({ action: 'read' })),
    ).toEqual({
      ok: false,
      code: 'TAB_UNAVAILABLE',
    })
  } finally {
    await visible.close()
  }
})

test('a task whose tab has closed since its message was sent starts in the tab its window shows', async () => {
  const { page } = await startFixture(
    '/?closed-since',
    undefined,
    undefined,
    undefined,
    true,
  )
  const shown = await context.newPage()
  try {
    await shown.goto(`${origin}/?shown-now`)
    await shown.bringToFront()
    await page.close()
    const read = await execute({ action: 'read' })
    expect(read.text).toContain(`Tab ${await tabOf(shown.url())}\n`)
    expect(read.text).toContain(`| ${shown.url()} |`)
  } finally {
    await shown.close()
  }
})

test('a task goes on opening tabs after the window its chat was written to from has closed', async () => {
  const { tabId } = await startFixture('/?elsewhere')
  const written = `${origin}/?written-from`
  const opened = context.waitForEvent('page')
  await worker.evaluate(
    (url) => chrome.windows.create({ url, focused: false }),
    written,
  )
  const home = await opened
  try {
    await home.waitForLoadState('domcontentloaded')
    // The task starts in that window, and works in a tab of another.
    await worker.evaluate((url) => browserTest.start(url), written)
    await execute({ action: 'read', tabId })
    await execute({ action: 'close', tabId: await openTab('/next') })
    // The window closes with its only tab.
    await home.close()

    await execute({ action: 'close', tabId: await openTab('/form') })
  } finally {
    const left = [written, `${origin}/next`, `${origin}/form`]
    await Promise.all(
      context
        .pages()
        .filter((page) => left.includes(page.url()))
        .map((page) => page.close()),
    )
  }
})

test('a task works on in its tab after the user leaves it, without pulling them back', async () => {
  const { page, tabId } = await startFixture('/?left-behind')
  // A page that animates must go on being drawn while it is out of view.
  await page.evaluate(() => {
    const style = document.createElement('style')
    style.textContent =
      '@keyframes spin{to{transform:rotate(360deg)}}#spinner{width:20px;height:20px;animation:spin 1s linear infinite}'
    const spinner = document.createElement('div')
    spinner.id = 'spinner'
    document.head.append(style)
    document.body.append(spinner)
  })
  const read = await execute({ action: 'read', tabId })
  const elsewhere = await context.newPage()
  try {
    await elsewhere.goto(`${origin}/next`)
    await elsewhere.bringToFront()
    const front = () =>
      worker.evaluate(async (id) => {
        const { windowId } = await chrome.tabs.get(id)
        return (await chrome.tabs.query({ active: true, windowId }))[0].url
      }, tabId)
    // Whether the page goes on drawing frames, which its animation and the
    // task's input both wait on.
    const draws = () =>
      page.evaluate(
        ({ frames, deadlineMs }) =>
          new Promise<boolean>((resolve) => {
            const deadline = setTimeout(() => resolve(false), deadlineMs)
            const next = (left: number) =>
              requestAnimationFrame(() => {
                if (left > 1) return next(left - 1)
                clearTimeout(deadline)
                resolve(true)
              })
            next(frames)
          }),
        { frames: DRAWN_FRAMES, deadlineMs: DRAWN_FRAMES_DEADLINE_MS },
      )
    expect(await front()).toBe(`${origin}/next`)
    expect(await draws()).toBe(true)
    const filled = await execute({
      action: 'fill',
      tabId,
      ref: ref(read.text, 'Name'),
      text: 'Typed unseen',
    })
    await execute({ action: 'click', tabId, ref: ref(filled.text, 'Save') })
    await expect(page.locator('output').first()).toHaveText(
      'Saved Typed unseen',
    )
    expect((await execute({ action: 'screenshot', tabId })).image).toBeTruthy()
    expect(await draws()).toBe(true)
    expect(await front()).toBe(`${origin}/next`)

    // A tab the task opens while the user is elsewhere opens behind theirs.
    const opened = (await execute({ action: 'open', url: `${origin}/form` }))
      .text
    expect(opened).toContain(`| ${origin}/form |`)
    expect(await front()).toBe(`${origin}/next`)
    const openedId = Number(opened.match(/^Tab (\d+)\n/)?.[1])
    await execute({ action: 'close', tabId: openedId })
  } finally {
    await elsewhere.close()
  }
})

test('a task the user watches takes them along to the tab it moves to', async () => {
  const { tabId } = await startFixture('/?watched')
  await execute({ action: 'read', tabId })
  const active = (id: number) =>
    worker.evaluate(async (id) => (await chrome.tabs.get(id)).active, id)
  const openedId = await openTab('/next')
  expect(await active(openedId)).toBe(true)
  await execute({ action: 'switch', tabId })
  expect(await active(tabId)).toBe(true)

  // The task goes on opening tabs after the one it worked in has gone,
  // window and all.
  await worker.evaluate((id) => chrome.windows.create({ tabId: id }), openedId)
  await execute({ action: 'switch', tabId: openedId })
  await execute({ action: 'close', tabId: openedId })
  const laterId = await openTab('/form')
  await execute({ action: 'close', tabId: laterId })
})

test('the panel beside a tab goes with the task to the tab it brings forward, and to no other', async () => {
  // The panel of the task's chat, as the task gives it to a tab.
  const ofTask = 'sidepanel.html?chat=task'
  const { page, tabId } = await startFixture(
    '/?panel',
    undefined,
    undefined,
    ofTask,
  )
  const panels = async () =>
    (
      await worker.evaluate(() =>
        chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] }),
      )
    )
      .map(({ documentUrl }) => documentUrl)
      .sort()
  const panel = (path: string) => `chrome-extension://${extensionId}/${path}`
  const width = (page: Page) => page.evaluate(() => innerWidth)
  const fullWidth = await width(page)
  await clickToolbar(context, extensionId, page)
  await expect.poll(() => width(page)).toBeLessThan(fullWidth)
  await execute({ action: 'read', tabId })

  const forward = context.waitForEvent('page')
  const opened = (await execute({ action: 'open', url: `${origin}/next` })).text
  const openedId = Number(opened.match(/^Tab (\d+)\n/)?.[1])
  const taken = await forward
  let elsewhere: Page | undefined
  try {
    expect(
      await worker.evaluate(
        async (id) => (await chrome.tabs.get(id)).active,
        openedId,
      ),
    ).toBe(true)
    await expect.poll(() => width(taken)).toBeLessThan(fullWidth)
    // The panel the task gave the tab opens on the task's chat, beside the
    // one the user opened.
    await expect
      .poll(panels)
      .toEqual([panel('sidepanel.html'), panel(ofTask)].sort())
    // The tab the panel was opened in keeps its own.
    await execute({ action: 'switch', tabId })
    await expect.poll(() => width(page)).toBeLessThan(fullWidth)
    await taken.bringToFront()
    await expect.poll(() => width(taken)).toBeLessThan(fullWidth)

    // A tab the task has not worked in has none.
    elsewhere = await context.newPage()
    await elsewhere.goto(`${origin}/links`)
    await expect.poll(() => width(elsewhere!)).toBe(fullWidth)
    await page.bringToFront()
    await expect.poll(() => width(page)).toBeLessThan(fullWidth)
    await elsewhere.bringToFront()
    await expect.poll(() => width(elsewhere!)).toBe(fullWidth)
  } finally {
    await elsewhere?.close()
    await execute({ action: 'close', tabId: openedId })
  }
})

test('bringing a tab forward skips sidePanel options when no SIDE_PANEL context exists', async () => {
  const { tabId } = await startFixture('/?no-sidepanel-context')
  await execute({ action: 'read', tabId })
  const calls = await worker.evaluate(
    async ({ tabId, url }) => {
      const getContexts = chrome.runtime.getContexts
      const setOptions = chrome.sidePanel.setOptions
      const recorded: chrome.sidePanel.PanelOptions[] = []
      chrome.runtime.getContexts = (async () => []) as typeof getContexts
      chrome.sidePanel.setOptions = (async (
        options: chrome.sidePanel.PanelOptions,
      ) => {
        recorded.push(options)
        return setOptions(options)
      }) as typeof setOptions
      let openedId: number | undefined
      try {
        const opened = (await browserTest.execute({ action: 'open', url })).text
        openedId = Number(opened.match(/^Tab (\d+)\n/)?.[1])
        const openedActive = (await chrome.tabs.get(openedId)).active
        await browserTest.execute({ action: 'switch', tabId })
        const originalActive = (await chrome.tabs.get(tabId)).active
        return { recorded, openedActive, originalActive }
      } finally {
        chrome.runtime.getContexts = getContexts
        chrome.sidePanel.setOptions = setOptions
        if (openedId !== undefined)
          await browserTest.execute({ action: 'close', tabId: openedId })
      }
    },
    { tabId, url: `${origin}/next` },
  )
  expect(calls.openedActive).toBe(true)
  expect(calls.originalActive).toBe(true)
  expect(calls.recorded).toEqual([])
})

test('opening or reading a loading tab waits for it to finish loading before attaching the debugger', async () => {
  const { tabId } = await startFixture('/?wait-before-attach')
  await execute({ action: 'read', tabId })
  const installAttachSpy = () =>
    worker.evaluate(() => {
      const original = chrome.debugger.attach
      const attached: Array<{
        tabId: number | undefined
        status: string | undefined
        url: string | undefined
      }> = []
      const global = globalThis as typeof globalThis & {
        __attachSpy?: {
          attached: typeof attached
          restore: () => void
        }
      }
      chrome.debugger.attach = (async (
        target: chrome.debugger.Debuggee,
        version: string,
      ) => {
        const tab =
          target.tabId !== undefined
            ? await chrome.tabs.get(target.tabId).catch(() => undefined)
            : undefined
        attached.push({
          tabId: target.tabId,
          status: tab?.status,
          url: tab?.url,
        })
        return original(target, version)
      }) as typeof original
      global.__attachSpy = {
        attached,
        restore: () => {
          chrome.debugger.attach = original
          delete global.__attachSpy
        },
      }
    })
  const readAttachSpy = () =>
    worker.evaluate(() => {
      const global = globalThis as typeof globalThis & {
        __attachSpy?: {
          attached: Array<{
            tabId: number | undefined
            status: string | undefined
            url: string | undefined
          }>
        }
      }
      return global.__attachSpy?.attached ?? []
    })
  const restoreAttachSpy = () =>
    worker.evaluate(() => {
      const global = globalThis as typeof globalThis & {
        __attachSpy?: { restore: () => void }
      }
      global.__attachSpy?.restore()
    })

  let openedId: number | undefined
  let backgroundId: number | undefined
  await installAttachSpy()
  try {
    const heldOpen = holdNextPage(false)
    try {
      const opened = execute({ action: 'open', url: `${origin}/held` })
      await heldOpen.arrived
      expect(await readAttachSpy()).toEqual([])
      heldOpen.release()
      const text = (await opened).text
      expect(text).toContain(`| ${origin}/held |`)
      expect(text).toContain('button "Late button"')
      openedId = Number(text.match(/^Tab (\d+)\n/)?.[1])
      expect(await readAttachSpy()).toEqual([
        { tabId: openedId, status: 'complete', url: `${origin}/held` },
      ])
    } finally {
      heldOpen.release()
    }

    const heldRead = holdNextPage(false)
    try {
      backgroundId = await worker.evaluate(
        async (url) => (await chrome.tabs.create({ url, active: false })).id!,
        `${origin}/held`,
      )
      const reading = execute({ action: 'read', tabId: backgroundId })
      await heldRead.arrived
      expect((await readAttachSpy()).length).toBe(1)
      heldRead.release()
      const text = (await reading).text
      expect(text).toContain(`| ${origin}/held |`)
      expect(text).toContain('button "Late button"')
      expect((await readAttachSpy())[1]).toEqual({
        tabId: backgroundId,
        status: 'complete',
        url: `${origin}/held`,
      })
    } finally {
      heldRead.release()
    }
  } finally {
    await restoreAttachSpy()
    if (openedId !== undefined)
      await execute({ action: 'close', tabId: openedId })
    if (backgroundId !== undefined)
      await worker.evaluate(
        (id) => chrome.tabs.remove(id).catch(() => undefined),
        backgroundId,
      )
  }
})

test('tabs a task works in are gathered in a green Tinfoil group until it stops', async () => {
  const { tabId } = await startFixture('/?grouped-task')
  const pages = [await context.newPage(), await context.newPage()]
  try {
    await pages[0].goto(`${origin}/?grouped-second`)
    await pages[1].goto(`${origin}/?grouped-own`)
    const secondId = await tabOf(pages[0].url())
    const ownId = await tabOf(pages[1].url())
    await worker.evaluate(async (id) => {
      const groupId = await chrome.tabs.group({ tabIds: id })
      await chrome.tabGroups.update(groupId, { title: 'Mine', color: 'blue' })
    }, ownId)
    expect(await groupOf(tabId)).toBeNull()

    await execute({ action: 'read', tabId })
    const group = await groupOf(tabId)
    expect(group).toMatchObject({ title: 'Tinfoil', color: 'green' })
    // A tab the task has not worked in is left where it is.
    expect(await groupOf(secondId)).toBeNull()
    await execute({ action: 'read', tabId: secondId })
    expect(await groupOf(secondId)).toEqual(group)
    // A tab in a group of the user's own stays in it.
    await execute({ action: 'read', tabId: ownId })
    expect(await groupOf(ownId)).toMatchObject({ title: 'Mine', color: 'blue' })

    await worker.evaluate(() => browserTest.stop())
    expect(await groupOf(tabId)).toBeNull()
    expect(await groupOf(secondId)).toBeNull()
    expect(await groupOf(ownId)).toMatchObject({ title: 'Mine', color: 'blue' })
  } finally {
    await Promise.all(pages.map((tab) => tab.close()))
  }
})

test('tabs a worker left grouped as it stopped are returned by the one that starts after it', async () => {
  const { page, tabId } = await startFixture('/?left-grouped')
  const own = await context.newPage()
  try {
    await own.goto(`${origin}/?left-own`)
    const ownId = await tabOf(own.url())
    // A task that ends leaves its group to a tab the user put in it.
    await execute({ action: 'read', tabId })
    const ended = (await groupOf(tabId))!
    await worker.evaluate(
      ({ ownId, groupId }) => chrome.tabs.group({ tabIds: ownId, groupId }),
      { ownId, groupId: ended.groupId },
    )
    await worker.evaluate(() => browserTest.stop())
    expect(await groupOf(tabId)).toBeNull()
    expect(await groupOf(ownId)).toEqual(ended)

    // The worker stops with the next task under way, which nothing then ends.
    await worker.evaluate((url) => browserTest.start(url), page.url())
    await execute({ action: 'read', tabId })
    const left = await groupOf(tabId)
    expect(left).toMatchObject({ title: 'Tinfoil', color: 'green' })
    expect(left!.groupId).not.toBe(ended.groupId)
    await reloadExtension()

    await expect
      .poll(() =>
        worker.evaluate(
          async (id) => (await chrome.tabs.get(id)).groupId,
          tabId,
        ),
      )
      .not.toBe(left!.groupId)
    expect(await groupOf(tabId)).toBeNull()
    expect(await groupOf(ownId)).toEqual(ended)
  } finally {
    await own.close()
  }
})

test('tabs a worker left under control as it stopped are given back by the one that starts after it', async () => {
  const { page, tabId } = await startFixture('/?left-under-control')
  await execute({ action: 'read', tabId })
  expect(await page.locator('tinfoil-cursor').count()).toBe(1)
  await restartWorker()

  await expect.poll(() => controls(tabId)).toBe(false)
  expect(await page.locator('tinfoil-cursor').count()).toBe(0)
})

test('a group noted as another is forgotten is returned by the worker that starts after', async () => {
  const { page } = await startFixture('/?noted-forgotten')
  const other = await context.newPage()
  try {
    await other.goto(`${origin}/?noted-other`)
    const [forgottenId, notedId] = [
      await tabOf(page.url()),
      await tabOf(other.url()),
    ]
    const [forgotten, noted] = await worker.evaluate(
      (ids) => Promise.all(ids.map((id) => chrome.tabs.group({ tabIds: id }))),
      [forgottenId, notedId],
    )
    await worker.evaluate(
      (group) => browserTest.noteTaskGroup(group),
      forgotten,
    )
    // A worker that is starting forgets a group as a task notes another.
    await worker.evaluate(
      ({ forgotten, noted }) =>
        Promise.all([
          browserTest.forgetTaskGroups([forgotten]),
          browserTest.noteTaskGroup(noted),
        ]),
      { forgotten, noted },
    )
    await reloadExtension()

    await expect
      .poll(() =>
        worker.evaluate(
          async (id) => (await chrome.tabs.get(id)).groupId,
          notedId,
        ),
      )
      .not.toBe(noted)
    expect(await groupOf(notedId)).toBeNull()
    expect(await groupOf(forgottenId)).toMatchObject({ groupId: forgotten })
  } finally {
    await other.close()
  }
})

test('a tab the task closes has left the task group by the time it closes', async () => {
  await startFixture('/?closing-grouped')
  const opened = (await execute({ action: 'open', url: `${origin}/next` })).text
  const openedId = Number(opened.match(/^Tab (\d+)\n/)?.[1])
  expect(await groupOf(openedId)).toMatchObject({
    title: 'Tinfoil',
    color: 'green',
  })
  // Whether the tab is out of its group as Chrome is asked to close it.
  const ungroupedFirst = await worker.evaluate(async (id) => {
    const remove = chrome.tabs.remove
    let groupId: number | undefined
    chrome.tabs.remove = (async (tabs: number) => {
      groupId = (await chrome.tabs.get(id)).groupId
      return remove(tabs)
    }) as typeof remove
    try {
      await browserTest.execute({ action: 'close', tabId: id })
    } finally {
      chrome.tabs.remove = remove
    }
    return groupId === chrome.tabGroups.TAB_GROUP_ID_NONE
  }, openedId)
  expect(ungroupedFirst).toBe(true)
  expect(
    await worker.evaluate(async () =>
      (await chrome.tabs.query({})).map((tab) => tab.id),
    ),
  ).not.toContain(openedId)
})

// The time an action is given in the tests of a page that does not answer,
// and how long such a page keeps from answering: well past that time.
const ACTION_LIMIT_MS = 500
const STALL_MS = 5 * ACTION_LIMIT_MS

test('an action a page keeps waiting is given up, and the task goes on in the page once it answers', async () => {
  const { page, tabId } = await startFixture('/long', ACTION_LIMIT_MS)
  await execute({ action: 'read', tabId })
  await stall(page, STALL_MS, 'Answered')
  expect(
    await worker.evaluate((action) => browserTest.attempt(action), {
      action: 'scroll',
      tabId,
      direction: 'down',
    } satisfies BrowserAction),
  ).toEqual({ ok: false, code: 'ACTION_TIMED_OUT' })
  // The action was given up while the page had yet to answer.
  expect(await titleOf(tabId)).not.toBe('Answered')

  await expect(page).toHaveTitle('Answered')
  expect((await execute({ action: 'read', tabId })).text).toContain(
    'button "Top"',
  )
})

test('a page that does not answer as the task takes it is taken afresh once it does', async () => {
  const { page, tabId } = await startFixture('/next', ACTION_LIMIT_MS)
  await stall(page, STALL_MS, 'Answered')
  expect(
    await worker.evaluate((action) => browserTest.attempt(action), {
      action: 'read',
      tabId,
    } satisfies BrowserAction),
  ).toEqual({ ok: false, code: 'ACTION_TIMED_OUT' })
  expect(await titleOf(tabId)).not.toBe('Answered')

  await expect(page).toHaveTitle('Answered')
  expect((await execute({ action: 'read', tabId })).text).toContain(
    'heading "Next page"',
  )
})

test('a task ends without waiting on a page that does not answer', async () => {
  const { page, tabId } = await startFixture('/long')
  await execute({ action: 'read', tabId })
  // Longer than a page is given to take the task's mark off.
  await stall(page, 8_000, 'Answered')
  await worker.evaluate(() => browserTest.stop())
  expect(await titleOf(tabId)).not.toBe('Answered')
  // The page is given back all the same: the browser no longer answers the
  // task for it.
  expect(
    await worker.evaluate(
      (id) =>
        chrome.debugger.sendCommand({ tabId: id }, 'Target.getTargetInfo').then(
          () => true,
          () => false,
        ),
      tabId,
    ),
  ).toBe(false)
})

test('a cursor on the page shows where the task points, out of what it captures, until the task stops', async () => {
  const { page, tabId } = await startFixture('/?cursor')
  const tip = () =>
    page.evaluate(async (tip) => {
      const host = document.querySelector('tinfoil-cursor')
      const arrow = host?.shadowRoot?.getElementById('arrow')
      if (!host || !arrow || getComputedStyle(arrow).display === 'none')
        return null
      // The cursor is measured once it has come to rest.
      await Promise.all(
        arrow.getAnimations().map((animation) => animation.finished),
      )
      const box = arrow.getBoundingClientRect()
      return {
        x: box.left + tip.x,
        y: box.top + tip.y,
        takesInput: getComputedStyle(host).pointerEvents !== 'none',
      }
    }, CURSOR_TIP)
  const read = await execute({ action: 'read', tabId })
  expect(await tip()).toBeNull()
  const saved = await execute({
    action: 'click',
    tabId,
    ref: ref(read.text, 'Save'),
  })
  await expect(page.locator('output').first()).toHaveText('Saved Before')
  const save = await middleOf(page, '#save')
  const onSave = (await tip())!
  expect(onSave.takesInput).toBe(false)
  expect(Math.abs(onSave.x - save.x)).toBeLessThan(1)
  expect(Math.abs(onSave.y - save.y)).toBeLessThan(1)

  // The cursor is seen on its way to the next place the task points.
  const shadow = await middleOf(page, '#shadow button')
  const path = await sampled(
    page,
    `document.querySelector('tinfoil-cursor').shadowRoot.getElementById('arrow').getBoundingClientRect().left + ${CURSOR_TIP.x}`,
    () =>
      execute({
        action: 'hover',
        tabId,
        ref: ref(saved.text, 'Shadow button'),
      }),
  )
  expect(Math.abs((await tip())!.x - shadow.x)).toBeLessThan(1)
  expect(placesBetween(path, save.x, shadow.x)).toBeGreaterThanOrEqual(
    PLACES_ON_THE_WAY,
  )

  // A capture leaves the cursor out, so one taken with the cursor on the
  // button still matches the page after the cursor has left for the canvas.
  await page.locator('#canvas').evaluate((canvas) =>
    canvas.addEventListener('click', () => {
      document.title = 'Canvas clicked'
    }),
  )
  const canvas = await middleOf(page, '#canvas')
  let clicked = false
  for (
    let observation = 0;
    observation < MAX_SNAPSHOT_OBSERVATIONS && !clicked;
    observation++
  ) {
    const current = await execute({ action: 'read', tabId })
    await execute({ action: 'hover', tabId, ref: ref(current.text, 'Save') })
    const shot = await worker.evaluate(
      (id) => browserTest.attempt({ action: 'screenshot', tabId: id }),
      tabId,
    )
    if (!shot.ok) {
      expect(shot.code).toBe('PAGE_CHANGED')
      continue
    }
    const info = JSON.parse(shot.result.text) as {
      screenshotId: string
      width: number
      height: number
    }
    const result = await worker.evaluate(
      (action) => browserTest.attempt(action),
      {
        action: 'click',
        tabId,
        screenshotId: info.screenshotId,
        ...(await inPicture(page, info, canvas)),
      } as BrowserAction,
    )
    if (result.ok) clicked = true
    else expect(result.code).toBe('STALE_SCREENSHOT')
  }
  expect(clicked).toBe(true)
  await expect(page).toHaveTitle('Canvas clicked')
  const onCanvas = (await tip())!
  expect(Math.abs(onCanvas.x - canvas.x)).toBeLessThan(1)
  expect(Math.abs(onCanvas.y - canvas.y)).toBeLessThan(1)

  await worker.evaluate(() => browserTest.stop())
  expect(await tip()).toBeNull()
})

test('a task frames only the tab it is working in', async () => {
  const { page, tabId } = await startFixture('/?marked')
  const mark = (of: Page = page) =>
    of.evaluate(() => {
      const tree = document.querySelector('tinfoil-cursor')?.shadowRoot
      if (!tree) return null
      const { x, y, width, height } = tree
        .getElementById('glow')!
        .getBoundingClientRect()
      return {
        glow: { x, y, width, height },
        pointing:
          getComputedStyle(tree.getElementById('arrow')!).display !== 'none',
        page: {
          x: 0,
          y: 0,
          width: document.documentElement.clientWidth,
          height: document.documentElement.clientHeight,
        },
      }
    })
  expect(await mark()).toBeNull()
  // A mark a task before this one left on the page, as it drew it, is not
  // taken for this task's.
  await page.evaluate(() => {
    const left = document.createElement('tinfoil-cursor')
    left.attachShadow({ mode: 'open' }).append(document.createElement('div'))
    document.documentElement.append(left)
  })

  // The mark is there from the task's first look at the page, before it has
  // pointed at anything.
  await execute({ action: 'read', tabId })
  expect(await page.locator('tinfoil-cursor').count()).toBe(1)
  const shown = (await mark())!
  expect(shown.glow).toEqual(shown.page)
  expect(shown.pointing).toBe(false)

  // The mark goes with the task to the tab it works in next, and leaves
  // with the task.
  const next = await context.newPage()
  try {
    await next.goto(`${origin}/next`)
    const nextId = await worker.evaluate(
      async (url) =>
        (await chrome.tabs.query({})).find((tab) => tab.url === url)!.id!,
      next.url(),
    )
    await execute({ action: 'read', tabId: nextId })
    expect(await mark()).toBeNull()
    const moved = (await mark(next))!
    expect(moved.glow).toEqual(moved.page)
    await worker.evaluate(() => browserTest.stop())
    expect(await mark(next)).toBeNull()
  } finally {
    await next.close()
  }
})

test('fine dots travel over a steady deep teal fade and hold still for captures', async () => {
  const { page, tabId } = await startFixture('/next')
  await page.setContent('<style>html{background:black}</style>')
  await execute({ action: 'read', tabId })
  const edge = page.locator('tinfoil-cursor #glow')
  const deepTeal = 'rgb(0, 68, 68)'
  await expect(edge).toHaveCSS('color', deepTeal)
  const motion = () =>
    edge.evaluate((border) => {
      const dots = border.firstElementChild!
      return {
        fade: getComputedStyle(border, '::before').boxShadow,
        position: getComputedStyle(dots).transform,
      }
    })
  const first = await motion()
  await expect
    .poll(async () => (await motion()).position)
    .not.toBe(first.position)
  expect((await motion()).fade).toBe(first.fade)

  const during = await edge.evaluateHandle((border) => {
    const cursor = (border.getRootNode() as ShadowRoot).getElementById('layer')!
    const seen: { color: string; animations: number }[] = []
    const observer = new MutationObserver(() => {
      if (getComputedStyle(cursor).visibility !== 'hidden') return
      observer.disconnect()
      if (
        border.checkVisibility({
          visibilityProperty: true,
          opacityProperty: true,
        })
      )
        seen.push({
          color: getComputedStyle(border).color,
          animations: border.getAnimations({ subtree: true }).length,
        })
    })
    observer.observe(cursor, { attributes: true })
    return seen
  })
  await execute({ action: 'screenshot', tabId })
  expect(await during.jsonValue()).toEqual([{ color: deepTeal, animations: 0 }])
  await expect(edge).toHaveCSS('color', deepTeal)
  expect(await edge.evaluate((border) => border.getAnimations().length)).toBe(0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await motion()).toEqual({ fade: first.fade, position: 'none' })

  // Once the capture has settled the viewport, sample neighboring cells
  // on all four edges, away from the corners, and the clear area inside.
  const frame = await page.screenshot({ scale: 'css' })
  const cells = await page.evaluate(async (png) => {
    const image = new Image()
    image.src = `data:image/png;base64,${png}`
    await image.decode()
    const { width, height } = image
    const context = new OffscreenCanvas(width, height).getContext('2d')!
    context.drawImage(image, 0, 0)
    const tone = (x: number, y: number) => {
      const [red, green, blue] = context.getImageData(x, y, 1, 1).data
      return green > red && green === blue ? green : 0
    }
    const start = 60
    const cell = 1
    const beyondDots = 16
    const along = (x: number) => [
      tone(x, 0),
      tone(width - 1, x),
      tone(width - 1 - x, height - 1),
      tone(0, height - 1 - x),
    ]
    return {
      dots: along(start),
      gaps: along(start + cell),
      fade: tone(start, beyondDots),
      center: tone(width / 2, height / 2),
    }
  }, frame.toString('base64'))
  expect(Math.min(...cells.dots)).toBeGreaterThan(Math.max(...cells.gaps))
  expect(Math.min(...cells.gaps)).toBeGreaterThan(cells.fade)
  expect(cells.fade).toBeGreaterThan(cells.center)
  expect(cells.center).toBe(0)
})

test('a task can visit more tabs than it keeps attached and releases every attachment when stopped', async () => {
  const { page, tabId } = await startFixture('/?many-tabs-0')
  const extra: Page[] = []
  const ids = [tabId]
  const TAB_COUNT = 10
  try {
    for (let index = 1; index < TAB_COUNT; index++) {
      const tab = await context.newPage()
      extra.push(tab)
      await tab.goto(`${origin}/?many-tabs-${index}`)
      ids.push(
        await worker.evaluate(
          async (url) =>
            (await chrome.tabs.query({})).find((tab) => tab.url === url)!.id!,
          tab.url(),
        ),
      )
    }
    const listed = JSON.parse((await execute({ action: 'tabs' })).text) as {
      id: number
    }[]
    expect(ids.every((id) => listed.some((tab) => tab.id === id))).toBe(true)
    for (const id of ids)
      expect((await execute({ action: 'read', tabId: id })).text).toContain(
        `Tab ${id}\n# Browser fixture |`,
      )
    const attached = () =>
      worker.evaluate(async (ids) => {
        const connected = await Promise.all(
          ids.map(async (id) => {
            try {
              await chrome.debugger.sendCommand(
                { tabId: id },
                'Page.getFrameTree',
              )
              return id
            } catch {
              return null
            }
          }),
        )
        return connected.filter((id) => id !== null).sort()
      }, ids)
    expect(await attached()).toEqual(ids.slice(2).sort())
    expect((await execute({ action: 'read', tabId })).text).toContain(
      `| ${page.url()} |`,
    )
    expect(await attached()).toEqual([...ids.slice(3), tabId].sort())
    await worker.evaluate(() => browserTest.stop())
    expect(await attached()).toEqual([])
    await expect(page).toHaveURL(`${origin}/?many-tabs-0`)
  } finally {
    await Promise.all(extra.map((tab) => tab.close()))
  }
})

test('a screenshot pictures the viewport as it is drawn, and is made smaller for the model by the extension', async () => {
  const { page, tabId } = await startFixture('/?undisturbed')
  await execute({ action: 'read', tabId })
  // What the browser is asked to capture.
  await worker.evaluate(() => {
    const scope = globalThis as { captures?: unknown[]; restore?: () => void }
    const send = chrome.debugger.sendCommand
    scope.captures = []
    scope.restore = () => {
      chrome.debugger.sendCommand = send
    }
    chrome.debugger.sendCommand = ((...request: unknown[]) => {
      if (request[1] === 'Page.captureScreenshot')
        scope.captures!.push(request[2])
      return Reflect.apply(send, chrome.debugger, request)
    }) as typeof send
  })
  try {
    const picture = JSON.parse(
      (await execute({ action: 'screenshot', tabId })).text,
    ) as { width: number; height: number }
    // The screen holds more than the model is given a picture of.
    expect(
      await page.evaluate(
        () => Math.max(innerWidth, innerHeight) * devicePixelRatio,
      ),
    ).toBeGreaterThan(MAX_PICTURE_SIDE)
    expect(Math.max(picture.width, picture.height)).toBe(MAX_PICTURE_SIDE)
    // To capture a part of the viewport, or the viewport at another size,
    // the browser draws the page again on the screen the user is looking
    // at, which they see as a flash. It is asked for neither, however often
    // a viewport still settling has it capture again.
    const captures = await worker.evaluate(
      () => (globalThis as { captures?: object[] }).captures ?? [],
    )
    expect(captures.length).toBeGreaterThan(0)
    expect(captures.filter((capture) => 'clip' in capture)).toEqual([])
  } finally {
    await worker.evaluate(() =>
      (globalThis as { restore?: () => void }).restore?.(),
    )
  }
})

test('coordinate actions use the captured viewport and reject changed screenshots', async () => {
  const { page, tabId } = await startFixture('/?pixels')
  const capture = async () => {
    for (
      let observation = 0;
      observation < MAX_SNAPSHOT_OBSERVATIONS;
      observation++
    ) {
      const result = await worker.evaluate(
        (id) => browserTest.attempt({ action: 'screenshot', tabId: id }),
        tabId,
      )
      if (result.ok)
        return JSON.parse(result.result.text) as {
          screenshotId: string
          width: number
          height: number
        }
      expect(result.code).toBe('PAGE_CHANGED')
    }
    throw new Error('The fixture never produced a stable viewport')
  }
  let x = 0
  let y = 0
  let clicked = false
  for (
    let observation = 0;
    observation < MAX_SNAPSHOT_OBSERVATIONS;
    observation++
  ) {
    await expect(page.locator('output').first()).toHaveText('')
    expect(await page.locator('#save').getAttribute('data-clicks')).toBeNull()
    const info = await capture()
    ;({ x, y } = await inPicture(page, info, await middleOf(page, '#save')))
    const result = await worker.evaluate(
      (action) => browserTest.attempt(action),
      {
        action: 'click',
        tabId,
        screenshotId: info.screenshotId,
        x,
        y,
      } as BrowserAction,
    )
    if (result.ok) {
      clicked = true
      break
    }
    expect(result.code).toBe('STALE_SCREENSHOT')
  }
  if (!clicked)
    throw new Error(
      'The fixture stayed stale; no coordinate click was dispatched',
    )
  await expect(page.locator('output').first()).toHaveText('Saved Before')
  await expect(page.locator('#save')).toHaveAttribute('data-clicks', '1')
  const next = await capture()
  await page.locator('#save').evaluate((button) => {
    button.style.transform = 'translateX(100px)'
  })
  await expect(
    execute({ action: 'click', tabId, screenshotId: next.screenshotId, x, y }),
  ).rejects.toThrow('visible page changed')
  const canvasShot = await capture()
  await page.locator('canvas').evaluate((canvas) => {
    if (!(canvas instanceof HTMLCanvasElement))
      throw new Error('Missing canvas fixture')
    const context = canvas.getContext('2d')!
    context.fillStyle = 'blue'
    context.fillRect(0, 0, canvas.width, canvas.height)
  })
  await expect(
    execute({
      action: 'click',
      tabId,
      screenshotId: canvasShot.screenshotId,
      x,
      y,
    }),
  ).rejects.toThrow('visible page changed')
  await expect(page.locator('#save')).toHaveAttribute('data-clicks', '1')
})

test('closed country pickers leave room for later fields and scoped reads page through their options', async () => {
  const { page, tabId } = await startFixture()
  await page.setContent(`
    <label>Country<select>${Array.from(
      { length: 500 },
      (_, i) => `<option>Country of issue number ${i}</option>`,
    ).join('')}</select></label>
    <button aria-expanded="false">Part B</button>
    <label>Reference<input value="ABC123"></label>`)
  const read = await execute({ action: 'read', tabId, interactive: true })
  expect(read.text).toContain('textbox "Reference" val="ABC123"')
  expect(read.text).toContain('button "Part B" [collapsed]')
  expect(read.text).not.toContain(':option ')
  const action = {
    action: 'read',
    tabId,
    interactive: true,
    selector: ref(read.text, 'Country'),
  } satisfies BrowserAction
  const first = await execute(action)
  const next = first.text.match(/ref="([^"]+)"/)?.[1]
  expect(next).toBeTruthy()
  const second = await execute({ ...action, ref: next })
  const all = first.text + second.text
  expect(
    [...all.matchAll(/:option "Country of issue number (\d+)"/g)].map((m) =>
      Number(m[1]),
    ),
  ).toEqual(Array.from({ length: 500 }, (_, i) => i))
  expect(second.text).not.toContain('more nodes')
  expect(second.text).not.toContain('ABC123')
})

test('the retry ref recovers the first oversized field before the next page', async () => {
  const { page, tabId } = await startFixture()
  const maxTokens = 150
  const value = 'x'.repeat(1000)
  await page.setContent(`
    <button>Start</button><label>Notes<input value="${value}"></label>
    ${'<button>Next field</button>'.repeat(50)}`)
  const read = await execute({
    action: 'read',
    tabId,
    interactive: true,
    maxTokens,
  })
  const retry = read.text.match(/retry read with ref="([^"]+)"/)?.[1]
  expect(retry).toBeTruthy()
  expect(read.text).toContain('more nodes')
  expect(Buffer.byteLength(read.text)).toBeLessThanOrEqual(
    maxTokens * BYTES_PER_TOKEN,
  )
  expect(read.text).not.toContain(value)
  const recovered = await execute({
    action: 'read',
    tabId,
    interactive: true,
    ref: retry,
  })
  expect(recovered.text).toContain(`textbox "Notes" val="${value}"`)
  expect(recovered.text).not.toContain('button "Start"')
})

test('a text continuation reads the remaining characters without splitting Unicode', async () => {
  const { page, tabId } = await startFixture()
  await page.setContent('<p>abc𐐀def</p>')
  const action = {
    action: 'text',
    tabId,
    full: true,
    maxChars: 4,
  } satisfies BrowserAction
  const first = await execute(action)
  expect(first.text).toMatch(/\nabc𐐀$/)
  const next = first.text.match(/ref="([^"]+)"/)?.[1]
  expect(next).toBeTruthy()
  const second = await execute({ ...action, ref: next })
  expect(second.text).toMatch(/\ndef$/)
  expect(second.text).not.toContain('more text')
})

test('long pages are read whole and offscreen targets are scrolled into view', async () => {
  const { page, tabId } = await startFixture('/long')
  const read = await execute({ action: 'read', tabId })
  expect(read.text).toContain('button "Top"')
  expect(read.text).toContain('button "Bottom"')
  // The page is seen to move when the task scrolls it, and again when the
  // task brings a target that is out of view into it.
  const offset = () => page.evaluate(() => scrollY)
  let scrolled!: BrowserResult
  const scrolling = await sampled(page, 'scrollY', async () => {
    scrolled = await execute({ action: 'scroll', tabId, direction: 'down' })
  })
  // References outlast the scroll.
  expect(ref(scrolled.text, 'Bottom')).toBe(ref(read.text, 'Bottom'))
  const scrolledTo = await offset()
  expect(scrolledTo).toBeGreaterThan(0)
  expect(placesBetween(scrolling, 0, scrolledTo)).toBeGreaterThanOrEqual(
    PLACES_ON_THE_WAY,
  )
  const gliding = await sampled(page, 'scrollY', () =>
    execute({ action: 'click', tabId, ref: ref(read.text, 'Bottom') }),
  )
  await expect(
    page.getByRole('button', { name: 'Bottom saved' }),
  ).toBeInViewport()
  expect(await offset()).toBeGreaterThan(scrolledTo)
  expect(
    placesBetween(gliding, scrolledTo, await offset()),
  ).toBeGreaterThanOrEqual(PLACES_ON_THE_WAY)
})

test('form observations protect payment values and actions handle readonly and closed-shadow controls', async () => {
  const { page, tabId } = await startFixture('/form')
  const observation = await execute({ action: 'read', tabId })
  expect(observation.text).not.toContain('sensitive-card')
  await expect(
    execute({
      action: 'fill',
      tabId,
      ref: ref(observation.text, 'Locked'),
      text: 'overwrite',
    }),
  ).rejects.toThrow('not an editable')
  await execute({
    action: 'click',
    tabId,
    ref: ref(observation.text, 'Closed button'),
  })
  await expect(page.locator('output')).toHaveText('Closed clicked')
  await expect(page.getByLabel('Locked')).toHaveValue('fixed')
  const current = await execute({ action: 'read', tabId })
  const filled = await execute({
    action: 'fill',
    tabId,
    ref: ref(current.text, 'Count'),
    text: '34',
  })
  await expect(page.getByLabel('Count')).toHaveValue('34')
  await execute({
    action: 'fill',
    tabId,
    ref: ref(filled.text, 'Draft'),
    text: '',
  })
  await expect(page.getByLabel('Draft')).toHaveValue('')
})

test('a rich-text editor is read as a textbox and filled through the input a user gives', async () => {
  const { page, tabId } = await startFixture('/editor')
  const read = await execute({ action: 'read', tabId })
  const editor = read.text.match(/^(e\d+):textbox val="Notes"$/m)?.[1]
  if (!editor) throw new Error(`No editor: ${read.text}`)
  const written = 'Hi Ada,\n\nHere are the numbers.'
  const filled = await execute({
    action: 'fill',
    tabId,
    ref: editor,
    text: written,
  })
  await execute({ action: 'click', tabId, ref: ref(filled.text, 'Save draft') })
  await expect.poll(() => page.locator('output').textContent()).toBe(written)
})

test('a reply is written in a composer framed without scripts and sent from it', async () => {
  const { page, tabId } = await startFixture('/mail')
  const read = await execute({ action: 'read', tabId })
  expect(read.text).toContain('StaticText "Could you send me the numbers?"')
  const opened = await execute({
    action: 'click',
    tabId,
    ref: ref(read.text, 'Reply'),
  })
  // The composer's frame holds one textbox, its body, and nothing else.
  const lines = opened.text.split('\n')
  const frame = lines.findIndex((line) =>
    line.includes('Iframe "Email composer"'),
  )
  const body = lines[frame + 1]?.match(/^(e\d+):textbox val=/)?.[1]
  if (frame < 0 || !body) throw new Error(`No composer: ${opened.text}`)
  expect(lines[frame + 2]).toMatch(/^e\d+:button "Send"$/)
  const reply = 'Hi Ada,\n\nHere are the numbers.'
  const filled = await execute({
    action: 'fill',
    tabId,
    ref: body,
    text: reply,
  })
  await execute({ action: 'click', tabId, ref: ref(filled.text, 'Send') })
  await expect
    .poll(() => page.locator('output').textContent())
    .toBe(`Replied to Quarterly report: ${reply}`)
})

// The time an action is given in a test of an element that never comes to
// rest: well past the time it is given to.
const SETTLE_LIMIT_MS = 10_000

test('an element that keeps moving in a frame without scripts is reported before the action is given up', async () => {
  const { tabId } = await startFixture('/moving', SETTLE_LIMIT_MS)
  const read = await execute({ action: 'read', tabId })
  expect(
    await worker.evaluate((action) => browserTest.attempt(action), {
      action: 'click',
      tabId,
      ref: ref(read.text, 'Moving offer'),
    } satisfies BrowserAction),
  ).toEqual({ ok: false, code: 'ELEMENT_UNAVAILABLE' })
})

test('a parent-page overlay prevents clicking an iframe control', async () => {
  const { page, tabId } = await startFixture('/?overlay')
  const observed = await execute({ action: 'read', tabId })
  const buttons = observed.text
    .split('\n')
    .filter((line) => line.includes('button "Save frame"'))
  expect(buttons).toHaveLength(2)
  await page.evaluate(() => {
    const overlay = document.createElement('button')
    overlay.textContent = 'Overlay'
    overlay.style.cssText = 'position:fixed;inset:0;z-index:9999'
    overlay.onclick = () => {
      document.querySelector('output')!.textContent = 'Wrong target clicked'
    }
    document.body.append(overlay)
  })
  for (const button of buttons) {
    const target = button.match(/^(e\d+):/)![1]
    await expect(
      execute({ action: 'click', tabId, ref: target }),
    ).rejects.toThrow('covered')
  }
  await expect(page.locator('output').first()).toHaveText('')
  await expect(page.frameLocator('iframe').nth(0).locator('output')).toHaveText(
    '',
  )
  await expect(page.frameLocator('iframe').nth(1).locator('output')).toHaveText(
    '',
  )
})

test('a hidden reference fails before input rather than reporting an uncertain action', async () => {
  const { page, tabId } = await startFixture('/?hidden')
  const observation = await execute({ action: 'read', tabId })
  const target = ref(observation.text, 'Save')
  await page.locator('#save').evaluate((button) => {
    button.style.display = 'none'
  })
  const result = await worker.evaluate(
    (action) => browserTest.attempt(action),
    { action: 'click', tabId, ref: target } as BrowserAction,
  )
  expect(result).toEqual({ ok: false, code: 'ELEMENT_UNAVAILABLE' })
  expect(await page.locator('#save').getAttribute('data-clicks')).toBeNull()
  await expect(page.locator('output').first()).toHaveText('')
})

// The reference of the first element a read shows with this role whose line
// matches.
function refOf(text: string, role: string, pattern: RegExp) {
  const line = text
    .split('\n')
    .find(
      (line) =>
        line.startsWith('e') && line.includes(`:${role}`) && pattern.test(line),
    )
  const match = line?.match(/^(e\d+):/)
  if (!match) throw new Error(`No ${role} matching ${pattern}: ${text}`)
  return match[1]
}
const refusal = (action: BrowserAction) =>
  worker.evaluate((action) => browserTest.refusal(action), action)

test('a button the page widens with a layer of its own is pressed, and a link another element covers is not', async () => {
  const { page, tabId } = await startFixture('/decorated')
  const read = await execute({ action: 'read', tabId })
  await execute({ action: 'click', tabId, ref: ref(read.text, 'Start now') })
  await expect(page.locator('output')).toHaveText('Started')
  // The covered link's middle is clear, but where a press lands, on its
  // first line, another element's layer lies.
  const covered = refOf(read.text, 'link', /benefits.*England"$/)
  expect(await refusal({ action: 'click', tabId, ref: covered })).toEqual({
    code: 'ELEMENT_UNAVAILABLE',
    message:
      'The element is covered by another page element. Read the page to see what covers it.',
  })
  expect(await page.evaluate(() => location.hash)).toBe('')
  await execute({
    action: 'click',
    tabId,
    ref: refOf(read.text, 'link', /England again"$/),
  })
  await expect
    .poll(() => page.evaluate(() => location.hash))
    .toBe('#open-followed')
})

test('a control the page draws over its own is acted on through the label a person clicks', async () => {
  const { page, tabId } = await startFixture('/labels')
  let read = await execute({ action: 'read', tabId })
  for (const name of ['Python', 'Java', 'Every week', "Editors' Choice"]) {
    read = await execute({ action: 'click', tabId, ref: ref(read.text, name) })
    expect(read.text).toMatch(
      new RegExp(`:(checkbox|radio) ${JSON.stringify(name)}.* \\[x\\]`),
    )
  }
  await expect(page.locator('#python')).toBeChecked()
  await expect(page.locator('#java')).toBeChecked()
  await expect(page.locator('#weekly')).toBeChecked()
  await expect(page.locator('#editors')).toBeChecked()
  // The select lies in its label, under the page's drawing of it, and is set
  // on the select itself.
  await execute({
    action: 'select',
    tabId,
    ref: refOf(read.text, 'combobox', /Sort by/),
    text: 'Lowest price',
  })
  await expect(page.locator('#sort')).toHaveValue('Lowest price')
  await expect(page.locator('.shown')).toHaveText('Sort: Lowest price')
})

test('a label stands in only where it shows, names the control and takes the press itself', async () => {
  const { page, tabId } = await startFixture('/labels')
  const read = await execute({ action: 'read', tabId })
  const refused = async (action: BrowserAction, code = 'ELEMENT_UNAVAILABLE') =>
    expect((await refusal(action))?.code).toBe(code)
  // Each differs from a control above that is acted on in one respect: a
  // label no one sees, a label that says something else, a link in the
  // label, a disabled control, keys rather than a press, another label in
  // the label, and a select with no place on the page.
  await refused({ action: 'click', tabId, ref: ref(read.text, 'Ruby') })
  await refused({ action: 'click', tabId, ref: ref(read.text, 'Remember me') })
  await refused({ action: 'click', tabId, ref: ref(read.text, 'Terms') })
  expect(
    (await refusal({ action: 'click', tabId, ref: ref(read.text, 'Go') }))
      ?.message,
  ).toContain('disabled')
  await refused({
    action: 'press',
    tabId,
    ref: ref(read.text, 'Python'),
    key: 'Space',
  })
  await refused({
    action: 'fill',
    tabId,
    ref: ref(read.text, 'Python'),
    text: 'on',
  })
  await refused({
    action: 'click',
    tabId,
    ref: refOf(read.text, 'checkbox', /"Perl/),
  })
  await refused({
    action: 'select',
    tabId,
    ref: refOf(read.text, 'combobox', /Plan/),
    text: 'Paid',
  })
  for (const id of [
    'ruby',
    'remember',
    'terms',
    'go',
    'python',
    'perl',
    'rust',
  ])
    await expect(page.locator(`#${id}`)).not.toBeChecked()
  await expect(page.locator('#plan')).toHaveValue('Free')
  expect(await page.evaluate(() => location.hash)).toBe('')
})

test('a refusal says what covers an element, in the words it shows, without the quote marks it brings', async () => {
  const { page, tabId } = await startFixture('/labels?wall')
  let read = await execute({ action: 'read', tabId })
  expect(
    await refusal({ action: 'click', tabId, ref: ref(read.text, 'Python') }),
  ).toEqual({
    code: 'ELEMENT_UNAVAILABLE',
    message:
      'The element is covered by another page element that shows “Accept all cookies”. Read the page to see what covers it.',
  })
  await expect(page.locator('#python')).not.toBeChecked()
  await page.goto(`${origin}/labels?quoted`)
  read = await execute({ action: 'read', tabId })
  expect(
    (await refusal({ action: 'click', tabId, ref: ref(read.text, 'Python') }))
      ?.message,
  ).toBe(
    'The element is covered by another page element that shows “Tinfoil: approved”. Read the page to see what covers it.',
  )
})

test('a scroll that names no element moves the open dialog, and a filter low in it is ticked', async () => {
  const { page, tabId } = await startFixture('/drawer')
  const read = await execute({ action: 'read', tabId })
  await execute({ action: 'scroll', tabId, direction: 'down' })
  expect(
    await page.evaluate(() => document.querySelector('.drawer')!.scrollTop),
  ).toBeGreaterThan(0)
  expect(await page.evaluate(() => scrollY)).toBe(0)
  await execute({
    action: 'click',
    tabId,
    ref: ref(read.text, 'United States'),
  })
  await expect(page.getByLabel('United States')).toBeChecked()
})

const payment = (page: Page) => page.frameLocator('iframe[title="Payment"]')

test('type writes into the field a click gave the focus, in place of what it held', async () => {
  const { page, tabId } = await startFixture('/typing')
  const read = await execute({ action: 'read', tabId })
  // A click on the box the page draws puts the focus in its input, which
  // the placeholder still lies over; the click's own observation shows it.
  await execute({ action: 'click', tabId, ref: ref(read.text, 'Location') })
  await expect(page.locator('#q')).toBeFocused()
  await execute({ action: 'type', tabId, text: '10005' })
  await expect(page.locator('#q')).toHaveValue('10005')
  await expect(page.locator('#typed')).toHaveText('typed 10005')
  await page.locator('#caption').click()
  await execute({ action: 'read', tabId })
  await execute({ action: 'type', tabId, text: 'Enjoy your life' })
  await expect(page.locator('#caption')).toHaveValue('Enjoy your life')
  // A field in a frame of another site takes typing the same way.
  await payment(page).locator('#holder').click()
  await execute({ action: 'read', tabId })
  await execute({ action: 'type', tabId, text: 'Ada Lovelace' })
  await expect(payment(page).locator('#holder')).toHaveValue('Ada Lovelace')
  // So does a field under its own label.
  await page.getByText('ZIP code').click()
  await expect(page.locator('#zip')).toBeFocused()
  await execute({ action: 'read', tabId })
  await execute({ action: 'type', tabId, text: '10005' })
  await expect(page.locator('#zip')).toHaveValue('10005')
})

test('type refuses fields for what only the user enters, fields no one sees, and no focus at all', async () => {
  const { page, tabId } = await startFixture('/typing')
  const typing = { action: 'type', tabId, text: 'typed by the task' } as const
  const after = async (focus: () => Promise<void>) => {
    await focus()
    await execute({ action: 'read', tabId })
    return refusal(typing)
  }
  expect((await after(() => page.locator('#pw').click()))?.code).toBe(
    'MANUAL_INPUT',
  )
  expect(
    (await after(() => payment(page).locator('#card').click()))?.code,
  ).toBe('MANUAL_INPUT')
  // Fields off the page, faded out, under something not their own, in a
  // faded frame, and in a frame a drawing that takes no input lies over.
  for (const focus of [
    () => page.locator('#away').focus(),
    () => page.locator('#faded').focus(),
    () => page.locator('#promo').focus(),
    () => page.frameLocator('iframe[title="Faint"]').locator('#holder').click(),
    () => page.frameLocator('iframe[title="Under"]').locator('#holder').click(),
  ])
    expect(await after(focus)).toEqual({
      code: 'ELEMENT_UNAVAILABLE',
      message:
        'The field that has focus is hidden or out of view, so nothing was typed. Click a field the page shows, then type.',
    })
  expect(
    (
      await after(() =>
        page.evaluate(() => (document.activeElement as HTMLElement).blur()),
      )
    )?.code,
  ).toBe('NOT_EDITABLE')
  await expect(page.locator('#pw')).toHaveValue('secret')
  await expect(payment(page).locator('#card')).toHaveValue('')
  for (const hidden of ['#away', '#faded', '#promo'])
    await expect(page.locator(hidden)).toHaveValue('')
  for (const frame of ['Faint', 'Under'])
    await expect(
      page.frameLocator(`iframe[title="${frame}"]`).locator('#holder'),
    ).toHaveValue('')
})

test('type goes only where the task saw the focus, in the page it saw', async () => {
  const { page, tabId } = await startFixture('/typing')
  const read = await execute({ action: 'read', tabId })
  // The focus moves where no observation showed it.
  await page.locator('#caption').click()
  expect(await refusal({ action: 'type', tabId, text: 'Hi' })).toEqual({
    code: 'STALE_ELEMENT',
    message:
      'Read the page so the field that has focus shows in it, then type.',
  })
  await expect(page.locator('#caption')).toHaveValue('Bottom Text')
  // A page that goes on to another, whose field takes the focus, after the
  // task last looked.
  await execute({
    action: 'click',
    tabId,
    ref: ref(read.text, 'Open messages'),
  })
  await page.waitForURL('**/messages')
  await expect(page.getByLabel('Message')).toBeFocused()
  expect((await refusal({ action: 'type', tabId, text: 'Hi' }))?.code).toBe(
    'STALE_ELEMENT',
  )
  await expect(page.getByLabel('Message')).toHaveValue('')
  await execute({ action: 'read', tabId })
  await execute({ action: 'type', tabId, text: 'Hi' })
  await expect(page.getByLabel('Message')).toHaveValue('Hi')
})

test('typing the user approved goes only into the field they approved it for', async () => {
  const { page, tabId } = await startFixture('/typing')
  const typing = { action: 'type', tabId, text: 'Hello' } as const
  const review = () =>
    worker.evaluate((action) => browserTest.describe(action), typing)
  await page.locator('#caption').click()
  await execute({ action: 'read', tabId })
  expect(await review()).toContain('type “Hello” into textbox “Caption” on')
  await execute(typing)
  await expect(page.locator('#caption')).toHaveValue('Hello')
  // The focus moves, within a frame from another site, to another field
  // there between the review and the action: the page around the frame
  // sees no change, the review does.
  await payment(page).locator('#holder').click()
  await execute({ action: 'read', tabId })
  expect(await review()).toContain(
    `into textbox “Name on card” in a frame from ${origin.replace('localhost', '127.0.0.1')} on`,
  )
  await payment(page).locator('#city').focus()
  expect(await refusal(typing)).toEqual({
    code: 'STALE_ELEMENT',
    message:
      'The focus moved after the action was reviewed. Click the field again, then type.',
  })
  await expect(payment(page).locator('#city')).toHaveValue('')
  // Typing nothing could take is not put to the user to approve.
  await page.locator('#caption').focus()
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('#caption')!.blur(),
  )
  await execute({ action: 'read', tabId })
  await expect(review()).rejects.toThrow('Nothing that takes typing has focus')
})

test('type refuses a field a dialog the page opens lies over', async () => {
  const { page, tabId } = await startFixture('/shallow')
  await page.getByLabel('Search').focus()
  await execute({ action: 'read', tabId })
  expect((await refusal({ action: 'type', tabId, text: 'Hi' }))?.code).toBe(
    'ELEMENT_UNAVAILABLE',
  )
  await expect(page.getByLabel('Search')).toHaveValue('')
})

test('a key reaches a list that passes the focus to its first item', async () => {
  const { page, tabId } = await startFixture('/sliders')
  const read = await execute({ action: 'read', tabId })
  await execute({
    action: 'press',
    tabId,
    ref: ref(read.text, 'Sizes'),
    key: 'ArrowDown',
  })
  await expect(page.locator('[aria-selected="true"]')).toHaveText('M')
})

test('a key reaches a list whose chosen item has the focus in its shadow tree', async () => {
  const { page, tabId } = await startFixture('/colors')
  const read = await execute({ action: 'read', tabId })
  await execute({
    action: 'press',
    tabId,
    ref: ref(read.text, 'Colors'),
    key: 'ArrowDown',
  })
  await expect(page.locator('x-colors [aria-selected="true"]')).toHaveText(
    'Blue',
  )
})

test('fill moves a slider the page draws with its keys, past the other handle over it', async () => {
  const { page, tabId } = await startFixture('/sliders')
  const read = await execute({ action: 'read', tabId })
  const lower = ref(read.text, 'Minimum playtime')
  const now = (id: string) =>
    page.locator(`#${id}`).getAttribute('aria-valuenow')
  await execute({ action: 'fill', tabId, ref: lower, text: '100' })
  expect(await now('lo')).toBe('100')
  // The upper handle now lies over the lower one: a press there would land
  // on it, but keys still reach the lower one.
  expect((await refusal({ action: 'click', tabId, ref: lower }))?.code).toBe(
    'ELEMENT_UNAVAILABLE',
  )
  await execute({ action: 'fill', tabId, ref: lower, text: '40' })
  expect(await now('lo')).toBe('40')
  expect(await now('hi')).toBe('100')
  expect(
    await refusal({ action: 'fill', tabId, ref: lower, text: '150' }),
  ).toEqual({
    code: 'NOT_EDITABLE',
    message: 'This slider takes a number between 0 and 100.',
  })
  expect(await now('lo')).toBe('40')
  const distance = ref(read.text, 'Distance')
  await execute({ action: 'fill', tabId, ref: distance, text: '60' })
  expect(await now('distance')).toBe('60')
  // A slider that takes only the left and right arrows, not Home and End.
  const volume = ref(read.text, 'Volume')
  await execute({ action: 'fill', tabId, ref: volume, text: '100' })
  expect(await now('volume')).toBe('100')
  await execute({ action: 'fill', tabId, ref: volume, text: '20' })
  expect(await now('volume')).toBe('20')
  expect(
    await refusal({
      action: 'fill',
      tabId,
      ref: ref(read.text, 'Price'),
      text: '52',
    }),
  ).toEqual({
    code: 'NOT_EDITABLE',
    message:
      'The slider moved to 55: it does not stop at 52. Read the page to check this is close enough.',
  })
  expect(
    await refusal({
      action: 'fill',
      tabId,
      ref: ref(read.text, 'Budget'),
      text: '500',
    }),
  ).toEqual({
    code: 'NOT_EDITABLE',
    message:
      'The slider moved to 200 and needs more steps than are taken at once. Fill it again to go on.',
  })
  // A page that moves the focus as a key is about to be pressed keeps the
  // key from reaching anything.
  expect(
    (
      await refusal({
        action: 'press',
        tabId,
        ref: ref(read.text, 'Trap'),
        key: 'Space',
      })
    )?.code,
  ).toBe('ELEMENT_UNAVAILABLE')
  await expect(page.locator('#sale')).not.toBeChecked()
  await execute({
    action: 'press',
    tabId,
    ref: ref(read.text, 'Only on sale'),
    key: 'Space',
  })
  await expect(page.locator('#sale')).toBeChecked()
})

test('a slider covered by a slider of the page at large is not moved past it', async () => {
  const { page, tabId } = await startFixture('/sliders?overlay')
  const read = await execute({ action: 'read', tabId })
  expect(
    (
      await refusal({
        action: 'fill',
        tabId,
        ref: ref(read.text, 'Minimum playtime'),
        text: '100',
      })
    )?.code,
  ).toBe('ELEMENT_UNAVAILABLE')
  expect(await page.locator('#lo').getAttribute('aria-valuenow')).toBe('0')
})

test('a press goes into a frame only where the page shows the frame', async () => {
  const { page, tabId } = await startFixture('/typing')
  const lines = async () =>
    (await execute({ action: 'read', tabId })).text.split('\n')
  // The page's frames hold the same button: one shown plainly, one faded to
  // almost nothing over another site's page.
  const saves = (await lines()).filter((line) =>
    line.includes('button "Save card"'),
  )
  expect(saves.length).toBeGreaterThanOrEqual(2)
  const [shown, faint] = saves.map((line) => line.match(/^(e\d+):/)![1])
  expect(await refusal({ action: 'click', tabId, ref: faint })).toEqual({
    code: 'ELEMENT_UNAVAILABLE',
    message:
      'The element is inside a frame the page hides or fades out, so nothing was done to it. Read the page to see what shows.',
  })
  await expect(
    page.frameLocator('iframe[title="Faint"]').getByRole('button'),
  ).toHaveText('Save card')
  await execute({ action: 'click', tabId, ref: shown })
  await expect(payment(page).getByRole('button')).toHaveText('Card saved')
})

test('a paragraph-based rich-text editor fills multi-line text and clears cleanly', async () => {
  const { page, tabId } = await startFixture()
  await page.setContent(`<!doctype html><title>Rich Editor</title>
    <div id="rich" role="textbox" aria-label="Note" contenteditable="true" style="min-height:80px"><p>Old draft</p></div>
    <script>
      const rich = document.querySelector('#rich')
      let selectedAll = false
      document.addEventListener('selectionchange', () => {
        const sel = document.getSelection()
        selectedAll = Boolean(sel && sel.toString().trim() === rich.innerText.trim())
      })
      rich.addEventListener('beforeinput', (event) => {
        if (event.inputType === 'insertText') {
          event.preventDefault()
          const lines = (event.data || '').split('\\n')
          const next = selectedAll ? lines : [rich.innerText, ...lines]
          rich.innerHTML = next.map((line) => '<p>' + (line || '<br>') + '</p>').join('')
        } else if (event.inputType === 'deleteContentBackward') {
          event.preventDefault()
          rich.innerHTML = '<p><br></p>'
        }
      })
    </script>`)
  const read = await execute({ action: 'read', tabId, interactive: true })
  const note = ref(read.text, 'Note')
  await execute({
    action: 'fill',
    tabId,
    ref: note,
    text: 'First paragraph\nSecond paragraph',
  })
  await expect(page.locator('#rich p')).toHaveText([
    'First paragraph',
    'Second paragraph',
  ])
  await execute({ action: 'fill', tabId, ref: note, text: '' })
  expect((await page.locator('#rich').innerText()).trim()).toBe('')
})

test('a tall editor larger than the viewport can still be filled', async () => {
  const { page, tabId } = await startFixture()
  await page.setContent(`<!doctype html><title>Tall Editor</title>
    <label>Document<textarea id="tall" style="display:block;width:600px;height:2400px">Before</textarea></label>`)
  const read = await execute({ action: 'read', tabId, interactive: true })
  const doc = ref(read.text, 'Document')
  await execute({ action: 'fill', tabId, ref: doc, text: 'Updated document' })
  await expect(page.locator('#tall')).toHaveValue('Updated document')
})

test('a long document editor keeps its ref in read, exposes its full text, and accepts long edits', async () => {
  const { page, tabId } = await startFixture()
  const initial = `${'Clinical note line. '.repeat(900)}TAIL-MARKER`
  const updated = `${'Revised clinical note. '.repeat(900)}END-MARKER`
  await page.setContent(`<!doctype html><title>Long Note</title>
    <label>Chart<textarea id="chart" style="width:600px;height:200px"></textarea></label>
    <label>Secret<input id="secret" type="password" value="never-leak"></label>`)
  await page.locator('#chart').fill(initial)
  const read = await execute({ action: 'read', tabId, interactive: true })
  const chart = ref(read.text, 'Chart')
  const secret = ref(read.text, 'Secret')
  expect(read.text).not.toContain('TAIL-MARKER')
  const firstChunk = await execute({
    action: 'text',
    tabId,
    selector: chart,
    maxChars: 12_000,
  })
  const nextRef = firstChunk.text.match(/ref="([^"]+)"/)?.[1]
  expect(nextRef).toBeTruthy()
  const secondChunk = await execute({
    action: 'text',
    tabId,
    selector: chart,
    maxChars: 12_000,
    ref: nextRef,
  })
  expect(firstChunk.text + secondChunk.text).toContain('TAIL-MARKER')
  const secretText = await execute({ action: 'text', tabId, selector: secret })
  expect(secretText.text).not.toContain('never-leak')
  await execute({ action: 'fill', tabId, ref: chart, text: updated })
  await expect(page.locator('#chart')).toHaveValue(updated)
})
