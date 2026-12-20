import { useEffect, useRef, useState } from 'react'
import {
  Dialog, IconFolder, IconLayers, IconShieldCheck, IconUpload, IconWallet, IconX, formatUtcSeconds,
} from '@stemproof/ui'
import Arrangement from './Arrangement'
import { useWallet } from './wallet/WalletContext'
import { collect, history, licenseWindow, listings, preview, publishRecording, purchaseMix, type Listing, type Saved } from './catalog/arrangement'
import { Catalog, MixDownloads, Orders, PublishRecording, RecordingRow, type Delivery } from './catalog/MixLicense'
import { formatXlm, totalStroops } from './orders/money'
import { readBriefFile, type Brief } from './catalog/brief'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
const primary = 'fc-btn fc-btn-primary'
const panels = {
  browse: ['Browse recordings', 'Add up to 16 catalog previews. Review each recording’s terms before licensing.'],
  review: ['Review licenses', 'Each recording is charged once, even when you repeat or layer it.'],
  publish: ['Publish a recording', 'Your filename becomes the title. The preview, price, agreement and payout address will be public.'],
  orders: ['Multitrack orders', 'Orders for this wallet in this browser. If the receipt is pending, check again in a few minutes.'],
  delivery: ['Licensed export', 'Keep the backup private. Check the policy and validators against a trusted source.'],
}
type Panel = keyof typeof panels

