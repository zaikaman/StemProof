import { loadConfig } from './src/config.ts'
import { loadAuthority } from './src/trust.ts'

try {
  loadConfig()
  const env = process.env
  if (env.WORKSPACE_AUTHORITY_TOKEN && !env.WORKSPACE_AUTHORITY)
    throw Error('WORKSPACE_AUTHORITY is missing.')
  let authority
  try {
    authority = loadAuthority()
  } catch {
    throw Error('Check WORKSPACE_AUTHORITY and WORKSPACE_AUTHORITY_TOKEN.')
  }
  if (authority && authority.expires <= Date.now()) throw Error('WORKSPACE_AUTHORITY has expired.')
  console.log('Workspace configuration parsed. Managed issuance ' + (authority ? 'configured.' : 'disabled.'))
  console.log('No provider connections or credentials were tested.')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
