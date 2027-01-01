import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '..')
const scriptSource = resolve(import.meta.dirname, 'package-vercel.mjs')

test('package-vercel emits Build Output API v3 config covering root, directory indexes and browser.ts MIME type', () => {
  const work = mkdtempSync(join(tmpdir(), 'stemproof-vercel-test-'))
  const script = join(work, 'scripts/package-vercel.mjs')
  const siteDir = join(work, 'dist/product/studio')
  const outDir = join(work, 'dist/vercel')

  try {
    mkdirSync(join(work, 'scripts'), { recursive: true })
    copyFileSync(scriptSource, script)
    mkdirSync(join(siteDir, 'studio'), { recursive: true })
    mkdirSync(join(siteDir, 'integrations'), { recursive: true })
    writeFileSync(join(siteDir, 'index.html'), '<!doctype html><head><title>root</title></head>')
    writeFileSync(join(siteDir, 'studio/index.html'), '<!doctype html><head><title>studio</title></head>')
    writeFileSync(join(siteDir, 'integrations/browser.ts'), 'export const ok = true\n')
    writeFileSync(join(siteDir, '_headers'), readFileSync(resolve(repoRoot, 'apps/studio/public/_headers'), 'utf8'))

    mkdirSync(join(outDir, '.vercel'), { recursive: true })
    writeFileSync(join(outDir, '.vercel/project.json'), '{"projectId":"prj_test","orgId":"org_test"}\n')
    writeFileSync(join(outDir, 'vercel.json'), '{"legacy":true}\n')
    mkdirSync(join(outDir, 'public'), { recursive: true })
    writeFileSync(join(outDir, 'public/stale.txt'), 'stale')

    execFileSync(process.execPath, [script], {
      env: { ...process.env, WORKSPACE_API_ORIGIN: 'https://api.example.com' },
      stdio: 'pipe',
    })

    // Preserves CLI link state and clears legacy artifacts.
    assert.equal(readFileSync(join(outDir, '.vercel/project.json'), 'utf8'), '{"projectId":"prj_test","orgId":"org_test"}\n')
    assert.equal(existsSync(join(outDir, 'vercel.json')), false)
    assert.equal(existsSync(join(outDir, 'public')), false)
    assert.equal(existsSync(join(outDir, '.vercel/output/static/_headers')), false)
    assert.equal(existsSync(join(outDir, '.vercel/output/static/index.html')), true)
    assert.equal(existsSync(join(outDir, '.vercel/output/static/studio/index.html')), true)

    const config = JSON.parse(readFileSync(join(outDir, '.vercel/output/config.json'), 'utf8'))
    assert.equal(config.version, 3)
    assert.deepEqual(config.overrides['integrations/browser.ts'], {
      contentType: 'text/typescript; charset=utf-8',
    })

    const fsIndex = config.routes.findIndex((r) => r.handle === 'filesystem')
    assert.ok(fsIndex > 0, 'filesystem handler must appear after header and redirect routes')

    const headerRules = config.routes.slice(0, fsIndex).filter((r) => r.headers && r.continue === true)
    for (const r of config.routes) {
      if (r.src) new RegExp(r.src)
    }

    const headersFor = (path) => {
      const merged = {}
      for (const r of headerRules) {
        if (new RegExp(r.src).test(path)) Object.assign(merged, r.headers)
      }
      return merged
    }

    const requiredSecurity = [
      'Content-Security-Policy',
      'X-Frame-Options',
      'X-Content-Type-Options',
      'Referrer-Policy',
      'Permissions-Policy',
    ]
    for (const path of ['/', '/studio/', '/studio', '/index.html', '/studio/index.html', '/downloads/verifier.html', '/integrations/browser.ts']) {
      const h = headersFor(path)
      for (const key of requiredSecurity) {
        assert.ok(h[key], `missing ${key} on ${path}`)
      }
      assert.match(h['Content-Security-Policy'], /https:\/\/friendbot\.stellar\.org/)
      assert.match(h['Content-Security-Policy'], /https:\/\/api\.example\.com/)
    }

    assert.match(
      readFileSync(join(outDir, '.vercel/output/static/index.html'), 'utf8'),
      /<meta name="stemproof-api-origin" content="https:\/\/api\.example\.com">/,
    )
    assert.match(
      readFileSync(join(outDir, '.vercel/output/static/studio/index.html'), 'utf8'),
      /<meta name="stemproof-api-origin" content="https:\/\/api\.example\.com">/,
    )

    assert.equal(headersFor('/assets/app.js')['Cache-Control'], 'public, max-age=31536000, immutable')
    assert.equal(headersFor('/downloads/verifier.html')['Content-Disposition'], 'attachment')
    assert.equal(headersFor('/downloads/verifier.html')['Cache-Control'], 'no-store')
    assert.equal(headersFor('/examples/masters/a.wav')['Cache-Control'], 'no-cache')
    assert.equal(headersFor('/api/v2/orders')['Cache-Control'], 'private, no-store')
    assert.equal(headersFor('/api/v2/capabilities')['Cache-Control'], 'no-store')
    assert.equal(headersFor('/api/v3/capabilities')['Cache-Control'], 'no-store')
    assert.equal(headersFor('/api/v2/stems/abc/preview')['Cache-Control'], undefined)
    assert.equal(headersFor('/api/v2/stems/abc/audio')['Cache-Control'], undefined)
    assert.equal(headersFor('/api/v3/stems/abc/preview')['Cache-Control'], undefined)
    assert.equal(headersFor('/api/v2/stems/abc/preview/extra')['Cache-Control'], 'private, no-store')

    const redirect = config.routes.slice(0, fsIndex).find((r) => r.status === 308)
    assert.deepEqual(redirect, { src: '^/studio$', status: 308, headers: { Location: '/studio/' } })

    const rewrites = config.routes.slice(fsIndex + 1)
    assert.deepEqual(rewrites, [
      { src: '^/v1/receipts/(.*)$', dest: 'https://api.example.com/v1/receipts/$1' },
      { src: '^/api/v4/(.*)$', dest: 'https://api.example.com/api/v4/$1' },
      { src: '^/api/v3/(.*)$', dest: 'https://api.example.com/api/v3/$1' },
      { src: '^/api/v2/(.*)$', dest: 'https://api.example.com/api/v2/$1' },
    ])
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})
