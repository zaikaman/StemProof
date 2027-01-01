export const rooms = {
  listen: 'Demo', marketplace: 'Marketplace', supervisor: 'Supervisor', studio: 'Studio',
  campaigns: 'Campaigns', projects: 'Projects', library: 'Library', publish: 'Publish',
  dashboard: 'Dashboard', verify: 'Verify', review: 'Client review', recut: 'Recut',
}

export type Room = keyof typeof rooms
export type Exercise = {
  room: Room
  stems?: boolean
  target: string
  observed?: [selector: string, feedback: string]
  action: string
  tips: string[]
}
export type Challenge = {
  question: string
  choices: [label: string, feedback: string][]
  answer: number
}
export type Lesson = { title: string } & (Exercise | Challenge)
export type Course = {
  id: 'demo' | 'produce' | 'publish' | 'review' | 'verify' | 'recut'
  title: string
  description: string
  takeaway: string
  lessons: Lesson[]
}

const demo: Course = {
  id: 'demo', title: 'Try the guided demo',
  description: 'Compare two Testnet purchases without a wallet.',
  takeaway: 'When the brief changes, check both the campaign and the payment before choosing a master.',
  lessons: [
    {
      title: 'Listen to the two masters', room: 'listen', target: '.demo-records, .demo-steps',
      action: 'Choose Listen. Play Master A, then Master B, or go straight to Check both licenses.',
      tips: [
        'A master is the finished mix. Both files contain the same audio, down to the last sample.',
        'These are historical Stellar Testnet purchases. Replaying them moves no funds. Open View receipt to see who was paid.',
      ],
      observed: ['.demo-track:nth-child(2)[data-selected=true]', 'Master B selected. Compare its receipt with Master A.'],
    },
    {
      title: 'Trace a payment', room: 'listen', target: '.demo-checks, .demo-next .fc-btn-primary',
      action: 'Choose Compare. Open a Receipt and match the musician transfers to the checkout total.',
      tips: [
        'One Stellar transaction pays the three musicians together. Compare the amounts and payout wallets in each receipt.',
        'Close the receipt. Read across the Payments row, then find the check that fails for one master. A settled payment can still cover the wrong campaign.',
      ],
      observed: ['.demo-checks', 'Both sets of checks are visible. Look for the difference in campaign coverage.'],
    },
    {
      title: 'Switch the brief', room: 'listen', target: '.demo-verdict [role=group], .demo-steps button:last-child',
      action: 'Choose Switch campaign. Select the second campaign and watch which master passes.',
      tips: [
        'The brief identifies the intended campaign, recipient and use date. The client supplies it independently of the audio.',
        'Switch back to the first campaign, then return to the second. The matching file changes even though both payments remain valid.',
      ],
      observed: ['.demo-verdict [role=group] button:nth-child(2)[aria-pressed=true]', 'Second brief selected. Check the new verdict above the payments.'],
    },
    {
      title: 'Change a single sample', room: 'listen', target: '.demo-tamper-row, .demo-steps button:last-child',
      action: 'Under Switch campaign, choose Change one sample. Read the checks, then restore the master.',
      tips: [
        'This changes a local copy. Even an inaudible edit can break the match between the audio and the signed mix.',
        'Restore the file before saving a report. Use Offline example files under Listen to practice again in Verify.',
      ],
      observed: ['.demo-tamper-row.is-altered', 'Sample changed. Inspect the failing check, then restore the master.'],
    },
    {
      title: 'Choose the client’s file',
      question: 'Both payments pass. Only Master B matches the new brief and passes every other check. What can you deliver for this campaign?',
      choices: [
        ['Either file', 'Identical audio does not make the permissions interchangeable. Look at the campaign check.'],
        ['Master B', 'Right. B has the matching license. A’s payment is still valid for its own campaign.'],
        ['Master A with B’s filename', 'Renaming a file leaves its signed campaign unchanged.'],
      ], answer: 1,
    },
  ],
}

