import { expect, type Browser, type Page, type Locator } from '@playwright/test'
type Member = { id: string; state: string; fingerprint: string }
type Player = Member & {
  token: string
  wav: string
  payout: string
  part: string
}
export type Trial = { origin: string; space: string; project: string; producer: Member; players: Player[] }

export async function approvals(
  browser: Browser,
  trial: Trial,
  local?: {
    checkoutOnly: boolean
    client: Member
    route: (page: Page) => Promise<void>
    enroll: () => Promise<string>
    attachWallet: (page: Page, address: string) => Promise<void>
  },
) {
  const { origin, space, project, producer, players } = trial
  expect(new URL(origin).protocol).toBe('https:')
  expect(players.map((p) => p.part)).toEqual(['drums', 'bass', 'keys'])
  const base = origin + '/?' + new URLSearchParams({ space, project })
  const contexts: import('@playwright/test').BrowserContext[] = []
  async function session(member: Member) {
    const context = await browser.newContext({ storageState: member.state, serviceWorkers: 'block' })
    contexts.push(context)
    const page = await context.newPage()
    page.setDefaultTimeout(13000)
    await local?.route(page)
    await local?.attachWallet(page, member.id)
    return page
  }
  async function decrypt(scope: Locator, _member: Member) {
    await expect(scope).toBeVisible()
    await expect(scope.locator('input[type=password]')).toHaveCount(0)
    const connect = scope.getByRole('button',{name:'Connect wallet'})
    if (await connect.isVisible()) {
      await connect.click()
      await scope.page().getByRole('dialog').getByRole('button',{name:/Varial/}).click()
      await expect(connect).toHaveCount(0)
    }
  }
  async function send(page: Page, m: Member) {
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Project', { exact: true }).selectOption(project)
    await dialog.locator('[name=person]').selectOption(m.id)
    await expect(dialog.locator('[name=fingerprint]')).toHaveValue(m.fingerprint)
    await dialog.locator('[name=fingerprint]').check()
    await dialog.getByText('Encrypt and share').click()
    await expect(dialog.getByText(/Encrypted file shared/)).toBeVisible()
    await dialog.getByText('Close', { exact: true }).click()
  }
  async function resume(page: Page) {
    await page.goto(base + '#workspace')
    await page.getByRole('button', { name: 'New project', exact: true }).click()
    const panel = page.getByLabel('Private project sync')
    await decrypt(panel, producer)
    await panel.getByText('Open latest version').click()
    await expect(page.getByText('Contributor approvals')).toBeVisible()
  }
  let page = await session(producer)
  const musicians = await Promise.all(
    players.map(async (m) => {
      const p = await session(m)
      await p.goto(origin + '/#join/' + m.token)
      await p.getByText('Accept invitation', { exact: true }).click()
      await expect(p.getByText('Accept invitation', { exact: true })).toHaveCount(0)
      return p
    }),
  )
  if (local) {
    for (const guest of musicians) {
      await guest.goto(base + '#invited')
      await guest.locator('#signing-setup').getByRole('button', {name:'Connect wallet'}).click()
      await guest.getByRole('dialog').getByRole('button',{name:/Varial/}).click()
      await guest.getByRole('button', {name:'Sign to join the roster'}).click()
      await expect(guest.getByRole('status').filter({hasText:'Wallet verified.'})).toBeVisible()
      await expect(guest).toHaveURL(base + '#team')
      await expect(guest.getByText(/Joining the roster doesn’t create a request/)).toBeVisible()
      await expect(guest.getByRole('navigation', {name: 'Team sections'})).toBeVisible()
      if (guest === musicians[0]) {
        await expect(guest.getByText('Release · drums')).toBeVisible()
        await guest.screenshot({path: 'target/musician-team.png'})
        await guest.setViewportSize({width: 390, height: 844})
        await guest.screenshot({path: 'target/musician-team-mobile.png', fullPage: true})
        await guest.getByRole('link', {name: 'View team'}).click()
        await expect(guest.getByRole('heading', {name: 'People', exact: true})).toBeVisible()
        await guest.setViewportSize({width: 1280, height: 720})
        await guest.goto(base + '#invited')
        await expect(guest).toHaveURL(base + '#team')
      }
    }
    const payer = await local.enroll()
    const date = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 16)
    const client = await session(local.client)
    async function enterBrief() {
      await client.goto(base + '#brief')
      const dialog = client.getByRole('dialog')
      await dialog.getByLabel('Campaign label').fill('Winter')
      await dialog.getByLabel('Client name').fill('Client')
      await dialog.getByLabel('Intended use date').fill(date(7))
      client.once('dialog', (d) => void d.accept())
      return dialog
    }
    const dialog = await enterBrief()
    await dialog.getByText('Confirm campaign for this project').click()
    await expect(dialog.getByText(/Campaign confirmed/)).toBeVisible()
    await page.goto(base + '#workspace')
    await page.getByRole('button', { name: 'New project', exact: true }).click()
    await page.getByLabel('Project name for invitations').fill('Winter')
    await page.getByRole('button', { name: /2\. Team & roster/ }).click()
    await page.getByText('Use verified musicians').click()
    await page.getByRole('button', { name: /3\. Recordings & mix/ }).click()
    for (const m of players) {
      await page.getByLabel(new RegExp('^' + m.part + ' WAV$', 'i')).setInputFiles(m.wav)
    }
    await page.getByRole('button', { name: /1\. Details & brief/ }).click()
    await page.getByLabel('Payment wallet address').fill(payer)
    await page.getByLabel('Who can edit').selectOption({ index: 1 })
    await page.getByLabel('Use from').fill(date(0))
    await page.getByLabel('Use until').fill(date(30))
    await page.getByRole('button', { name: /3\. Recordings & mix/ }).click()
    await expect(page.getByText('Save and prepare requests')).toBeDisabled()
    await page.getByText('Resolve the client brief first').click()
    await page.getByText('Use brief details').click()
    await page.getByRole('button', { name: /3\. Recordings & mix/ }).click()
    await page.getByText('Save and prepare requests').click()
    await expect(page.getByText('Contributor approvals')).toBeVisible()
    const panel = page.getByLabel('Private project sync')
    await decrypt(panel, producer)
    await panel.getByText('Encrypt and sync saved project').click()
    await expect(panel.getByText('Synced version 1', { exact: true })).toBeVisible({ timeout: 15000 })
    await panel.screenshot({ path: 'target/phase6-panel.png' })
    page.once('dialog', (d) => void d.accept())
    await page.getByText('Share audio preview').first().click()
    await send(page, players[0]!)
    const drummer = musicians[0]!
    await drummer.goto(base + '#app')
    await expect(drummer.getByRole('link', { name: /drums preview expires/ })).toBeVisible()
    await drummer.goto(base + '#team')
    const preview = drummer.locator('form.room-list').filter({ hasText: 'Decrypt preview' })
    await decrypt(preview, players[0]!)
    await preview.getByText('Decrypt preview').click()
    await expect(drummer.getByLabel('Producer preview')).toBeVisible()
    const admin = await session(producer)
    await admin.goto(base + '#team')
    admin.once('dialog', (d) => void d.accept())
    const revoke = admin
      .locator('div.room-list')
      .filter({ hasText: 'drums preview' })
      .getByText('Revoke access', { exact: true })
    await revoke.click()
    await expect(revoke).toHaveCount(0)
    await drummer.reload()
    await expect(drummer.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible()
    await expect(drummer.getByRole('button', { name: 'Inbox', exact: true })).toBeVisible()
    await expect(preview).toHaveCount(0)
  } else await resume(page)
  async function exchange(i: number, final = false, price = '2') {
    const m = players[i]!,
      guest = musicians[i]!,
      kind = final ? 'offer' : 'request'
    await page
      .getByRole('group', { name: new RegExp('^' + m.part + ' ·') })
      .getByText('Share ' + kind)
      .click()
    await send(page, m)
    await guest.goto('about:blank')
    await guest.goto(base + '#team')
    const row = guest
      .locator('form.room-list')
      .filter({ hasText: 'Decrypt ' + kind })
      .first()
    await decrypt(row, m)
    await row.getByLabel(/Open directly/).check()
    await row.getByText('Decrypt ' + kind).click()
    await expect(guest.locator('#signing-setup')).toContainText(m.payout)
    await expect(guest.getByLabel('Payout address')).toHaveCount(0)
    await guest.getByLabel('Your original recording').setInputFiles(m.wav)
    if (!final) {
      await guest.getByLabel('Price in XLM').fill(price)
      await guest.getByLabel('Agreement', { exact: true }).fill('One short ad')
      await guest.getByRole('checkbox', { name: /Make shorter versions/ }).check()
      await guest.getByText('Review my quote').click()
    }
    await guest.getByRole('checkbox', { name: /I approve/ }).check()
    await guest.getByRole('button', { name: final ? 'Sign consent' : 'Sign quote' }).click()
    await guest.getByText('Share signed response').click()
    await send(guest, producer)
    if (local && i === 2 && final) {
      await expect(page.getByText(/^Synced version/)).toBeVisible({ timeout: 15000 })
      await page.getByText('Stop sync', { exact: true }).click()
      await expect(page.getByText('Sync stopped.', { exact: true })).toBeVisible()
    }
    const inbox = page.getByLabel('Project inbox')
    await expect(
      inbox.locator('.room-list').filter({ hasText: 'Unread' }).filter({ hasText: m.part }).first(),
    ).toBeVisible({ timeout: 12000 })
    await decrypt(inbox, producer)
    await inbox
      .getByText('Review ' + m.part + (final ? ' consent' : ' quote'))
      .first()
      .click()
  }
  await exchange(0)
  await expect(page.getByText('Quotes 1/3')).toBeVisible()
  await expect(page.getByText(local ? 'Synced version 2' : /Synced version/)).toBeVisible({ timeout: 15000 })
  await page.context().setOffline(true)
  await page.context().close()
  page = await session(producer)
  await resume(page)
  await expect(page.getByText('Quotes 1/3')).toBeVisible()
  await exchange(0, false, '3')
  await page.getByText('Replace quote', { exact: true }).click()
  await exchange(1)
  await expect(page.getByText('Quotes 2/3')).toBeVisible()
  await exchange(2)
  await page.getByText('Confirm agreed terms').click()
  if (local) {
    await exchange(0, true)
    await expect(page.getByText('Consents 1/3')).toBeVisible()
    const inbox = page.getByLabel('Project inbox')
    await decrypt(inbox, producer)
    await inbox.getByText('Review drums quote').last().click()
    await page.getByText('Replace quote', { exact: true }).click()
    await page.getByText('Confirm agreed terms').click()
    await decrypt(inbox, producer)
    await inbox.getByText('Review drums consent').first().click()
    await expect(page.getByText(/Stale consent\. Request approval/).first()).toBeVisible()
    await expect(page.getByText('Consents 0/3')).toBeVisible()
  }
  for (let i = 0; i < 3; i++) {
    await exchange(i, true)
    if (i < 2) await expect(page.getByText('Consents ' + (i + 1) + '/3')).toBeVisible()
  }
  await expect(page.getByText('Review checkout', { exact: true })).toBeEnabled()
  if (local) {
    if (local.checkoutOnly) {
      await page.getByRole('button', { name: 'Review checkout', exact: true }).click()
      await expect(page.getByRole('heading', { name: 'Review checkout', exact: true })).toBeVisible()
      await Promise.all(contexts.map((c) => c.close()))
      return
    }
    await page.getByLabel('Project inbox').screenshot({ path: 'target/phase6-inbox.png' })
    async function fingerprint(name: string) {
      await page.getByRole('button', { name, exact: true }).first().click()
      const modal = page.getByRole('dialog')
      const value = await modal.locator('code').innerText()
      await modal.getByRole('button', { name: 'Close' }).click()
      return value
    }
    const campaign = await fingerprint('Campaign ID')
    const orderId = await fingerprint('Order ID')
    expect(orderId).toMatch(/^[a-f0-9]{64}$/)
    await page.goto(base + '#projects')
    await page.getByLabel('Project status').selectOption('In progress')
    await expect(page.getByText(/Ready for checkout/)).toBeVisible()
    await page.getByRole('button', { name: 'Duplicate' }).click()
    await expect(page.getByText('Saved on this device')).toBeVisible()
    await page.getByRole('button', { name: 'Back to projects' }).click()
    await page.getByLabel('Project status').selectOption('Drafts')
    await expect(page.getByText('Winter copy', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Resume' }).click()
    await page.getByText('Set up contributors').click()
    // A copy starts without a team. Explicitly select the original shared project.
    const shared = page.locator('.shared-projects .team-row').filter({
      has: page.locator('a[href*="project=' + project + '"]'),
    })
    page.once('dialog', prompt => prompt.accept())
    await shared.getByRole('button', { name: 'Use for this mix' }).click()
    await expect(page.getByLabel('Payment wallet address')).toHaveValue('')
    expect(await fingerprint('Campaign ID value')).not.toEqual(campaign)
    await expect(page.getByText('Contributor approvals')).toHaveCount(0)
    const panel = page.getByLabel('Private project sync')
    await decrypt(panel, producer)
    const download = page.waitForEvent('download')
    page.once('dialog', async (prompt) => {
      page.once('dialog', async (confirm) => {
        await (await download).path()
        await confirm.accept()
      })
      await prompt.accept()
    })
    await panel.getByText('Open latest version').click()
    await expect(page.getByText('Consents 2/3')).toBeVisible()
    await panel.getByText('Stop sync', { exact: true }).click()
    await decrypt(panel, producer)
    await panel.getByText('Recover a local conflict backup').click()
    await panel.getByLabel('Encrypted conflict backup').setInputFiles(await (await download).path())
    await expect(panel.getByText(/Recovered as a separate local draft/)).toBeVisible()
    expect(await fingerprint('Campaign ID value')).not.toEqual(campaign)
    await expect(page.getByLabel('Payment wallet address')).toHaveValue('')
    await expect(page.getByText('Contributor approvals')).toHaveCount(0)
    const drafts = await page.evaluate(async (account) => {
      function read<T>(request: IDBRequest<T>) {
        return new Promise<T>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      }
      const db = await read(indexedDB.open('stemproof-studio-' + account))
      try {
        const rows = await read(db.transaction('projects').objectStore('projects').getAll())
        return rows
          .map((row) => row.data)
          .filter((draft) => draft.setupOnly)
          .map((draft) => {
            if (
              draft.round ||
              draft.project.people ||
              draft.project.confirmedBrief ||
              draft.project.payer ||
              draft.project.editor ||
              draft.project.recipe
            )
              throw Error('A new draft retained approval or licensing details.')
            return draft.project.orderId
          })
      } finally {
        db.close()
      }
    }, producer.id)
    expect(drafts.length).toBeGreaterThanOrEqual(2)
    expect(new Set(drafts).size).toBe(drafts.length)
    expect(drafts).not.toContain(orderId)
    await page.goto(base + '#team')
    await page.getByRole('button', { name: 'Account', exact: true }).click()
    await expect(page.getByText('Sign out', { exact: true })).toBeVisible()
    await page.context().clearCookies()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.getByText('Sign in with wallet')).toBeVisible()
    await page.goto(base + '#projects')
    await expect(page.getByText('Start your first project')).toBeVisible()
    await expect(page.getByText('Winter copy')).toHaveCount(0)
  }
  await Promise.all(contexts.map((c) => c.close()))
}