export default function LicensedMix({active, publish}: {active: boolean; publish: boolean}) {
  const {wallet, setPickerOpen, busy: connecting, error: walletError} = useWallet()
  const [rows, show] = useState<Listing[]>([])
  const [saved, save] = useState<Saved[]>([])
  const [client, name] = useState('')
  const [campaign, title] = useState('')
  const [brief, select] = useState<Brief>()
  const [panel, setPanel] = useState<Panel>()
  const [busy, wait] = useState(false)
  const [message, status] = useState('')
  const [error, report] = useState('')
  const [delivery, deliver] = useState<{account: string; label: string; files: Delivery}>()
  const trigger = useRef<HTMLElement | null>(null)
  const publisher = useRef<HTMLButtonElement>(null)
  const [published, confirm] = useState('')
  const account = wallet?.account
  const orders = saved.filter(s => s.account === account)
  const pending = orders.some(s => s.state === 'pending')
  useEffect(() => {
    if (active && publish) {
      trigger.current = publisher.current
      setPanel('publish')
    } else if (!active) setPanel(undefined)
  }, [active, publish])
  useEffect(() => {
    let current = true
    save([])
    deliver(undefined)
    if (account) void history(account).then(result => {
      if (current) save(result)
    }).catch(() => report('Cannot open local orders.'))
    return () => { current = false }
  }, [account])

  function open(next: Panel) {
    if (!panel) trigger.current = document.activeElement as HTMLElement
    status('')
    report('')
    confirm('')
    setPanel(next)
  }
  async function run(task: () => Promise<void>, progress: string, refreshOrders = false) {
    wait(true)
    status(progress)
    report('')
    try {
      await task()
    } catch (e) {
      report(e instanceof Error ? e.message : 'Unable to verify this request. Check permissions and the order.')
    } finally {
      if (refreshOrders && account) await history(account).then(save).catch(() => report('Cannot read saved orders in this browser.'))
      status('')
      wait(false)
    }
  }
  const refresh = () => run(async () => show(await listings()), 'Checking catalog signatures…')
  async function exportOrder(order: Saved) {
    const files = await collect(order, wallet!, status)
    deliver({ account: order.account, label: order.brief.label, files })
    setPanel('delivery')
  }
  function submit(form: HTMLFormElement) {
    const data = new FormData(form)
    void run(async () => {
      await publishRecording(data.get('wav') as File, wallet!, String(data.get('artist')), String(data.get('price')),
        String(data.get('agreement')), String(data.get('end')), data.getAll('rights').reduce<number>((f,n) => f | Number(n),3))
      setPanel('browse')
      confirm('Your signed recording is listed.')
      show([])
      status('Recording published. Refreshing catalog…')
      show(await listings())
    }, 'Preparing your recording for signature…')
  }
  if (location.protocol === 'file:') return <Arrangement active={active}/>
  const connect = <button className={primary} type="button" disabled={connecting}
    onClick={() => setPickerOpen(true)}><IconWallet size={16}/>Connect wallet</button>
  return <Arrangement active={active} market={(session,add,invalid) => {
    const selected = session.sources.flatMap(s => s.listing ? [s.listing] : [])
    const prices = selected.map(s => s.grant.payee === account ? '0' : s.grant.minPrice)
    const total = totalStroops(prices)
    const dates = selected.length ? licenseWindow(selected) : undefined
    const issue = session.sources.length !== selected.length ? 'Remove local files to license this mix.'
      : invalid ? 'Check your clip times before licensing.'
      : dates && +dates.validUntil <= +dates.validFrom ? 'These licenses no longer overlap. Choose another recording.'
      : dates && brief && (+brief.useAt < +dates.validFrom || +brief.useAt >= +dates.validUntil)
        ? 'The brief’s use date falls outside the license period. Check the date with your client.'
      : total === 0n ? 'Include a paid recording from another wallet.' : ''
    const ready = brief || (campaign.trim() && client.trim())
    const files = delivery?.account === account ? delivery : undefined
    return {
      busy,
      panelOpen: !!panel,
      actions: <>
        {orders.length > 0 && <button className={secondary} disabled={busy} onClick={() => open('orders')}>
          <IconFolder size={15}/>{pending ? 'Pending order' : 'Orders'} · {orders.length}
        </button>}
        {files && <button className={secondary} onClick={() => open('delivery')}><IconShieldCheck size={15}/>Licensed export</button>}
        <button ref={publisher} className={secondary} disabled={busy} onClick={() => open('publish')}><IconUpload size={15}/>Publish recording</button>
      </>,
      browse: <button className={session.sources.length ? secondary : primary} onClick={() => { open('browse'); void refresh() }}>
        <IconLayers size={16}/>Browse recordings
      </button>,
      checkout: selected.length > 0 ? <button className={primary} onClick={() => open('review')}>
        Review licenses · {formatXlm(total)}{'\u00a0'}XLM
      </button> : null,
      dialogs: <>
        {!panel && error && <p role="alert">{error}</p>}
        <Dialog.Root open={active && !!panel} onOpenChange={show => {
          if (!show && !busy) {
            setPanel(undefined)
            report('')
            if (publish) location.replace('#studio?mode=arrange')
          }
        }}>
          <Dialog.Portal>
            <Dialog.Overlay className="scrim"/>
            <Dialog.Content className="inspector inspector-wide ar-dialog"
              onCloseAutoFocus={e => {
                e.preventDefault()
                if (active) (trigger.current?.isConnected ? trigger.current : document.querySelector<HTMLElement>('.ar-import button'))?.focus()
              }}>
              {panel && <>
                <div className="sp-modal-head">
                  <div>
                    <Dialog.Title>{panels[panel][0]}</Dialog.Title>
                    <Dialog.Description>{panels[panel][1]}</Dialog.Description>
                  </div>
                  <Dialog.Close className="fc-btn fc-btn-ghost fc-btn-sm fc-btn-icon" disabled={busy} aria-label="Close"><IconX size={17}/></Dialog.Close>
                </div>
                <div inert={busy} aria-busy={busy} className="ar-panel">
                  {panel === 'browse' && <>
                    {published && <p role="status">{published}</p>}
                    <Catalog rows={rows} account={account} selected={selected} loading={busy} reload={refresh}
                      add={row => void run(async () => add(await preview(row)), 'Adding ' + row.title + '…')}/>
                    <div className="ar-total">
                      <span>{selected.length} of 16 recordings · {formatXlm(total)} XLM before fees</span>
                      <Dialog.Close className={primary}>Back to mix</Dialog.Close>
                    </div>
                  </>}
                  {panel === 'publish' && <PublishRecording submit={submit}
                    action={wallet ? <button className={primary} type="submit">Sign and publish</button> : connect}/>}
                  {panel === 'review' && <>
                    <div className="ar-brief">
                      <div className="ar-brief-head">
                        <strong>Campaign brief</strong>
                        {brief ? <button className={secondary} onClick={() => select(undefined)}>Remove brief</button> :
                          <label className={'ar-file ' + secondary}><IconUpload size={15}/>Import brief
                            <input type="file" accept=".json" onChange={e => {
                              const file = e.target.files?.[0]
                              e.target.value = ''
                              if (file) void run(async () => select(await readBriefFile(file)), 'Reading brief…')
                            }}/>
                          </label>}
                      </div>
                      {brief ? <p>{brief.label} · {formatUtcSeconds(brief.useAt)}</p> : <div className="ar-fields">
                        <label>Client<input className="sp-input" value={client} onChange={e => name(e.target.value)} maxLength={55}/></label>
                        <label>Campaign<input className="sp-input" value={campaign} onChange={e => title(e.target.value)} maxLength={60}/></label>
                      </div>}
                      {dates && <p className="sp-field-hint">Use this mix before {formatUtcSeconds(dates.validUntil)}.</p>}
                      {issue && <p className="sp-alert" role="alert">{issue}</p>}
                    </div>
                    {session.sources.map((source,i) => source.listing && <RecordingRow key={source.id} row={source.listing}
                      count={session.clips.filter(c => c.source === i).length}
                      price={source.listing.grant.payee === account ? '0' : source.listing.grant.minPrice}/>)}
                    <div className="ar-total">
                      <span>Stellar Testnet · Before network fees</span>
                      {pending ? <button className={secondary} onClick={() => open('orders')}>Check pending order</button>
                        : !wallet ? connect : <button className={primary} disabled={!!issue || !ready}
                          onClick={() => void run(async () => {
                            const order = await purchaseMix(session,wallet,client,campaign,brief)
                            status('Checking payment. Keep this browser for recovery.')
                            await exportOrder(order)
                          }, 'Checking permissions and preparing the wallet request…', true)}>
                          License mix for {formatXlm(total)} Testnet XLM
                        </button>}
                    </div>
                  </>}
                  {panel === 'orders' && <Orders orders={orders} check={order => void run(() => exportOrder(order), 'Checking saved order…', true)}/>}
                  {panel === 'delivery' && files && <>
                    <h3>{files.label}</h3>
                    <MixDownloads files={files.files}/>
                  </>}
                </div>
                {message && <p role="status">{message}</p>}
                {(error || walletError) && <p role="alert" className="sp-alert sp-alert-fail">{error || walletError}</p>}
              </>}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </>,
    }
  }}/>
}