const wallet: Lesson = {
  title: 'Choose a paying wallet', room: 'studio', target: '.sg-wallet',
  action: 'Use Testnet wallet for a funded browser account or Connect wallet for an external Stellar wallet.',
  tips: [
    'Check the account and balance before signing. Testnet assets have no cash value. Keep XLM for network fees, even when paying in USDC.',
    'A session key stays in this browser after disconnecting. Clearing site data or replacing the key can permanently remove signing access.',
  ],
  observed: ['.sg-wallet-pill', 'A wallet is connected. Check that it is the account you intend to use.'],
}

const produce: Course = {
  id: 'produce', title: 'Mix and license a track',
  description: 'Find stems, pay musicians and deliver a signed WAV.',
  takeaway: 'Keep the licensed files, order backup and independent brief together in your project records. Check the license again for every new campaign.',
  lessons: [
    {
      title: 'Hear the parts of a mix', room: 'marketplace', target: '.mp-card-sleeve-wrap button, .mp-filter-top', stems: true,
      action: 'A stem is a single recorded part. Play the Northstar preview and solo each stem to hear what it contributes.',
      tips: ['Each recording has its own terms. A mix with three stems needs permission for all three, even when one sits quietly in the background.'],
    },
    {
      title: 'Start from the client brief', room: 'campaigns', target: '.studio-actions .fc-btn-primary, .cp-directory, .studio-heading',
      action: 'In Campaigns, choose New campaign to import the client’s brief.json or plan a new job.',
      tips: [
        'Confirm the client, recipient, campaign and intended use date. Set a budget and note any required edits before choosing music.',
        'For a quick draft, start in Marketplace instead. You can import the brief during license review. Never rewrite a client’s brief just to make a file pass.',
      ],
    },
    {
      title: 'Explore ideas with Supervisor', room: 'supervisor', target: '.supervisor textarea, .sv-starters, .sv-toolbar',
      action: 'In Preview, describe the sound, length and budget you want. Keep private client details out of the prompt.',
      tips: [
        'Try “Find a sparse rhythm for a 15-second ad.” Play the suggested mixes, check prices and choose Build and review licenses to save a new project. If suggestions are unavailable, use Marketplace.',
        'Preview lets you audition ideas. Agent purchases can spend an authorized budget. Stay in Preview to practice and review permissions before buying.',
      ],
      observed: ['.sv-options', 'Mix options are available. Compare the same passage in each one.'],
    },
    {
      title: 'Find a stem that fits', room: 'marketplace', target: '.mp-filter-top button[aria-expanded]',
      action: 'Open Filters. Choose the edits you need, then narrow by tempo, musical key, currency or price.',
      tips: [
        'Play a cover to audition the protected preview. Open the artist’s name to see more recordings.',
        'Save a favorite or use Collect to build a local shortlist. Clear filters if nothing matches. Supervisor can also suggest music from a description.',
      ],
      observed: ['.mp-filter-top button[aria-expanded=true]', 'Filters open. Try Gain and fades to find stems you can adjust.'],
    },
    {
      title: 'Read the terms before adding', room: 'marketplace', target: '.mp-card .mp-rights summary',
      action: 'Expand Terms on a recording. Check locked edits, expiry, credit and distribution rights.',
      tips: [
        'Choose Add to Studio on a licensable stem. Pick the current mix or a new project. Preview-only recordings cannot be checked out.',
        'Add drums, bass and keys in one currency to try a three-way payout. Repeating one recording in several clips still charges it once.',
      ],
      observed: ['.mp-card .mp-rights[open]', 'Terms open. Check that the license permits your planned edits.'],
    },
    {
      title: 'Arrange the mix', room: 'studio', target: '.ar-clip, .session-start',
      action: 'Select a clip. Adjust its start and fades, set channel levels and play the result.',
      tips: [
        'Use Browse recordings if the timeline is empty. Local 48 kHz, 16-bit PCM WAVs work for drafts. Register your own recordings or replace private files before licensing.',
        'For a video score, add an MP4 or WebM and line up clips with the picture. Keep the video and cue sheet separately from the WAV.',
      ],
      observed: ['.ar-edit', 'Clip controls are open. Check for restricted edits after each change.'],
    },
    {
      title: 'Resolve restricted edits', room: 'studio', target: '.ar-repair, .ar-clip, .session-start',
      action: 'Select a restricted clip. Reset the flagged change or choose Find compatible for a replacement.',
      tips: [
        'Review the replacement’s duration, price and permissions. Listen again to the new part alongside the other channels.',
        'If available, Request permission asks for different terms. Wait for approval before using an edit outside the signed grant.',
      ],
    },
    {
      title: 'Save a version for review', room: 'studio', target: '[data-tutorial="projects"]',
      action: 'Open Mix projects, name the version and choose Save version. Reopen saved mixes from Projects.',
      tips: [
        'Render draft makes a listening copy without license evidence. Client review lets you share a draft with a connected wallet. Check which version you attach.',
        'Anyone with the private link can access its contents. Set an expiry, share only with reviewers and revoke access when the review ends.',
      ],
    },
    {
      title: 'Reopen a saved project', room: 'projects', target: 'input[aria-label="Search projects"], a.fc-btn[href="#studio"]',
      action: 'Search Projects by title, client or campaign. Open a draft and check the selected version in Mix projects.',
      tips: [
        'Wait for the local save before leaving Studio. If autosave pauses because another tab changed the mix, compare the drafts and keep a copy before discarding changes.',
        'Archive inactive projects to clear your list. Restore one from the archived view. Keep a separate backup of each important arrangement and its private audio.',
      ],
    },
    wallet,
    {
      title: 'Review the split', room: 'studio', target: '.license-payouts, [data-tutorial="checkout"], .ar-clip, .session-start',
      action: 'Choose Review licenses. Import the brief and check the intended UTC time against every license window.',
      tips: [
        'Match each payout wallet, amount and currency to its recording. Your own stems cost zero. Check the total before network fees.',
        'Resolve any warnings. Confirm the campaign and recipient only after checking both. Stop before License mix if you are just practicing.',
      ],
      observed: ['.license-payouts', 'Payouts are visible. Compare the total with your budget before signing.'],
    },
    {
      title: 'Sign once and track delivery', room: 'studio', target: '.license-flow, [data-tutorial="checkout"], .ar-project',
      action: 'When ready, choose License mix and review each wallet prompt. Follow Prepare master through settlement and export.',
      tips: [
        'The purchase pays the musicians together. StemProof checks the receipt, retrieves the lossless originals and prepares the licensed master. Save a protected order backup and its passphrase separately.',
        'If interrupted, reconnect the original wallet. Check Pending order or Library and resume the existing delivery before considering another purchase.',
      ],
    },
    {
      title: 'Hand off the right files', room: 'studio', target: '.license-flow, .ar-import, .ar-project',
      action: 'Open Licensed export. Send a listening WAV for playback or share a licensed review link for the approved version.',
      tips: [
        'For authorized verification, provide the private licensed WAV or the listening WAV with its matching .stpf backup. The private delivery ZIP contains original recordings.',
        'Ask the editor to obtain the brief and trust files independently. A listening copy alone cannot prove payment or permissions.',
      ],
    },
    {
      title: 'Return for a new campaign', room: 'library', target: '.lib-section, .lib-recovery-strip, .studio-heading',
      action: 'Open Library with the paying wallet. Find the order, check its status and inspect its license dates.',
      tips: [
        'For recovery, an encrypted .sporder needs its passphrase and original wallet. A .spmix restores an arrangement without its license history.',
        'For a different campaign, use the new brief and a separate checkout. Check the new delivery in Verify even if the mix sounds identical.',
      ],
    },
    {
      title: 'Check the order before paying',
      question: 'The browser closed after you signed. You have no WAV yet. What should you do first?',
      choices: [
        ['Check the existing order with the paying wallet', 'Right. Look for settlement and resume delivery if available. This avoids paying twice.'],
        ['Start a second checkout', 'The first transaction may have settled. Check its status before creating another one.'],
        ['Send the rendered draft', 'A draft contains no license or payment evidence.'],
      ], answer: 0,
    },
  ],
}

