// node build.mjs  →  video.html (template + timeline + screens + voice + music, all inlined)
import { readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { timeline } from './timeline.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const V2 = join(HERE, '..')
const ROOT = join(V2, '..', '..')
const timings = JSON.parse(readFileSync(join(V2, 'audio', 'timings.json')))
const tl = timeline(timings)
const lines = JSON.parse(readFileSync(join(HERE, 'lines.json'), 'utf8'))
const shots = {}
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg' }
const walk = (d) => readdirSync(d).forEach((f) => {
  const p = join(d, f), ext = f.slice(f.lastIndexOf('.'))
  if (statSync(p).isDirectory()) walk(p)
  else if (MIME[ext]) shots[relative(join(V2, 'shots'), p).replace(/\\/g, '/').slice(0, -ext.length)] = `data:${MIME[ext]};base64,` + readFileSync(p).toString('base64')
})
walk(join(V2, 'shots'))
const voice = Object.fromEntries(timings.map((x) => [x.id, readFileSync(join(V2, 'audio', x.file)).toString('base64')]))
// Function replacers: the inlined data contains '$' sequences that a replacement string would mangle.
const html = readFileSync(join(HERE, 'template.html'), 'utf8')
  .replace('__TL__', () => JSON.stringify(tl)).replace('__TIMINGS__', () => JSON.stringify(timings))
  .replace('__LINES__', () => JSON.stringify(lines))
  .replace('__SHOTS__', () => JSON.stringify(shots)).replace('__TARGETS__', () => readFileSync(join(V2, 'shots', 'targets.json'), 'utf8'))
  .replace('__VOICE__', () => JSON.stringify(voice))
  .replace('__LOGO__', () => JSON.stringify('data:image/png;base64,' + readFileSync(join(ROOT, 'frontend', 'public', 'medq-logo.png')).toString('base64')))
  .replace('__MUSIC__', () => readFileSync(join(HERE, 'music.js'), 'utf8'))
writeFileSync(join(HERE, 'video.html'), html)
console.log('video.html', (html.length / 1e6).toFixed(1), 'MB,', Object.keys(shots).length, 'states, total', tl.total.toFixed(1), 's')
