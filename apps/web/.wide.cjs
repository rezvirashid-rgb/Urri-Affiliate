const { chromium } = require('playwright')
;(async () => {
  const b = await chromium.launch(), page = await (await b.newContext({ viewport: { width: 1024, height: 900 } })).newPage()
  await page.goto('http://localhost:3200/login'); await page.getByLabel('Email').fill('lumen@demo.test'); await page.getByLabel('Password').fill('demo-password-1'); await page.getByRole('button', { name: 'Sign in' }).click(); await page.waitForURL('**/partner**')
  await page.goto('http://localhost:3200/partner/customers', { waitUntil: 'networkidle' })
  const links = await page.locator('a[href^="/partner/accounts/"]').evaluateAll((a) => a.map((x) => x.getAttribute('href')))
  console.log('accounts', links.length)
  for (const l of links.slice(0, 12)) {
    await page.goto('http://localhost:3200' + l, { waitUntil: 'networkidle' })
    const w = await page.evaluate(() => document.documentElement.scrollWidth)
    if (w > 1024) { console.log(l, w, await page.evaluate(() => [...document.querySelectorAll('.page *')].filter((e) => e.getBoundingClientRect().right > 1025).slice(0, 8).map((e) => { const up = []; for (let n = e; n && !n.classList.contains('page'); n = n.parentElement) up.push(n.tagName + (n.className ? '.' + n.className : '') + ':' + Math.round(n.getBoundingClientRect().width) + '>' + Math.round(n.getBoundingClientRect().right)); return up.join(' < ') }).join('\n'))); break }
  }
  await b.close()
})()