const publish: Course = {
  id: 'publish', title: 'Publish a recording',
  description: 'Set a price, grant edit rights and track payouts.',
  takeaway: 'Keep a copy of your original and the terms you signed. Use the payout wallet to manage future sales.',
  lessons: [
    {
      title: 'Prepare an original', room: 'publish', target: '.pub-drop-cta, .pub-mastering, .pub-section-card',
      action: 'Choose recording and select a mono or stereo recording you control, up to 120 seconds long.',
      tips: [
        'Use WAV, FLAC, AIFF, MP3 or OGG. StemProof prepares 48 kHz, 16-bit audio locally. The file stays on this device until you sign.',
        'Play the preview. Check the peak and loudness. If it clips, fix the source, replace the file and listen again before continuing.',
      ],
      observed: ['.pub-wave-transport', 'Preview prepared. Check the levels and choose Continue to details.'],
    },
    {
      title: 'Set the price and window', room: 'publish', target: '.pub-price-wrap input, .pub-stage-foot, .pub-drop-cta',
      action: 'Continue to details. Enter your artist credit, a positive price and a future end date.',
      tips: [
        'Check the currency and payout destination. The end date starts at midnight UTC, so the final usable day is the day before.',
        'Review genre, tempo and key to help producers find the track. Check the listing preview before continuing to rights and terms.',
      ],
      observed: ['.pub-price-wrap input:valid:not(:placeholder-shown)', 'Price entered. Check the currency and end date.'],
    },
    {
      title: 'Specify the allowed edits', room: 'publish', target: '.pub-rights-set, .pub-stage-foot, .pub-drop-cta',
      action: 'Choose only the edits you authorize. Read or write the agreement for distribution and source handoff.',
      tips: [
        'For example, enable gain and fades if the producer can change levels. Leave edits you cannot grant unchecked.',
        'Review any standard terms you insert. Check samples and contributor permissions yourself before confirming that you control these rights.',
      ],
      observed: ['.pub-rights-set input:checked', 'At least one edit is selected. Review each permission before signing.'],
    },
    {
      ...wallet, title: 'Sign the public grant', room: 'publish', target: '.pub-preview-wallet, .sg-wallet',
      action: 'Connect your payout wallet and compare its address with the listing. Only sign when ready to publish.',
      tips: [
        'Testnet wallet creates a funded browser account. Keep access to that account. Testnet payments have no cash value.',
        'Confirm your rights and review each signing prompt. The grant and marked preview become public. Buyers unlock the protected original after settlement.',
      ],
    },
    {
      title: 'Manage listings and payouts', room: 'dashboard', target: '[aria-label="Dashboard view"], .studio-heading',
      action: 'Open Dashboard with the payout wallet. Check Listings, then open Payouts to inspect a settled sale.',
      tips: [
        'Match the amount, asset and order to the transaction. Use Best sellers to compare recordings and update your public profile.',
        'Unlist to stop new catalog sales. Publish updated terms for future purchases. Existing licenses keep their signed terms.',
      ],
      observed: ['.md-history[aria-label="Payouts"]', 'Payouts open. Filter by date and asset to find a sale.'],
    },
    {
      title: 'Change the terms',
      question: 'A buyer licensed your stem yesterday. Today you unlist it. What happens to yesterday’s license?',
      choices: [
        ['It expires immediately', 'Unlisting stops future catalog sales. The existing license keeps its own expiry.'],
        ['It adopts the next listing’s terms', 'New terms apply to new purchases. The previous agreement was already signed.'],
        ['It keeps the terms the buyer signed', 'Right. The original agreement and license window still apply.'],
      ], answer: 2,
    },
  ],
}

