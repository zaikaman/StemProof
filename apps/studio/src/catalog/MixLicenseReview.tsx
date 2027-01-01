import { useEffect, useState, type ReactNode } from 'react'
import {
  IconUpload,
  IconWallet,
  formatUtcSeconds,
  unixSecondsToUtcInput,
  utcInputToUnixSeconds,
} from '@stemproof/ui'
import { testnetUsdcStatus, type TestnetUsdcStatus } from '@stemproof/stellar'
import type { Permission } from '../../../../packages/stellar/src/permission'
import type { PayoutWallet } from '../../../../packages/stellar/src/wallet'
import { duration, type Session } from '../audio/arrange'
import { formatAssetAmount, totalStroops, type AssetSymbol } from '../orders/money'
import { ManualReviewDetails } from '../supervisor/ManualReviewDetails'
import type { ManualReviewHandoff } from '../supervisor/manualReview'
import type { Licensing } from '../timeline/projects'
import { CheckoutRecovery } from '../wallet/WalletContext'
import type { Listing } from './arrangement'
import { readBriefFile } from './brief'
import { LicenseFace, PayoutTotal } from './LicenseFace'
import { RecordingRow } from './MixLicense'
import { RequestPermission } from './Permissions'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
const primary = 'fc-btn fc-btn-primary'

