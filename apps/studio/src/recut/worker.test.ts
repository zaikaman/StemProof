import { afterEach, expect, test, vi } from 'vitest'

const controls = vi.hoisted(() => ({
  initSync: vi.fn(),
  openOriginal: vi.fn(),
  prepareRecut: vi.fn(),
  saveRecut: vi.fn(),
}))

vi.mock('@stemproof/generated/stemproof.js', () => ({
  initSync: controls.initSync,
  BindingError: class BindingError extends Error {
    code = 0
    free() {}
  },
}))
vi.mock('./open', () => ({ openOriginal: controls.openOriginal }))
vi.mock('./session', () => ({ prepareRecut: controls.prepareRecut }))
vi.mock('./save', () => ({ saveRecut: controls.saveRecut }))

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

function setSelf() {
  const posted: unknown[] = []
  const self = {
    onmessage: undefined as undefined | ((event: { data: unknown }) => Promise<void>),
    postMessage: vi.fn((message: unknown) => posted.push(message)),
  }
  vi.stubGlobal('self', self)
  return { self, posted }
}

function file(name: string, content = name) {
  return new File([new TextEncoder().encode(content)], name)
}

test('recut worker validates requests, opens originals, previews cuts and saves signatures', async () => {
  const { self, posted } = setSelf()
  await import('./worker')
  const handler = self.onmessage!
  const request = (payload: unknown, wasmModule?: WebAssembly.Module) =>
    handler({ data: { id: 1, request: payload, ...(wasmModule ? { wasmModule } : {}) } })

  await request({ action: 'open', files: {} })
  expect(posted.at(-1)).toMatchObject({ id: 1, result: { action: 'error', detail: 'Missing WASM module' } })

  await request({ action: 'cut', start: 0 }, {} as WebAssembly.Module)
  expect(controls.initSync).toHaveBeenCalledOnce()
  expect(posted.at(-1)).toMatchObject({ result: { action: 'error', detail: 'Verify the original again.' } })

  const files = {
    wav: file('wav'),
    backup: file('backup'),
    brief: file('brief'),
    policy: file('policy'),
    validators: file('validators'),
  }
  controls.openOriginal.mockImplementation(async (input: {
    wav: Uint8Array
    backup?: Uint8Array
    brief: Uint8Array
    policy: Uint8Array
  }) => {
    expect(input.wav).toEqual(new TextEncoder().encode('wav'))
    if (input.backup) expect(input.backup).toEqual(new TextEncoder().encode('backup'))
    return {
      context: { txHash: 'tx' },
      pcm: new Uint8Array([1]),
      recipe: new Uint8Array([2]),
      input: {
        policy: new TextEncoder().encode(JSON.stringify({ epoch: 'epoch-1' })),
        manifest: {
          privateTerms: [{ flags: 0 }, { flags: 64 }],
          edition: { editor: 'editor-1' },
        },
      },
    }
  })
  await request({ action: 'open', files }, {})
  expect(controls.initSync).toHaveBeenCalledTimes(1)
  expect(posted.at(-1)).toMatchObject({
    id: 1,
    result: {
      action: 'opened',
      context: { txHash: 'tx' },
      epoch: 'epoch-1',
      editor: 'editor-1',
    },
  })
  const opened = posted.at(-1) as { result: { blocked: string } }
  expect(opened.result.blocked).toContain('PERMISSION_DENIED')

  controls.prepareRecut.mockReturnValue({
    digest: 'digest-1',
    recipe: new Uint8Array([3]),
    pcm: new Uint8Array([4]),
    clipped: 0,
    signals: ['ok'],
  })
  await request({ action: 'cut', start: 100 }, {})
  expect(posted.at(-1)).toMatchObject({
    id: 1,
    result: { action: 'preview', digest: 'digest-1', clipped: 0, signals: ['ok'] },
  })

  await request({ action: 'wallet', digest: 'wrong', signature: 'sig' }, {})
  expect(posted.at(-1)).toMatchObject({ result: { action: 'error', detail: 'Review the current selection again.' } })

  controls.saveRecut.mockReturnValue({ wav: new Uint8Array([5]) })
  await request({ action: 'wallet', digest: 'digest-1', signature: 'sig' }, {})
  expect(posted.at(-1)).toMatchObject({ id: 1, result: { action: 'saved', outputs: { wav: new Uint8Array([5]) } } })

  await request({ action: 'open', files: { ...files, backup: undefined, wav: file('empty', '') } }, {})
  expect(posted.at(-1)).toMatchObject({ result: { action: 'error' } })

  await request({ action: 'open', files: { ...files, backup: undefined } }, {})
  expect(posted.at(-1)).toMatchObject({ result: { action: 'opened' } })

  controls.openOriginal.mockRejectedValueOnce(new Error('bad original'))
  await request({ action: 'open', files }, {})
  expect(posted.at(-1)).toMatchObject({ result: { action: 'error', detail: 'bad original' } })
})