const review: Course = {
  id: 'review', title: 'Review a client mix',
  description: 'Leave timed notes and check the approved version.',
  takeaway: 'Keep your decision receipt. Match the approved version to the licensed delivery before using it.',
  lessons: [
    {
      title: 'Open the private review', room: 'review', target: '.cr-heading',
      action: 'Open the producer’s private link. Check the project name, campaign and expiry. No wallet is needed.',
      tips: [
        'Anyone with the link can access the material it includes. Keep it private. Ask for a fresh link if the review is unavailable.',
        'Check the last refresh time. Retry a failed refresh before deciding so you see the latest feedback and approval.',
      ],
    },
    {
      title: 'Compare versions', room: 'review', target: '[aria-label="Mix versions"], [aria-label="Playback position"]',
      action: 'Play a section and switch versions at the same point. Check the selected version label.',
      tips: [
        'If there is only one version, use the waveform or playback slider to locate the moment you want to discuss.',
        'Look for existing pins and open Comments. Choose a timestamp to jump back to the passage before replying.',
      ],
      observed: ['[aria-label="Mix versions"] button:nth-child(n+2)[aria-pressed=true]', 'Another version is selected. Notes and decisions apply to this version.'],
    },
    {
      title: 'Leave a precise note', room: 'review', target: '.cr-columns input[maxlength="1500"], .cr-review-bar',
      action: 'Under Listen, pause at the edit. Enter your name and comment, then check the timestamp on Post.',
      tips: [
        'Describe what to change and why. For example, “Lower the drums here so the first word comes through.” Post only when ready to share.',
        'Open Comments to reply, resolve a finished thread or reopen one. Switch back to Listen before deciding.',
      ],
      observed: ['[aria-label="Review view"] button:nth-child(2)[aria-pressed=true]', 'Comments open. Check the version name above the thread.'],
    },
    {
      title: 'Record the decision', room: 'review', target: '.cr-columns section:last-child, .cr-review-bar',
      action: 'Under Listen, check the version next to Decision. Add a note and choose Approve or Request changes when ready.',
      tips: [
        'A decision is visible to other reviewers. Save the signed JSON receipt and keep the exact reviewed WAV when available.',
        'Check Decision history if someone supersedes your decision. Approval records creative sign-off. It does not grant a license.',
      ],
    },
    {
      title: 'Check the licensed delivery', room: 'review', target: '[aria-label="Review view"]',
      action: 'Open Delivery if authorized. Match the licensed version to the approval before downloading.',
      tips: [
        'If they differ, leave downloads locked and ask the producer to license the approved version. If Delivery is missing, request a licensed link.',
        'Use the listening WAV for playback. Keep private files restricted to authorized recipients. Confirm the brief and review kit independently before verification.',
      ],
      observed: ['[aria-label="Review view"] button:nth-child(3)[aria-pressed=true]', 'Delivery open. Check for a mismatch before downloading.'],
    },
    {
      title: 'Spot a version mismatch',
      question: 'The team approved version 3, but the link licenses version 2. What should happen next?',
      choices: [
        ['Ask for a licensed delivery of version 3', 'Right. The approved version and licensed version must match.'],
        ['Send version 2 because it has a license', 'The team approved a different version. Check both labels.'],
        ['Send version 3 with the approval receipt', 'Creative approval does not prove permission or payment.'],
      ], answer: 0,
    },
  ],
}

