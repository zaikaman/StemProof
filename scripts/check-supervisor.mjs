import { supervisorConfig } from '../apps/workspace-service/src/config.ts'
import { generate } from '../apps/workspace-service/src/planner.ts'
import { readFileSync } from 'node:fs'
if (!process.argv.includes('--live')) throw Error('Pass --live to consume gateway allowance.')
const config = supervisorConfig()
if (!config) throw Error('Check server AI configuration.')
const prompt =
  '30-second energetic ad, 110–130 BPM, at most 12 test XLM, with drums at the 18-second reveal and permission to trim, repeat, fade and recut.'
async function probe(name, test) {
  const start = Date.now()
  try {
    const pass = await test()
    console.log(name, pass ? 'passed' : 'content mismatch', Date.now() - start)
    if (!pass) process.exitCode = 1
  } catch (error) {
    console.log(name, error.name === 'TimeoutError' ? 'timeout' : 'unavailable', Date.now() - start)
    process.exitCode = 1
  }
}
async function post(body, video = false, signal = AbortSignal.timeout(45000)) {
  const data = JSON.stringify(video ? body : { model: config.model, max_tokens: 300, ...body })
  const r = await fetch(video ? config.video : config.chat, {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: { Authorization: 'Bearer ' + config.key, 'Content-Type': 'application/json' },
    body: data,
  })
  console.log('status', r.status, 'input bytes', Buffer.byteLength(data))
  if (!r.ok) throw Error()
  if (body.stream) return r.text()
  const result = await r.json()
  console.log(
    'reported model matches',
    video ? result.modelVersion === config.videoModel : result.model === config.model,
    'usage',
    result.usage?.total_tokens ?? result.usageMetadata?.totalTokenCount,
  )
  return video
    ? result.candidates[0].content.parts
        .filter((p) => !p.thought)
        .map((p) => p.text)
        .join('')
        .trim()
    : result.choices[0].message
}
const ask = (content) => ({ messages: [{ role: 'user', content }] })
if (!process.argv.includes('--video-only')) {
  await probe('text', async () => (await post(ask('Reply only with 78+34 as a number.'))).content.trim() === '112')
  await probe('strict plan', async () => {
    const { proposal, tokens } = await generate(
      config,
      { action: 'search', id: crypto.randomUUID(), prompt },
      AbortSignal.timeout(45000),
    )
    console.log('usage', tokens)
    return (
      proposal.seconds === 30 &&
      proposal.reveal === 18 &&
      proposal.maxXlm === '12' &&
      proposal.minBpm === 110 &&
      proposal.maxBpm === 130 &&
      ['gain', 'trim', 'recut', 'repeat'].every((e) => proposal.edits.includes(e))
    )
  })
  await probe('stream', async () => {
    const data = await post({ ...ask('Say only red blue green'), stream: true })
    return (
      data.includes('[DONE]') &&
      /red blue green/i.test(
        data
          .split('\n')
          .filter((l) => l.startsWith('data: {'))
          .map((l) => JSON.parse(l.slice(6)).choices[0]?.delta?.content ?? '')
          .join(''),
      )
    )
  })
  await probe('tools', async () => {
    const response = await post({
      ...ask('Search music at 114 BPM'),
      tools: [
        {
          type: 'function',
          function: {
            name: 'search_music',
            parameters: { type: 'object', properties: { tempo: { type: 'integer' } }, required: ['tempo'] },
          },
        },
      ],
    })
    const call = response.tool_calls[0].function
    return call.name === 'search_music' && JSON.parse(call.arguments).tempo === 114
  })
  await probe('client cancellation', async () => {
    try {
      await post(ask('List the integers from 1 through 100.'), false, AbortSignal.timeout(200))
    } catch (e) {
      return e.name === 'TimeoutError'
    }
    return false
  })
}
if (!config.video) {
  if (process.argv.includes('--video-only')) throw Error('Configure AI_VIDEO_MODEL for video probes.')
  console.log('video probes skipped (AI_VIDEO_MODEL unset)')
} else {
  const cue = {
    text: 'If there is no video return NONE. Otherwise identify the first change of color, side and time in seconds.',
  }
  for (const include of [false, true])
    await probe(include ? 'picture' : 'control', async () => {
      const parts = include
        ? [{ inline_data: { mime_type: 'video/mp4', data: readFileSync('tests/e2e/picture.mp4', 'base64') } }, cue]
        : [cue]
      const text = await post({ contents: [{ role: 'user', parts }] }, true)
      console.log('fixture answer', text.slice(0, 400))
      return include
        ? /left/i.test(text) && /orange/i.test(text) && /\b2\b|00:02/.test(text)
        : text.trim() === 'NONE'
    })
}
