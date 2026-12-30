// Plays a whole game with four simulated phones. Needs `npm run dev:backend` and `npm run dev`, or pass a site address.
// node tests/play.e2e.mjs [site] [screenshot folder] [circle]   (draws the play area unless "circle" is given)
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'

const site = process.argv[2] ?? 'http://localhost:5199/', shots = process.argv[3] ?? 'shots', circle = process.argv[4] === 'circle'
mkdirSync(shots, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const run = Date.now().toString(36) + Math.random().toString(36).slice(2, 6), started = Date.now(), problems = []
const step = (m) => console.log(`${((Date.now() - started) / 1000).toFixed(1)}s ${m}`)
const north = (m) => ({ latitude: 32.0853 + m / 111195, longitude: 34.7818, accuracy: 6 })
const phones = await Promise.all(['Noa', 'Amit', 'Dana', 'Yoav'].map(async (name, i) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, geolocation: north(i * 40), permissions: ['geolocation'], hasTouch: true, isMobile: true })
  const page = await ctx.newPage(); page.setDefaultTimeout(/localhost/.test(site) ? 10000 : 30000)
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && !/ERR_FAILED/.test(m.text()) && problems.push(`${name}: ${m.text()}`))
  return { name, ctx, page, shot: (n) => page.screenshot({ path: `${shots}/${n}.png` }) }
}))
const [host, ...friends] = phones
const signUp = async (p) => {
  const f = p.page.getByRole('button', { name: 'Create an account' }); if (await f.count()) await f.click()
  await p.page.getByLabel('Nickname').fill(p.name)
  await p.page.getByLabel('Email').fill(`${p.name.toLowerCase()}-${run}@example.com`)
  await p.page.getByLabel('Password').fill(`play-${run}-${p.name}`)
  await p.page.getByRole('button', { name: 'Create account', exact: true }).click()
}
const remove = async (p) => {
  await p.page.goto(`${site}#/account`, { timeout: 90000 }); await p.page.getByRole('button', { name: 'Delete my account' }).click()
  await p.page.getByRole('button', { name: 'Delete account', exact: true }).click(); await p.page.getByRole('button', { name: 'Log in' }).waitFor()
}
// One phone never gets the street map: the zone must still show.
await friends[2].page.route(/openfreemap/, (r) => r.abort())
const slide = async (label, times, key = 'ArrowLeft') => { const s = host.page.getByRole('slider', { name: label }); await s.focus(); for (let i = 0; i < times; i++) await s.press(key) }
try {
  await host.page.goto(site, { timeout: 90000 }); await host.page.getByRole('button', { name: 'Log in' }).waitFor(); await host.shot('1-login')
  await signUp(host)
  await host.page.getByRole('button', { name: 'Create a game' }).click()
  await host.page.getByLabel('Game name').fill('Friday night')
  await slide('Head start for runners', 20); await slide('Head start for runners', 1, 'ArrowRight')
  await slide('Runners pinged every', 20); await slide('Starts shrinking after', 20)
  const most = host.page.getByLabel('Most players allowed, type a number')
  await most.fill('37'); await most.blur(); assert.equal(await most.inputValue(), '37')
  if (!circle) {
    await most.fill(''); await most.blur(); assert.equal(await host.page.getByRole('slider', { name: 'Most players allowed' }).getAttribute('aria-valuetext'), 'Unlimited')
    await host.page.getByText('Draw it').click()
    await host.page.getByRole('button', { name: 'Create game' }).click(); await host.page.getByText('Draw the starting area on the map first.').waitFor()
    await host.page.locator('.picker').scrollIntoViewIfNeeded(); await host.page.waitForTimeout(2500)
    await host.page.getByRole('button', { name: '1. Draw the starting area' }).click()
    const b = await host.page.locator('.picker').boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2
    await host.page.mouse.move(x - 90, y + 70); await host.page.mouse.down()
    for (const [dx, dy] of [[-110, -60], [-40, -120], [30, -100], [120, -110], [100, 0], [30, 40], [40, 110], [-60, 100], [-95, 60]]) await host.page.mouse.move(x + dx, y + dy, { steps: 6 })
    await host.page.screenshot({ path: `${shots}/2-drawing.png` }); await host.page.mouse.up()
    await host.page.getByText('Now draw where the zone ends').waitFor()
    await host.page.getByRole('button', { name: 'Create game' }).click(); await host.page.getByText('Now draw the final area, where the zone ends.').waitFor(); await host.page.waitForTimeout(600)
    const trace = async (points) => {
      await host.page.getByRole('button', { name: /(Draw|Redraw) (the )?final/ }).click(); await host.page.locator('.picker').scrollIntoViewIfNeeded()
      const b = await host.page.locator('.picker').boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2
      await host.page.mouse.move(x + points[0][0], y + points[0][1]); await host.page.mouse.down(); for (const [dx, dy] of points.slice(1)) await host.page.mouse.move(x + dx, y + dy, { steps: 6 }); await host.page.mouse.up()
    }
    await trace([[-170, -170], [-150, -170], [-150, -150], [-170, -150]]); await host.page.getByText('Draw the final area inside the starting area.').waitFor()
    await trace([[-165, -40], [-20, -50], [0, 10], [-30, 45], [-160, 40]]) // sticks out on the left, so it gets trimmed
    await host.page.getByText('The zone shrinks from about').waitFor(); await host.page.getByRole('button', { name: 'Redraw final' }).waitFor(); assert.equal(await host.page.getByRole('slider', { name: 'Final size', exact: true }).count(), 0); step('both areas drawn')
  }
  await host.page.waitForTimeout(2500); await host.page.evaluate(() => scrollTo(0, 0)); await host.shot('2-settings')
  await host.page.screenshot({ path: `${shots}/2-settings-full.png`, fullPage: true })
  await host.page.getByRole('button', { name: 'Create game' }).click()
  const code = (await host.page.locator('.invite .code').textContent()).trim(); assert.match(code, /^[A-Z0-9]{5}$/); step(`game ${code}`)

  await Promise.all(friends.map(async (p, i) => {
    if (i === 0) { await p.page.goto(site, { timeout: 90000 }); await signUp(p); 
      if (!circle) { // scan the QR code from the host's screen, after a refused permission
        const qr = await host.page.getByAltText(/^QR code/).getAttribute('src')
        await p.page.evaluate(async (qr) => {
          const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d'), img = new Image(); img.src = qr; await img.decode()
          window.__show = false; const draw = () => { g.fillStyle = '#555'; g.fillRect(0, 0, 1280, 720); if (window.__show) { g.save(); g.translate(640, 360); g.rotate(0.2); g.drawImage(img, -130, -130, 260, 260); g.restore() } }; draw(); setInterval(draw, 60)
          navigator.mediaDevices.getUserMedia = async () => { if (!window.__asked) { window.__asked = true; throw new DOMException('no', 'NotAllowedError') } return (window.__cam = c.captureStream(15)) }
        }, qr)
        await p.page.getByRole('button', { name: 'Scan QR code' }).waitFor(); await p.shot('3-home')
        await p.page.getByRole('button', { name: 'Scan QR code' }).click(); await p.page.getByText('The camera is blocked').waitFor(); await p.page.getByRole('button', { name: 'Try again' }).click()
        await p.page.getByText('Starting the camera').waitFor({ state: 'hidden' }); await p.page.evaluate(() => { window.__show = true }); await p.page.waitForTimeout(60); await p.shot('3-scan')
        await p.page.getByText('Waiting for the host to start').waitFor(); assert.ok(await p.page.evaluate(() => window.__cam.getTracks().every((t) => t.readyState === 'ended')), 'camera is off'); step('joined by scanning'); return
      }
      await p.page.getByLabel('Join with a code').fill(code.toLowerCase()); await p.page.getByRole('button', { name: 'Join', exact: true }).click() }
    else { await p.page.goto(`${site}#/join/${code}`, { timeout: 90000 }); await signUp(p) }
    await p.page.getByText('Waiting for the host to start').waitFor()
  }))
  await host.page.getByText(circle ? '4 of 37' : 'Players 4').waitFor(); await host.shot('3-lobby'); step('everyone joined')
  await host.page.getByRole('button', { name: 'Start game' }).click()
  await Promise.all(phones.map(async (p) => { p.role = (await p.page.locator('.badge').first().textContent()).trim() }))
  const hunters = phones.filter((p) => p.role === 'Hunter'), runners = phones.filter((p) => p.role === 'Runner')
  assert.equal(hunters.length, 2); assert.equal(runners.length, 2)
  const [h] = hunters, [r1, r2] = runners
  assert.equal(await h.page.locator('.pin.runner').count(), 0, 'hunters must not see runners in the head start')
  await h.shot('4-head-start'); step('head start')
  await h.page.locator('.pin.runner.ping').first().waitFor({ timeout: 25000 }); step('ping seen')
  assert.equal(await r1.page.locator('.pin.hunter').count(), 0, 'runners must not see hunters')
  await h.page.waitForTimeout(1500); await h.shot('5-hunter-ping'); await r1.shot('6-runner'); await friends[2].shot('6-no-streets')

  await r1.ctx.setGeolocation(north(900)); await r1.page.getByText('Outside the zone').waitFor({ timeout: 12000 }); await r1.shot('7-outside'); step('outside warning')
  await r1.ctx.setGeolocation(north(60)); await r1.page.getByText('Outside the zone').waitFor({ state: 'detached', timeout: 12000 }); step('back inside')

  if (circle) { // the runner reports it, the hunter confirms
    await r1.page.getByRole('button', { name: 'I’ve been caught' }).click(); await r1.page.getByText(h.name, { exact: true }).last().click(); await r1.shot('8-caught')
    await r1.page.getByRole('button', { name: 'Ask them to confirm' }).click(); await r1.page.getByText(`Waiting for ${h.name} to confirm`).waitFor()
    await h.page.getByText(`${r1.name} says you caught them`).first().waitFor(); await h.shot('9-confirm')
    await h.page.getByRole('dialog').getByRole('button', { name: 'Yes, I caught them' }).click(); step('caught')
  } else {
    await h.page.getByRole('button', { name: 'I caught someone' }).click(); await h.page.getByText(r1.name, { exact: true }).last().click(); await h.shot('8-catch')
    await h.page.getByRole('button', { name: 'Ask them to confirm' }).click()
    await r1.page.getByText(`${h.name} says they caught you`).first().waitFor(); await r1.shot('9-confirm')
    await r1.page.getByRole('dialog').getByRole('button', { name: 'Yes, I’m caught' }).click(); step('caught')
  }
  await Promise.all(phones.map((p) => p.page.getByRole('heading', { name: `${r2.name} wins` }).waitFor()))
  await r2.shot('10-win'); step(`${r2.name} wins on every phone`)
  await host.page.getByRole('button', { name: 'Play again' }).click(); await friends[0].page.getByText('Waiting for the host to start').waitFor(); step('rematch lobby')
  assert.deepEqual(problems, []) // before deleting: signing out of a deleted account answers 403, which is fine
  await Promise.all(phones.map(remove)); step('test accounts deleted')
  console.log('PASS')
} catch (e) { await Promise.all(phones.map((p) => p.shot(`fail-${p.name}`).catch(() => {}))); console.log('FAIL', e.message, problems); process.exitCode = 1; const gone = await Promise.allSettled(phones.map(remove)); console.log('accounts not removed:', phones.filter((_, i) => gone[i].status === 'rejected').map((p) => p.name)) } finally { await browser.close() }