const verify: Course = {
  id: 'verify', title: 'Verify a WAV offline',
  description: 'Check a delivery against the brief and save evidence.',
  takeaway: 'Keep the report with its exact WAV, independent brief and trusted review inputs. A pass cannot establish copyright ownership or clear undisclosed samples.',
  lessons: [
    {
      title: 'Gather independent evidence', room: 'verify', target: '.review-steps, .review-multi-link, .trust-details-bar, .review-verdict',
      action: 'Get brief.json from the client and a .spteam review kit from a trusted source before going offline.',
      tips: [
        'The brief names the intended use. The kit supplies the review policy and trusted validators. You can also load policy.json and validators.toml separately.',
        'Save verifier.html before disconnecting. Use select multiple files to load your inputs together. For practice, use Offline example files from Demo. Example trust files are for the example only.',
      ],
      observed: ['.trust-pill.loaded', 'An input is loaded. Check the campaign and source of your trust files.'],
    },
    {
      title: 'Load the master', room: 'verify', target: '.record-drop, .review-source, .review-verdict',
      action: 'Drop the private licensed WAV onto the record or use the file picker. Add the independent brief and review kit.',
      tips: [
        'For a listening WAV, include its matching private .stpf backup. Use select multiple files to load the set. A stripped WAV alone cannot identify the purchase.',
        'If evidence is missing, ask for the private WAV or matching backup. Keep original recordings and agreements private.',
      ],
      observed: ['.review-verdict', 'A result is available. Read its reason before using the file.'],
    },
    {
      title: 'Read all six checks', room: 'verify', target: '.review-verdict, .review-source',
      action: 'Read the verdict, then open Checks and inspect the details of any failure or unknown result.',
      tips: [
        'Check structure, reconstructed audio, recognized signers, signatures, campaign permissions and settlement. Compare the permitted dates and edits with the job.',
        'Pass covers the checked evidence for this use. Fail means a check contradicted it. Unknown means there is not enough evidence. Hold delivery for either and request the missing or corrected material.',
      ],
    },
    {
      title: 'Compare the payments and rights', room: 'verify', target: '.master-switch, .review-verdict, .vt-more',
      action: 'Use Compare another mix with the same brief. Select each master to inspect Payments and Agreements.',
      tips: [
        'Match transfers to musicians and check the settlement asset. Read the signed permissions for the selected recording.',
        'If a campaign fails, ask for the right license. Switching a brief is only appropriate when the client changes the intended use.',
      ],
      observed: ['.master-switch', 'Two masters are available. Switch between them before choosing a report.'],
    },
    {
      title: 'Save the evidence', room: 'verify', target: '.downloads, .review-verdict, .review-source',
      action: 'Select the correct master before saving its JSON report or a private PDF when available.',
      tips: [
        'Keep the exact file, independent inputs and report for reproducibility. A PDF may contain private agreement text. Review the contents before sharing.',
        'For a shorter edition, check editing permissions in Editor. A manual trim changes the audio and needs fresh evidence.',
      ],
    },
    {
      title: 'Handle missing proof',
      question: 'The listening WAV sounds right, but the result is Unknown because the evidence is missing. Can you clear it?',
      choices: [
        ['Yes, the client approved the audio', 'Approval describes a creative decision. It does not verify the license.'],
        ['Wait for the private WAV or matching backup', 'Right. Load it with your independent inputs, then check the result again.'],
        ['Try another campaign until it passes', 'The client’s actual intended use determines which brief to check.'],
      ], answer: 1,
    },
  ],
}

