export const rooms = {
  listen: 'Demo', marketplace: 'Marketplace', supervisor: 'Supervisor', studio: 'Studio',
  campaigns: 'Campaigns', projects: 'Projects', library: 'Library', publish: 'Publish',
  dashboard: 'Dashboard', verify: 'Verify', review: 'Client review', recut: 'Recut', developers: 'Developers',
}

export type Room = keyof typeof rooms
export type Exercise = {
  room: Room
  stems?: boolean
  panel?: number
  optional?: boolean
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
  id: 'demo' | 'produce' | 'publish' | 'review' | 'verify' | 'recut' | 'developers'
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
      title: 'Play Master A', room: 'listen', panel: 0, target: '.demo-track:first-child',
      action: 'Press play on the first record. Listen for the drums, bass and keys. Together they make the finished mix, or master.',
      tips: ['You can follow along silently with Next. These are historical Stellar Testnet purchases. No funds move during replay.'],
      observed: ['.demo-track:first-child[data-playing=true]', 'Master A is playing. Press again to pause.'],
    },
    {
      title: 'Compare Master B', room: 'listen', panel: 0, target: '.demo-track:nth-child(2)',
      action: 'Play the second record. The audio is identical down to the last sample. Can you send either recording to your client?',
      tips: ['Each file carries evidence of a different license. The client’s campaign determines which one you can use.'],
      observed: ['.demo-track:nth-child(2)[data-selected=true]', 'Master B selected. Its receipt is now shown below.'],
    },
    {
      title: 'Trace a payment', room: 'listen', panel: 0, target: '.demo-receipt .demo-link',
      action: 'Open View receipt. Look for three musician payouts from one Stellar checkout. Close the receipt to continue here.',
      tips: ['Check the payout wallets and add the amounts. They should match the purchase total. Replaying the transaction moves no funds.'],
    },
    {
      title: 'Check both licenses', room: 'listen', panel: 0, target: '.demo-next .fc-btn-primary',
      action: 'Choose Check both licenses or press Next. StemProof compares both files with the same independent brief.',
      tips: ['The client supplies the brief separately from the audio. It specifies the intended campaign, recipient and use date.'],
    },
    {
      title: 'Look at Payments', room: 'listen', panel: 1, target: '.demo-checks [data-check="settlement"]',
      action: 'Read across the row. Both payments settled. That tells you the musicians were paid, but which purchase covers this job?',
      tips: ['Each payment is checked against the payout instructions in its own signed agreement.'],
    },
    {
      title: 'Find the mismatch', room: 'listen', panel: 1, target: '.demo-checks [data-check="scope"]',
      action: 'Compare Campaign & rights. Only one purchase matches this brief. Hold the file with the wrong campaign, even though it sounds identical.',
      tips: ['A pass also depends on matching audio, valid signatures and documented payment. Read the reason beside each failure.'],
    },
    {
      title: 'Try another campaign', room: 'listen', panel: 1, target: '.demo-next .fc-btn-primary',
      action: 'Open the campaign switcher here or press Next. Keep an eye on which master passes.',
      tips: ['For real work, change the brief only when the client changes the intended use.'],
    },
    {
      title: 'Switch the brief', room: 'listen', panel: 2, target: '.demo-verdict [role=group], .demo-steps button:last-child',
      action: 'Choose Switch campaign. Select the second campaign and watch which master passes.',
      tips: [
        'The brief identifies the intended campaign, recipient and use date. The client supplies it independently of the audio.',
        'Switch back to the first campaign, then return to the second. The matching file changes even though both payments remain valid.',
      ],
      observed: ['.demo-verdict [role=group] button:nth-child(2)[aria-pressed=true]', 'Second brief selected. Check the new verdict above the payments.'],
    },
    {
      title: 'Change a single sample', room: 'listen', panel: 2, target: '.demo-tamper-row button, .demo-tamper-row',
      action: 'Under Switch campaign, choose Change one sample. Read the checks, then restore the master.',
      tips: [
        'This changes a local copy. Even an inaudible edit can break the match between the audio and the signed mix.',
        'Restore the file before saving a report. Use Offline example files under Listen to practice again in Verify.',
      ],
      observed: ['.demo-tamper-row.is-altered', 'Sample changed. Inspect the failing check, then restore the master.'],
    },
    {
      title: 'Keep the evidence', room: 'listen', panel: 2, target: '.study-report .downloads, .study-report h2',
      action: 'Check the campaign above the reports. Save the matching master’s report with the exact WAV and the brief you used.',
      tips: ['To try this offline, open Offline example files under Listen. Use those trust files only with the example.'],
    },
    {
      title: 'Choose the client’s file',
      question: 'Both payments pass. Which master can you deliver for this campaign?',
      choices: [
        ['Either file', 'Identical audio does not make the permissions interchangeable. Look at the campaign check.'],
        ['Only a master that passes every check', 'Right. Confirm the audio, signatures, payment and campaign coverage.'],
        ['Whichever file has the right name', 'Renaming a file leaves its signed campaign unchanged.'],
      ], answer: 1,
    },
  ],
}

