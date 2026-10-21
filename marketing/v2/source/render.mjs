// node render.mjs stills        → marketing/v2/frames/<scene>.png (one per scene, at 60% of it)
// node render.mjs at <s> [<s>…] → marketing/v2/frames/t<s>.png (spot checks at given seconds)
// node render.mjs record        → marketing/v2/medq-video.mp4, medq-music.wav, medq-narration-mix.wav
import { writeFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { launch } from './cdp.mjs'
const HERE = dirname(fileURLToPath(import.meta.url)), V2 = join(HERE, '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// Chrome is run from the Windows temp folder: it does not like profiles or pages on \wsl.localhost paths.
const PAGE = join(tmpdir(), 'medq-video.html'); copyFileSync(join(HERE, 'video.html'), PAGE)
const page = await launch({ port: 9452, profile: join(tmpdir(), 'medq-render'), headless: true })
try {
  await page.send('Page.enable')
  await page.send('Page.navigate', { url: pathToFileURL(PAGE).href }); await sleep(3000)
  const info = await page.evaluate('ready()'); console.log('ready', { total: info.total, frames: info.frames, figtree: info.figtree, icons: info.icons })
  if (!info.figtree || !info.icons) throw new Error('fonts did not load')
  const pull = async (name) => { const n = await page.evaluate(`window.${name}.length`); let s = ''; for (let i = 0; i < n; i += 4e6) s += await page.evaluate(`window.${name}.slice(${i}, ${i + 4e6})`); return Buffer.from(s, 'base64') }
  const still = async (t, file) => {
    await page.evaluate(`drawAt(${t}); 1`); await sleep(150)
    const { data } = await page.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(V2, 'frames', file), Buffer.from(data, 'base64')); console.log('still', file, t.toFixed(2))
  }
  const mode = process.argv[2]
  if (mode === 'stills' || mode === 'at') {
    mkdirSync(join(V2, 'frames'), { recursive: true })
    if (mode === 'stills') for (const s of info.scenes) await still(s.start + (s.end - s.start) * .6, `${s.id}.png`)
    else for (const t of process.argv.slice(3).map(Number)) await still(t, `t${t}.png`)
  } else if (mode === 'record') {
    console.log('encoded', await page.evaluate('encodeMp4()'))
    writeFileSync(join(V2, 'medq-video.mp4'), await pull('__vid'))
    writeFileSync(join(V2, 'medq-music.wav'), await pull('__wav'))
    writeFileSync(join(V2, 'medq-narration-mix.wav'), await pull('__mix'))
  } else throw new Error('usage: node render.mjs stills | at <seconds…> | record')
} finally { await page.close() }
