import { capture } from './capture.ts'
import { archive } from './archive.ts'
import { loadConfig } from './config.ts'
import { startServer } from './server.ts'
import { checkBinary } from './exnode.ts'

try {
  const config = loadConfig()
  await checkBinary(config.profile.exnode, AbortSignal.timeout(10_000))
  const server = await startServer(config, { capture, archive })
  console.info('Receipt collector listening on port ' + server.port)
  const stop = () => { void server.close().catch(() => { process.exitCode = 1 }) }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
} catch {
  console.error('Collector startup failed. Check the approved profile, origins, exnode, port and writable data directory.')
  process.exitCode = 1
}
