import { expect, type Browser, type Page, type Locator } from '@playwright/test'
type Member = { id: string; state: string; fingerprint: string; backup: string; password: string }
type Player = Member & {
  token: string
  signingKey: string
  unlock: string
  wav: string
  payout: string
  part: string
}
export type Trial = { origin: string; space: string; project: string; producer: Member; players: Player[] }

export async function approvals(
  browser: Browser,
  trial: Trial,
  local?: {
    client: Member
    route: (page: Page) => Promise<void>
    enroll: () => Promise<string>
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
    return page
  }
  async function decrypt(scope: Locator, m: Member) {
    await scope.getByLabel('Transfer key', { exact: true }).setInputFiles(m.backup)
    await scope.getByLabel('Transfer passphrase').fill(m.password)
  }
  async function send(page: Page, m: Member) {
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Project', { exact: true }).selectOption(project)
    await dialog.locator('[name=person]').selectOption(m.id)
    await dialog.locator('[name=fingerprint]').fill(m.fingerprint)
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
    const payer = await local.enroll()
    await page.goto(base + '#workspace')
    await page.getByRole('button', { name: 'New project', exact: true }).click()
    await page.getByLabel('Project name for invitations').fill('Winter')
    for (const m of players) {
      await page.getByLabel('Reviewed ' + m.part + ' musician').selectOption('open')
      await page.getByLabel(new RegExp('^' + m.part + ' WAV$', 'i')).setInputFiles(m.wav)
    }
    await page.getByLabel('Payment wallet address').fill(payer)
    await page.getByLabel('Who can edit').selectOption({ index: 1 })
    const date = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 16)
    await page.getByLabel('Use from').fill(date(0))
    await page.getByLabel('Use until').fill(date(30))
    const client = await session(local.client)
    await client.goto(base + '#brief')
    const dialog = client.getByRole('dialog')
    await dialog.getByLabel('Campaign label').fill('Winter')
    await dialog.getByLabel('Client name').fill('Client')
    await dialog.getByLabel('Intended use date').fill(date(7))
    client.once('dialog', (d) => void d.accept())
    await dialog.getByText('Share brief').click()
    await send(client, producer)
    const briefs = page.getByLabel('Project inbox')
    await decrypt(briefs, producer)
    await briefs.getByText('Review brief').click()
    await expect(page.getByText('Save and prepare requests')).toBeDisabled()
    await page.getByText('Use brief details').click()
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
    await expect(drummer.getByText('Inbox · 0 unread')).toBeVisible()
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
    await guest.getByLabel('Your original recording').setInputFiles(m.wav)
    if (!final) {
      await guest.getByLabel('Price in XLM').fill(price)
      await guest.getByLabel('Payout address').fill(m.payout)
      await guest.getByLabel('Agreement', { exact: true }).fill('One short ad')
      await guest.getByRole('checkbox', { name: /Make shorter versions/ }).check()
      await guest.getByText('Review my quote').click()
    }
    await guest.getByText('Set up or unlock my signing key').click()
    await guest.getByRole('button', { name: 'Use existing' }).click()
    await guest.getByLabel('Encrypted key file').setInputFiles(m.signingKey)
    await guest.getByLabel('Passphrase', { exact: true }).fill(m.unlock)
    await guest.getByRole('button', { name: 'Unlock key', exact: true }).click()
    await guest.getByRole('checkbox', { name: /I approve/ }).check()
    await guest.getByRole('button', { name: final ? 'Sign consent' : 'Sign quote' }).click()
    await guest.getByText('Share signed response').click()
    await send(guest, producer)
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
  for (let i = 0; i < 3; i++) await exchange(i, true)
  await expect(page.getByText('Review checkout', { exact: true })).toBeEnabled()
  if (local) await page.getByLabel('Project inbox').screenshot({ path: 'target/phase6-inbox.png' })
  await Promise.all(contexts.map((c) => c.close()))
}