export function MixLicenseReview({
  manual,
  originalSession,
  session,
  projectName,
  licensing,
  setLicensing,
  selected,
  prices,
  total,
  mixedAssets,
  orderAssetSymbol,
  dates,
  useAt,
  outside,
  dateError,
  dateReason,
  wallets,
  issue,
  ready,
  pending,
  busy,
  wallet,
  account,
  connect,
  password,
  setPassword,
  confirmed,
  setConfirmed,
  requestStem,
  activeOffers,
  onSetPermissions,
  onOpenPicker,
  onOpenOrders,
  onCheckout,
  onUsdcReady,
  run,
}: {
  manual: ManualReviewHandoff | null
  originalSession: Session
  session: Session
  projectName: string
  licensing: Licensing
  setLicensing: (next: Licensing) => void
  selected: Listing[]
  prices: string[]
  total: bigint
  mixedAssets: boolean
  orderAssetSymbol: AssetSymbol
  dates: { validFrom: string; validUntil: string } | undefined
  useAt: string | undefined
  outside: Listing[]
  dateError: boolean | undefined
  dateReason: string
  wallets: number
  issue: string
  ready: boolean
  pending: boolean
  busy: boolean
  wallet: PayoutWallet | undefined
  account: string | undefined
  connect: ReactNode
  password: string
  setPassword: (value: string) => void
  confirmed: Licensing | undefined
  setConfirmed: (value: Licensing | undefined) => void
  requestStem: string | undefined
  activeOffers: Permission[]
  onSetPermissions: (updater: (prev: Permission[]) => Permission[]) => void
  onOpenPicker: () => void
  onOpenOrders: () => void
  onCheckout: () => void
  onUsdcReady?: () => void
  run: (task: () => Promise<void>, progress: string, refreshOrders?: boolean) => Promise<void>
}) {
  const { client, campaign, brief } = licensing
  const [usdcStatus, setUsdcStatus] = useState<TestnetUsdcStatus | null>(null)
  const [usdcBusy, setUsdcBusy] = useState(false)
  const [usdcError, setUsdcError] = useState('')
  const [usdcNote, setUsdcNote] = useState('')
  const checkUsdc = orderAssetSymbol === 'USDC' && !mixedAssets && !!wallet?.ensureTestnetUsdc && location.protocol !== 'file:'

  useEffect(() => {
    setUsdcStatus(null)
    setUsdcError('')
    setUsdcNote('')
    if (!checkUsdc || !wallet) return
    let active = true
    void testnetUsdcStatus(wallet.account)
      .then((next) => {
        if (active) setUsdcStatus(next)
      })
      .catch(() => {
        if (active) setUsdcStatus(null)
      })
    return () => {
      active = false
    }
  }, [checkUsdc, wallet, total])

  const needsUsdcSetup =
    checkUsdc &&
    usdcStatus !== null &&
    usdcStatus.funded &&
    (!usdcStatus.hasTrustline || (usdcStatus.authorized && usdcStatus.balanceStroops < total))

  async function setupUsdc() {
    if (!wallet?.ensureTestnetUsdc) return
    setUsdcBusy(true)
    setUsdcError('')
    setUsdcNote('')
    try {
      await wallet.ensureTestnetUsdc({ minStroops: total })
      const updated = await testnetUsdcStatus(wallet.account).catch(() => null)
      if (updated) setUsdcStatus(updated)
      setUsdcNote('Testnet USDC is ready for checkout.')
      onUsdcReady?.()
    } catch (e) {
      setUsdcError(e instanceof Error ? e.message : 'Testnet USDC setup failed. Try again.')
    } finally {
      setUsdcBusy(false)
    }
  }
  return (
    <div className="fc-console license-sheet studio-license">
      <div className="license-delivery">
        {manual && <ManualReviewDetails handoff={manual} />}
        <LicenseFace
          campaign={brief?.label || campaign.trim() || projectName || 'Untitled mix'}
          client={brief ? 'Imported brief' : client.trim()}
          frames={duration(session)}
          recordings={selected.length}
        />
        <div className="ar-brief">
          <div className="ar-brief-head">
            <h2>Campaign brief</h2>
            <div className="ar-import">
              {brief && (
                <button className={secondary} onClick={() => setLicensing({ ...licensing, brief: undefined })}>
                  Remove brief
                </button>
              )}
              <label className={'ar-file ' + secondary}>
                <IconUpload size={15} />
                {brief ? 'Replace brief' : 'Import brief'}
                <input
                  type="file"
                  accept=".json"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (file)
                      void run(
                        async () => setLicensing({ ...licensing, brief: await readBriefFile(file) }),
                        'Reading brief…',
                      )
                  }}
                />
              </label>
            </div>
          </div>
          {brief ? (
            <div className="ar-brief-ids">
              <p>{brief.label} · Intended use {formatUtcSeconds(brief.useAt)}</p>
              <p>Campaign ID <code>{brief.campaignId}</code></p>
              <p>Recipient ID <code>{brief.recipientId}</code></p>
            </div>
          ) : (
            <div className="ar-fields">
              <label>
                Client
                <input
                  className="sp-input"
                  placeholder="Client name"
                  value={client}
                  onChange={(e) => setLicensing({ ...licensing, client: e.target.value })}
                  maxLength={55}
                />
              </label>
              <label>
                Campaign
                <input
                  className="sp-input"
                  placeholder="Campaign name"
                  value={campaign}
                  onChange={(e) => setLicensing({ ...licensing, campaign: e.target.value })}
                  maxLength={60}
                />
              </label>
            </div>
          )}
          {!brief && dates && (
            <label>
              Intended use (UTC)
              <input
                type="datetime-local"
                className="sp-input"
                step="1"
                aria-label="Intended use (UTC)"
                min={unixSecondsToUtcInput(dates.validFrom)}
                max={unixSecondsToUtcInput(+dates.validUntil - 1)}
                aria-invalid={!!dateError}
                aria-describedby={dateError ? 'license-date-error' : undefined}
                value={unixSecondsToUtcInput(useAt)}
                onChange={e => setLicensing({
                  ...licensing,
                  useAt: e.target.value ? utcInputToUnixSeconds(e.target.value) : undefined,
                })}
              />
            </label>
          )}
          {!brief && useAt && (
            <button className={secondary} onClick={() => setLicensing({ ...licensing, useAt: undefined })}>
              Use license start
            </button>
          )}
          {dateError && (
            <div className="sp-alert sp-alert-fail license-blocker" id="license-date-error" role="alert">
              <strong>{brief ? 'Brief date outside the license period' : 'Intended use outside the license period'}</strong>
              {dateReason}
              {outside.length > 0 && <span>Not covered by {outside.map(s => s.title).join(', ')}.</span>}
            </div>
          )}
          {dates && +dates.validUntil > +dates.validFrom && (
            <p className="sp-field-hint">
              Starts {formatUtcSeconds(dates.validFrom)}. Use this mix before {formatUtcSeconds(dates.validUntil)}.
              {!dateError && (selected.length !== session.sources.length ? ' Local files still need terms.'
                : ' All recordings cover ' + (useAt ? 'the intended time.' : 'the license start (default).'))}
            </p>
          )}
        </div>
        <details className="ar-filters">
          <summary>Download encrypted backup at checkout</summary>
          <label>
            Recovery passphrase
            <input
              className="sp-input"
              type="password"
              autoComplete="off"
              minLength={8}
              placeholder="At least 8 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <p className="sp-field-hint">
            Leave blank to back up later. Keep the file and passphrase separately. You still
            need the paying wallet.
          </p>
          <CheckoutRecovery />
        </details>
        <p className="sp-field-hint">Keep this browser and the paying wallet. You can also back up your order later in Library.</p>
      </div>
      <div className="license-payouts">
        <h2>Musician payouts</h2>
        <p className="sp-field-hint">Pay once per recording, even if you repeat or layer it.</p>
        {session.sources.map(
          (source, i) =>
            source.listing && (
              <div key={source.id}>
                <RecordingRow
                  row={source.listing}
                  count={session.clips.filter((c) => c.source === i).length}
                  price={source.listing.grant.payee === account ? '0' : source.listing.grant.minPrice}
                />
                {!source.listing.seeded && source.listing.grant.payee !== account && (
                  wallet ? (
                    <RequestPermission
                      key={wallet.account + source.listing.id}
                      wallet={wallet}
                      stem={originalSession.sources[i]!.listing!}
                      index={i}
                      session={originalSession}
                      licensing={licensing}
                      expanded={requestStem === source.listing.id}
                      applied={activeOffers.some(p => p.stemId === source.listing!.id)}
                      apply={row => {
                        if (row?.response) totalStroops(selected.map((stem, slot) =>
                          stem.id === row.stemId ? row.response!.price : prices[slot]!))
                        setConfirmed(undefined)
                        onSetPermissions(prev => [...prev.filter(p => p.stemId !== source.listing!.id), ...(row ? [row] : [])])
                      }}
                    />
                  ) : (
                    <div className="perm-connect-row">
                      <button type="button" className={secondary} onClick={onOpenPicker}>
                        <IconWallet size={14} />
                        Connect to request permission
                      </button>
                    </div>
                  )
                )}
              </div>
            ),
        )}
        <PayoutTotal
          amounts={prices.map((priceStroops, slot) => ({ slot, priceStroops }))}
          total={mixedAssets ? undefined : total}
          assetSymbol={orderAssetSymbol}
          label={wallets + (wallets === 1 ? ' payout wallet' : ' payout wallets') + ' · Before fees'}
        />
        {issue ? (
          <div className="sp-alert sp-alert-fail license-blocker" role="alert" id="license-blocker">
            <strong>Confirmation blocked</strong>
            {issue}
          </div>
        ) : !ready && (
          <p className="sp-field-hint" id="license-blocker">Enter a client and campaign or import a brief to enable confirmation.</p>
        )}
        {orderAssetSymbol === 'USDC' && !mixedAssets && (
          <div className="sp-alert sp-alert-warn license-usdc-note" role="note">
            <p>
              USDC payouts require an authorized USDC trustline and sufficient USDC balance. Unfunded classic G-accounts cannot be created with USDC; transaction fees remain in XLM.
            </p>
            {checkUsdc && usdcStatus && !usdcStatus.funded && (
              <p>Fund this wallet with Testnet XLM first.</p>
            )}
            {checkUsdc && usdcStatus && usdcStatus.hasTrustline && !usdcStatus.authorized && (
              <p>This wallet’s Testnet USDC trustline is not authorized.</p>
            )}
            {needsUsdcSetup && (
              <div className="license-usdc-action">
                <span>
                  {!usdcStatus.hasTrustline
                    ? 'This wallet does not have a Testnet USDC trustline yet.'
                    : `Wallet has ${formatAssetAmount(usdcStatus.balanceStroops, 'USDC')} USDC; ${formatAssetAmount(total, 'USDC')} USDC needed.`}
                </span>
                <button
                  type="button"
                  className={secondary}
                  disabled={busy || usdcBusy}
                  onClick={() => void setupUsdc()}
                >
                  {usdcBusy
                    ? 'Setting up USDC…'
                    : !usdcStatus.hasTrustline
                      ? 'Set up Testnet USDC'
                      : 'Top up Testnet USDC'}
                </button>
              </div>
            )}
            {usdcNote && <p role="status">{usdcNote}</p>}
            {usdcError && <p role="alert">{usdcError}</p>}
          </div>
        )}
        <label className="ar-consent">
          <input
            type="checkbox"
            disabled={!ready || !!issue}
            aria-describedby={!ready || issue ? 'license-blocker' : undefined}
            checked={confirmed === licensing}
            onChange={(e) => setConfirmed(e.target.checked ? licensing : undefined)}
          />
          I confirm the campaign and recipient for this mix.
        </label>
        <div className="license-action">
          {pending ? (
            <button className={secondary} onClick={onOpenOrders}>
              Check pending order
            </button>
          ) : !wallet ? (
            connect
          ) : (
            <button
              className={primary}
              disabled={busy || !!issue || !ready || confirmed !== licensing || (!!password && password.length < 8)}
              onClick={onCheckout}
            >
              License mix for {formatAssetAmount(total, orderAssetSymbol)} Testnet {orderAssetSymbol}
            </button>
          )}
        </div>
        <p className="sp-field-hint">One Stellar Testnet transaction. Then approve each original and sign the final mix.</p>
      </div>
    </div>
  )
}
