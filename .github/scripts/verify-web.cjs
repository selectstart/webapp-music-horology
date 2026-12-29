// Local Chrome smoke test. No sign-in, public URLs, credentials or production writes.
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require('playwright-core')
const dictionary = path.dirname(require.resolve('dictionary-en'))
const spell = require('nspell')(...['aff','dic'].map(ext => fs.readFileSync(path.join(dictionary, 'index.' + ext))))
const origin = 'http://127.0.0.1:8765'
const report = line => {
  console.log(line)
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + '\n\n')
}
function review(message) {
  console.log('::warning::' + message)
  report('Review — ' + message)
}
async function inspect(browser, width, height) {
  const phone = width < 600
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: phone,
    reducedMotion: phone ? 'reduce' : 'no-preference', serviceWorkers: 'block' })
  try {
    const page = await ctx.newPage()
    const failures = new Set()
    const blocked = new Set()
    await ctx.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue()
      blocked.add(url.origin)
      return route.abort()
    })
    page.on('pageerror', error => failures.add(error.name))
    page.on('response', response => {
      const url = new URL(response.url())
      if (url.origin === origin && response.status() >= 400 && !url.pathname.startsWith('/_vercel/'))
        failures.add('HTTP ' + response.status() + ' ' + url.pathname)
    })
    const metrics = []
    for (let i = 0; i < (phone ? 1 : 3); i++) {
      const response = await (i ? page.reload() : page.goto(origin + '/' + (process.argv[2] || '')))
      if (!response?.ok()) throw Error('Entry page did not load')
      await page.waitForTimeout(1200)
      const sample = await page.evaluate(() => ({
        load: Math.round(performance.getEntriesByType('navigation')[0].loadEventEnd),
        heap: performance.memory?.usedJSHeapSize,
        nodes: document.querySelectorAll('*').length,
        overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
        content: document.body.innerText.trim().length || document.querySelector('canvas,svg,img,video,iframe') !== null
      }))
      if (!sample.content) throw Error('Empty page at ' + width + 'px')
      metrics.push(sample)
    }
    const last = metrics.at(-1)
    report('### Chrome at ' + width + ' × ' + height + (phone ? ' · touch emulation, reduced motion' : ' · initial load and two reloads'))
    report(metrics.map(m => m.load + ' ms load, ' + (m.heap ? (m.heap / 1048576).toFixed(1) + ' MiB JS heap' : 'heap unavailable') + ', ' + m.nodes + ' elements').join(' → '))
    if (last.overflow > 1) review('Horizontal overflow of ' + last.overflow + ' px at ' + width + ' px')
    if (blocked.size) report('External origins excluded from this check: ' + blocked.size)
    await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') })
    const audit = await page.evaluate(async () => {
      const result = await axe.run({ runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa'] } })
      return { rules: result.violations.map(v => [v.id, v.nodes.length]), incomplete: result.incomplete.length }
    })
    report('axe · ' + audit.rules.length + ' rules with findings, ' + audit.incomplete + ' needing assessment')
    for (const [id, count] of audit.rules) review(width + ' px · ' + id.replace(/[^a-z0-9-]/gi,'') + ' · ' + count + ' affected nodes')
    const copy = await page.evaluate(() => [document.title, document.body.innerText,
      ...Array.from(document.querySelectorAll('[alt],[aria-label],[placeholder]'), el =>
        el.getAttribute('alt') || el.getAttribute('aria-label') || el.getAttribute('placeholder'))].join(' ').slice(0,60000))
    const words = copy.toLowerCase().match(/\b[a-z]{4,28}\b/g) || []
    const candidates = [...new Set(words)].slice(0,2500).filter(word => !spell.correct(word))
    if (candidates.length) review('Possible English spelling issues or project terms · ' + candidates.slice(0,12).join(', '))
    if (/\b(the|a|to|and|of|your|is|in)\s+\1\b|lorem ipsum|insert (title|text) here/i.test(copy))
      review('Check repeated words or placeholder copy')
    await page.keyboard.press('Tab')
    if (!(await page.evaluate(() => document.activeElement !== document.body))) review('Check initial keyboard focus manually')
    if (failures.size) {
      for (const f of [...failures].slice(0,10)) report('Page error · ' + f.replace(/[^a-z0-9./ -]/gi, '').slice(0,120))
      throw Error('Unexpected runtime or local resource errors')
    }
  } finally { await ctx.close() }
}
async function main() {
  const browser = await chromium.launch({ channel:'chrome', args:['--enable-unsafe-swiftshader','--enable-precise-memory-info'] })
  try {
    for (const dims of [[1440,900],[390,844]]) {
      try { await inspect(browser, ...dims) }
      catch (error) { console.error(error); process.exitCode = 1 }
    }
    report('Review accessibility findings, actual keyboard and screen reader use, writing, visual quality and sustained memory use before release. Lab samples cannot establish conformance or a memory leak.')
  } finally { await browser.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