const recut: Course = {
  id: 'recut', title: 'Make a six-second edition',
  description: 'Verify the original and check editing permission.',
  takeaway: 'Keep the signed recut separate from the original. Verify the new edition before delivery.',
  lessons: [
    {
      title: 'Verify the original', room: 'recut', target: '.rc-loader, .rc-verified',
      observed: ['.rc-verified', 'Original checked. Review the edit permissions before selecting a passage.'],
      action: 'Open Recut. Load the private original, independent brief and trusted review files. Choose Verify original.',
      tips: ['Use an original at least six seconds long. Check the recipient and dates.', 'If any grant blocks a cut, stop and request permission or a different licensed mix.'],
    },
    {
      title: 'Choose the passage', room: 'recut', target: '[aria-label="Move selection"], .rc-loader',
      action: 'Move the selection or set the start frame. Leave six seconds before the end of the recording.',
      tips: ['Preview the cut and check the editor identity.', 'Use the authorized signing method for this edition. If a wallet is required, open Studio with the paying wallet. Keep signing keys private.'],
    },
    {
      title: 'Deliver the edition', room: 'recut', target: '.rc-download-grid, .rc-sign-card, .rc-loader, .rc-verified',
      action: 'After signing, check for Verified recut before downloading the new edition.',
      tips: ['Use the listening WAV for playback. Keep the private licensed WAV and matching evidence backup for authorized reviewers.', 'Check the new file against the original campaign brief in Verify.'],
    },
    {
      title: 'Check the cut',
      question: 'The original passes verification, but one musician prohibits the edit. Can you reuse the payment for this cut?',
      choices: [
        ['Yes, because the original passed', 'A passing original does not authorize every possible edit.'],
        ['No, obtain permission or another licensed mix', 'Right. Every required grant must cover the cut.'],
      ], answer: 1,
    },
  ],
}

export const courses = [demo, produce, publish, review, verify, recut]
export const focusedCourses = { review, verify, recut }
export type TutorialScope = 'site' | keyof typeof focusedCourses
