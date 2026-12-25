import { loadConfig } from './src/config.ts'

const config = loadConfig()
console.log(
  `Catalog configuration parsed (${config.identity.network}, networkId=${config.identity.networkId.slice(0, 12)}..., db=${config.identity.databaseLabel}, bucket=${config.identity.bucketLabel}).`,
)