const wallet: Lesson = {
  title: 'Choose a paying wallet', room: 'studio', optional: true, target: '.sg-wallet',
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
      title: 'Start from the client brief', room: 'campaigns', target: '.cp-file-drop, .cp-brief-chip, .cp-tools .fc-btn-primary, .cp-directory, .studio-heading',
      action: 'Choose New campaign. Import the client’s brief.json to keep the existing identifiers, or fill in the fields for a new job.',
      tips: [
        'Confirm the client, recipient, campaign and intended use date. Set a budget and note any required edits before choosing music.',
        'For a quick draft, start in Marketplace instead. You can import the brief during license review. Never rewrite a client’s brief just to make a file pass.',
      ],
    },
    {
      title: 'Identify the client', room: 'campaigns', optional: true, target: '.cp-form [name="client"]',
      action: 'When planning a new job, enter the client and campaign names. For an existing job, import its brief instead.',
      tips: ['Use the identifiers from the client so a future delivery matches the original job.'],
    },
    {
      title: 'Set the use date', room: 'campaigns', optional: true, target: '.cp-form [name="use"]',
      action: 'Enter the intended use date and time. Check it against each license window before paying.',
      tips: ['Ask the client to confirm the date before checkout.'],
    },
    {
      title: 'Plan the spend', room: 'campaigns', optional: true, target: '.cp-form [name="budget"]',
      action: 'Record a budget for this campaign. Check it against the proposed payments before licensing.',
      tips: ['A budget helps you track spend. You still need to review each checkout.'],
    },
    {
      title: 'Describe the edit', room: 'campaigns', optional: true, target: '.cp-form [name="requirements"]',
      action: 'List the duration, edits and delivery requirements. Save the plan when the details are correct.',
      tips: ['Note whether the client needs a short cut or permission to distribute the source recordings.'],
    },
    {
      title: 'Find an existing brief', room: 'campaigns', optional: true, target: '[aria-label="Search campaigns"]',
      action: 'Search by client, campaign or requirements. Open the matching job to review its projects.',
      tips: ['Confirm the campaign ID and recipient even when two jobs have similar names.'],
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
      title: 'Try a suggested prompt', room: 'supervisor', optional: true, target: '.sv-starters',
      action: 'Select a prompt to send it. Start with a music search if you want to explore the catalog.',
      tips: ['Keep client names and private campaign details out of chat.'],
    },
    {
      title: 'Revisit a conversation', room: 'supervisor', optional: true, target: '.sv-toolbar-actions button:first-child',
      action: 'Open History to return to a saved chat on this device. Close it to continue.',
      tips: ['Recheck prices, permissions and availability before buying from a previous suggestion.'],
    },
    {
      title: 'Search the catalog', room: 'marketplace', target: 'input[aria-label="Search stems"], .mp-filter-top, .mp-error-band',
      action: 'Search by title or artist. Clear your search to bring back the full catalog.',
      tips: ['Check the brief’s budget and required edits before choosing a recording.'],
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
      title: 'Choose your filters', room: 'marketplace', optional: true, target: '.mp-perm-filter, .mp-filter-grid',
      action: 'Select the edits your mix needs. Clear a filter if the list becomes empty.',
      tips: ['Match the currency across all recordings you plan to license together.'],
    },
    {
      title: 'Hear the parts of a mix', room: 'marketplace', target: '.mp-card-sleeve-wrap button, .mp-empty, .mp-error-band, .mp-filter-top', stems: true,
      action: 'A stem is a single recorded part. Play a cover to hear its preview. Open Tips to solo each part of the Northstar mix.',
      tips: ['Each recording has its own terms. A mix with three stems needs permission for all three, even when one sits quietly in the background.'],
    },
    {
      title: 'Read the terms before adding', room: 'marketplace', optional: true, target: '.mp-card .mp-rights summary',
      action: 'Expand Terms on a recording. Check locked edits, expiry, credit and distribution rights.',
      tips: [
        'Choose Add to Studio on a licensable stem. Pick the current mix or a new project. Preview-only recordings cannot be checked out.',
        'Add drums, bass and keys in one currency to try a three-way payout. Repeating one recording in several clips still charges it once.',
      ],
      observed: ['.mp-card .mp-rights[open]', 'Terms open. Check that the license permits your planned edits.'],
    },
    {
      title: 'Add a recording', room: 'marketplace', optional: true, target: '.mp-add-studio-btn',
      action: 'Choose Add to Studio. Pick a destination for the stem or close the dialog to keep browsing.',
      tips: ['Try drums, bass and keys together. You can adjust the mix before spending anything.'],
    },
    {
      title: 'Start with a recording', room: 'studio', target: '.ar-file, .ar-import, .ar-project',
      action: 'Add a 48 kHz, 16-bit PCM WAV for a private draft. Once a clip appears, Next will guide you through the timeline.',
      tips: ['For a video score, add an MP4 or WebM. Private recordings need to be registered or replaced before licensing.'],
    },
    {
      title: 'Browse licensed stems', room: 'studio', optional: true, target: '.arrange .ar-import button',
      action: 'Browse recordings opens Marketplace. Choose Add to Studio there to bring a stem back into this mix.',
      tips: ['If the timeline is empty, add a recording first to unlock mixing and export controls.'],
    },
    {
      title: 'Arrange the mix', room: 'studio', optional: true, target: '.ar-clip',
      action: 'Select a clip to reveal its timing and edit controls. Each clip places part of a recording on the timeline.',
      tips: [
        'Use Browse recordings if the timeline is empty. Local 48 kHz, 16-bit PCM WAVs work for drafts. Register your own recordings or replace private files before licensing.',
        'For a video score, add an MP4 or WebM and line up clips with the picture. Keep the video and cue sheet separately from the WAV.',
      ],
      observed: ['.ar-edit', 'Clip controls are open. Check for restricted edits after each change.'],
    },
    {
      title: 'Set the clip timing', room: 'studio', optional: true, target: '.ar-edit input, .ar-edit',
      action: 'Set the clip start in seconds. Listen for the downbeat and adjust the fades at the edges.',
      tips: ['Keep In before Out. A restricted edit needs permission or a compatible replacement.'],
    },
    {
      title: 'Balance the channels', room: 'studio', optional: true, target: '.ar-slider',
      action: 'Move the channel slider in small steps. Listen to the whole mix again after each adjustment.',
      tips: ['Solo a channel to check a part in isolation, then turn solo off to hear it in context.'],
    },
    {
      title: 'Resolve restricted edits', room: 'studio', optional: true, target: '.ar-repair:has(button)',
      action: 'For private audio you own, choose Register as mine. For a restricted edit, reset the change or choose Find compatible.',
      tips: [
        'Review the replacement’s duration, price and permissions. Listen again to the new part alongside the other channels.',
        'If available, Request permission asks for different terms. Wait for approval before using an edit outside the signed grant.',
      ],
    },
    {
      title: 'Listen to a draft', room: 'studio', optional: true, target: '.ar-export button:first-child:not([data-tutorial])',
      action: 'Render draft creates a listening copy. Keep it separate from the licensed delivery.',
      tips: ['A draft lets the client hear the arrangement. It carries no license or payment evidence.'],
    },
    {
      title: 'Save a version for review', room: 'studio', target: '[data-tutorial="projects"]',
      action: 'Open Mix projects, name the version and choose Save version. Reopen saved mixes from Projects.',
      tips: [
        'Render draft makes a listening copy without license evidence. Client review lets you share a draft with a connected wallet. Check which version you attach.',
        'Anyone with the private link can access its contents. Set an expiry, share only with reviewers and revoke access when the review ends.',
      ],
    },
    wallet,
    {
      title: 'Review the split', room: 'studio', optional: true, target: '.license-payouts, [data-tutorial="checkout"]',
      action: 'Choose Review licenses. Import the brief and check the intended UTC time against every license window.',
      tips: [
        'Match each payout wallet, amount and currency to its recording. Your own stems cost zero. Check the total before network fees.',
        'Resolve any warnings. Confirm the campaign and recipient only after checking both. Stop before License mix if you are just practicing.',
      ],
      observed: ['.license-payouts', 'Payouts are visible. Compare the total with your budget before signing.'],
    },
    {
      title: 'Sign once and track delivery', room: 'studio', optional: true, target: '.license-flow, [data-tutorial="checkout"]',
      action: 'When ready, choose License mix and review each wallet prompt. Follow Prepare master through settlement and export.',
      tips: [
        'The purchase pays the musicians together. StemProof checks the receipt, retrieves the lossless originals and prepares the licensed master. Save a protected order backup and its passphrase separately.',
        'If interrupted, reconnect the original wallet. Check Pending order or Library and resume the existing delivery before considering another purchase.',
      ],
    },
    {
      title: 'Hand off the right files', room: 'studio', optional: true, target: '.license-flow, .ar-files',
      action: 'Open Licensed export. Send a listening WAV for playback or share a licensed review link for the approved version.',
      tips: [
        'For authorized verification, provide the private licensed WAV or the listening WAV with its matching .stpf backup. The private delivery ZIP contains original recordings.',
        'Ask the editor to obtain the brief and trust files independently. A listening copy alone cannot prove payment or permissions.',
      ],
    },
    {
      title: 'Start a project', room: 'projects', target: 'a.fc-btn[href="#studio"], .proj-start',
      action: 'Open Studio to start a mix. Add a recording and save a version under Mix projects to find it here later.',
      tips: ['Wait for your mix to finish saving before closing Studio. Keep a backup of important drafts.'],
    },
    {
      title: 'Reopen a saved project', room: 'projects', optional: true, target: 'input[aria-label="Search projects"]',
      action: 'Search Projects by title, client or campaign. Open a draft and check the selected version in Mix projects.',
      tips: [
        'Wait for the local save before leaving Studio. If autosave pauses because another tab changed the mix, compare the drafts and keep a copy before discarding changes.',
        'Archive inactive projects to clear your list. Restore one from the archived view. Keep a separate backup of each important arrangement and its private audio.',
      ],
    },
    {
      title: 'Find archived projects', room: 'projects', optional: true, target: '[aria-label="Project status"]',
      action: 'Switch between Active and Archived. Restore a project before continuing work on it.',
      tips: ['Keep a separate backup of important drafts and private audio.'],
    },
    {
      title: 'Start from the catalog', room: 'projects', optional: true, target: '.proj-start a[href="#marketplace"]',
      action: 'Browse Marketplace to find a recording, or add a private WAV in Studio. Your saved projects will appear here.',
      tips: ['Guest drafts stay on this device. Reopen a saved version to check it before sharing.'],
    },
    {
      title: 'Return for a new campaign', room: 'library', target: '.lib-section .lib-group-head, .sg-wallet, .lib-recovery-strip, .studio-heading',
      action: 'Open Library with the paying wallet. Find the order, check its status and inspect its license dates.',
      tips: [
        'For recovery, an encrypted .sporder needs its passphrase and original wallet. A .spmix restores an arrangement without its license history.',
        'For a different campaign, use the new brief and a separate checkout. Check the new delivery in Verify even if the mix sounds identical.',
      ],
    },
    {
      title: 'Recover a purchase', room: 'library', optional: true, target: '.lib-recovery-strip a, .lib-recovery-card-actions',
      action: 'Open the backup tools to import an encrypted order. Use the original wallet and check settlement before resuming.',
      tips: ['A .sporder restores an order. A .spmix restores a draft without purchase history.'],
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
      title: 'Prepare an original', room: 'publish', target: '.pub-drop-cta, .pub-wave-transport, .pub-path, .pub-section-card',
      action: 'Choose recording and select a mono or stereo recording you control, up to 120 seconds long.',
      tips: [
        'Use WAV, FLAC, AIFF, MP3 or OGG. StemProof prepares 48 kHz, 16-bit audio locally. The file stays on this device until you sign.',
        'Play the preview. Check the peak and loudness. If it clips, fix the source, replace the file and listen again before continuing.',
      ],
      observed: ['.pub-wave-transport', 'Preview prepared. Check the levels and choose Continue to details.'],
    },
    {
      title: 'Check the preview', room: 'publish', optional: true, target: '.pub-telemetry',
      action: 'Check the peak and loudness. If the recording clips, replace the file before you continue.',
      tips: ['Listen through the start and end for unwanted silence or abrupt cuts.'],
    },
    {
      title: 'Open recording details', room: 'publish', optional: true, target: '.pub-stage-foot-solo .fc-btn-primary',
      action: 'Choose Continue to details to enter credits and pricing. Your recording stays on this device until you sign.',
      tips: ['Check the artist name, tempo and key against your original recording.'],
    },
    {
      title: 'Credit the artist', room: 'publish', optional: true, target: 'input[name="artist"]',
      action: 'Enter the artist name exactly as it should appear on the listing.',
      tips: ['Check all contributors’ permissions before you publish.'],
    },
    {
      title: 'Set the price', room: 'publish', optional: true, target: '.pub-price-wrap input',
      action: 'Enter a positive price for the recording and confirm the currency before continuing.',
      tips: [
        'Check the currency and payout destination. The end date starts at midnight UTC, so the final usable day is the day before.',
        'Review genre, tempo and key to help producers find the track. Check the listing preview before continuing to rights and terms.',
      ],
      observed: ['.pub-price-wrap input:valid:not(:placeholder-shown)', 'Price entered. Check the currency and end date.'],
    },
    {
      title: 'Set the license window', room: 'publish', optional: true, target: 'input[name="end"]',
      action: 'Choose a future end date. The window ends at midnight UTC at the start of that day.',
      tips: ['The final usable day is the day before the end date.'],
    },
    {
      title: 'Open rights and terms', room: 'publish', optional: true, target: '.pub-stage-foot:not(.pub-stage-foot-solo) > .fc-btn-primary',
      action: 'Choose Continue to rights & terms after checking the price, credit and dates. The next step lets you set permissions.',
      tips: ['You can go back to correct a field before publishing.'],
    },
    {
      title: 'Specify the allowed edits', room: 'publish', optional: true, target: '.pub-rights-set',
      action: 'Choose only the edits you authorize. Read or write the agreement for distribution and source handoff.',
      tips: [
        'For example, enable gain and fades if the producer can change levels. Leave edits you cannot grant unchecked.',
        'Review any standard terms you insert. Check samples and contributor permissions yourself before confirming that you control these rights.',
      ],
      observed: ['.pub-rights-set input:checked', 'At least one edit is selected. Review each permission before signing.'],
    },
    {
      title: 'Write the agreement', room: 'publish', optional: true, target: '.pub-agreement-block',
      action: 'Explain where a buyer may distribute the mix and who may receive the source files. Review the wording before you sign.',
      tips: ['If you insert standard terms, read them in full and adapt them to the rights you can grant.'],
    },
    {
      title: 'Confirm the rights', room: 'publish', optional: true, target: '.pub-consent',
      action: 'Check the rights statement only if you control this recording and can authorize the selected edits.',
      tips: ['Resolve any missing sample clearances or contributor permissions before publishing.'],
    },
    {
      title: 'Sign the public grant', room: 'publish', target: '.pub-preview-wallet, .sg-wallet, .pub-path, .pub-drop-cta',
      action: 'Connect your payout wallet and compare its address with the listing. Only sign when ready to publish.',
      tips: [
        'Testnet wallet creates a funded browser account. Keep access to that account. Testnet payments have no cash value.',
        'Confirm your rights and review each signing prompt. The grant and marked preview become public. Buyers unlock the protected original after settlement.',
      ],
    },
    {
      title: 'Manage listings and payouts', room: 'dashboard', target: '[aria-label="Dashboard view"], .sg-wallet, .studio-heading',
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
      title: 'Find the exact moment', room: 'review', optional: true, target: '[aria-label="Playback position"]',
      action: 'Move the playhead to the sound you want to discuss. Pause there before writing your comment.',
      tips: ['Open a timestamp in Comments to hear that part again.'],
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
      title: 'Gather independent evidence', room: 'verify', target: '.review-multi-link, .review-steps .trust-toolbar, .trust-details-bar, .review-verdict',
      action: 'Use select multiple files for the WAV, the client’s brief.json and a trusted .spteam review kit. Obtain the brief and kit independently.',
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
      title: 'Match the client brief', room: 'verify', optional: true, target: '.review-steps section:first-child .trust-toolbar',
      action: 'Load the campaign brief you received directly from the client. Confirm the campaign, recipient and intended use.',
      tips: ['A brief from the producer needs independent confirmation before you rely on it.'],
    },
    {
      title: 'Add the review kit', room: 'verify', optional: true, target: '.review-steps section:nth-child(2) .trust-toolbar',
      action: 'Open the .spteam file from a trusted source. You can also supply the policy and validators separately.',
      tips: ['If the trust files are missing, obtain them before treating a result as clearance.'],
    },
    {
      title: 'Read all six checks', room: 'verify', optional: true, target: '.review-verdict',
      action: 'Read the verdict, then open Checks and inspect the details of any failure or unknown result.',
      tips: [
        'Check structure, reconstructed audio, recognized signers, signatures, campaign permissions and settlement. Compare the permitted dates and edits with the job.',
        'Pass covers the checked evidence for this use. Fail means a check contradicted it. Unknown means there is not enough evidence. Hold delivery for either and request the missing or corrected material.',
      ],
    },
    {
      title: 'Trace the transfers', room: 'verify', optional: true, target: '.inspect-views [role="tab"]:nth-child(2)',
      action: 'Open Payments. Match each transfer to the musician, asset and amount in the order.',
      tips: ['Check that the musician payouts add up to the checkout total.'],
    },
    {
      title: 'Read the grants', room: 'verify', optional: true, target: '.inspect-views [role="tab"]:nth-child(3)',
      action: 'Open Agreements. Check that each recording allows your planned edits and distribution.',
      tips: ['A paid license may still prohibit your intended use.'],
    },
    {
      title: 'Compare the payments and rights', room: 'verify', optional: true, target: '.master-switch, .review-first button, .vt-more-quick > button:first-child',
      action: 'Use Compare another mix to check two files against one brief. Look for the campaign match even when both payments pass.',
      tips: [
        'Match transfers to musicians and check the settlement asset. Read the signed permissions for the selected recording.',
        'If a campaign fails, ask for the right license. Switching a brief is only appropriate when the client changes the intended use.',
      ],
      observed: ['.master-switch', 'Two masters are available. Switch between them before choosing a report.'],
    },
    {
      title: 'Save the evidence', room: 'verify', optional: true, target: '.downloads, .review-verdict',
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
      title: 'Verify the original', room: 'recut', target: '.rc-file-row:has([aria-label="Production WAV"]), .rc-verified-head',
      observed: ['.rc-verified', 'Original checked. Review the edit permissions before selecting a passage.'],
      action: 'Browse for the original licensed WAV. Use a recording at least six seconds long.',
      tips: ['Use an original at least six seconds long. Check the recipient and dates.', 'If any grant blocks a cut, stop and request permission or a different licensed mix.'],
    },
    {
      title: 'Pair the backup', room: 'recut', optional: true, target: '.rc-file-row:has([aria-label="Private evidence backup"])',
      action: 'If the WAV is a listening copy, add the matching private .stpf backup. Skip this for a WAV with embedded evidence.',
      tips: ['Keep the backup private. It contains original recordings and signed agreements.'],
    },
    {
      title: 'Load the client brief', room: 'recut', optional: true, target: '.rc-file-row:has([aria-label="Client brief"])',
      action: 'Choose the brief supplied by the client. Check the recipient, campaign and intended use date.',
      tips: ['A file with identical audio may have been licensed for another campaign.'],
    },
    {
      title: 'Open a review kit', room: 'recut', optional: true, target: '.rc-loader-head label',
      action: 'Choose a trusted .spteam file to load both the policy and validator snapshot. You can also load them separately.',
      tips: ['Get these inputs from a trusted source independent of the delivery.'],
    },
    {
      title: 'Supply the policy', room: 'recut', optional: true, target: '.rc-file-row:not([data-loaded]):has([aria-label="Trust policy"])',
      action: 'If you have separate trust files, load the dated policy JSON here.',
      tips: ['Use the policy that applies to the deployment you are checking.'],
    },
    {
      title: 'Match the validators', room: 'recut', optional: true, target: '.rc-file-row:not([data-loaded]):has([aria-label="Validators"])',
      action: 'Choose the validators.toml snapshot that goes with your review policy.',
      tips: ['Wait for both trust inputs to show Loaded before verifying.'],
    },
    {
      title: 'Check editing rights', room: 'recut', target: '.rc-loader-foot button, .rc-verified-head',
      action: 'Choose Verify original after loading the files. Check that every license permits the cut.',
      tips: ['A payment for the original only covers edits allowed by its agreements.'],
    },
    {
      title: 'Choose the passage', room: 'recut', optional: true, target: '[aria-label="Move selection"]',
      action: 'Move the selection or set the start frame. Leave six seconds before the end of the recording.',
      tips: ['Preview the cut and check the editor identity.', 'Use the authorized signing method for this edition. If a wallet is required, open Studio with the paying wallet. Keep signing keys private.'],
    },
    {
      title: 'Deliver the edition', room: 'recut', optional: true, target: '.rc-download-grid, .rc-sign-card',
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

const developers: Course = {
  id: 'developers', title: 'Integrate verification',
  description: 'Check incoming files in your own workflow.',
  takeaway: 'Keep independent inputs and reports private.',
  lessons: [
    {
      title: 'Try the verifier', room: 'developers', target: '[aria-label="Input source"]',
      action: 'Choose Testnet replay or Local files. Switching the input source clears the current selection.',
      tips: ['Keep the report with the exact bytes you checked. An unknown result needs more evidence.'],
    },
    {
      title: 'Pick a master', room: 'developers', optional: true, target: '#dev-inputs .dev-choice-grid, #dev-inputs .dev-file-card',
      action: 'Choose a licensed master to inspect. For your own files, start with the original WAV.',
      tips: ['Keep private deliveries with authorized reviewers. The playground verifies the file locally.'],
    },
    {
      title: 'Compare campaign coverage', room: 'developers', optional: true, target: '#dev-inputs fieldset:last-of-type .dev-choice-grid',
      action: 'Switch the independent brief. Look for the change in campaign coverage in the verification result.',
      tips: ['Both payments remain valid when the client’s intended use changes.'],
    },
    {
      title: 'Test each check', room: 'developers', target: '[aria-label="Version 4 test vectors"] h2',
      action: 'Use the test vectors to inspect individual checks before integrating the full verifier.',
      tips: ['An individual check cannot clear a delivery. Verify the complete WAV separately.'],
    },
    {
      title: 'Download the SDK', room: 'developers', target: '.dev a[href$="verify.tgz"]',
      action: 'Download the SDK and compare it with the published checksum. Follow the integration guide for your environment.',
      tips: ['Rerun verification against the original files before release.'],
    },
  ],
}

export const courses = [demo, produce, publish, review, verify, recut, developers]
export const focusedCourses = { review, verify, recut }
export type TutorialScope = 'site' | keyof typeof focusedCourses
