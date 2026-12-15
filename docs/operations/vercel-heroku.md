# Vercel site and Heroku workspace

Use one stable HTTPS frontend origin for the verifier, Studio and login callback. Vercel proxies both workspace API versions to Heroku. The separate receipt collector and the offline demo keep their existing setup.

## Heroku

1. Reserve the Vercel project domain. Create a Heroku Cedar app with the classic Node.js buildpack and use the repository root. The [buildpack](https://devcenter.heroku.com/articles/nodejs-classic-buildpack-builds) runs `heroku-postbuild` to check the workspace service without compiling the Windows downloads. Keep development dependencies available during the build.
2. In Heroku Config Vars set the required values from [the workspace guide](../../apps/workspace-service/README.md#run) and [.env.example](../../.env.example). Use the Vercel HTTPS origin for `WORKSPACE_ORIGIN` and register that origin plus `/api/v1/callback` with the identity provider. Omit `PORT` and `WORKSPACE_BIND`. Heroku assigns the port and the Procfile binds all interfaces.
3. Use dedicated PostgreSQL with a trusted certificate and `sslmode=verify-full`. Check the provider URL before deployment. Keep R2 private. Review router and application logs for sensitive query parameters including callback codes, restrict access and configure rate limits before admitting users. The Heroku URL remains directly reachable.
4. Deploy the reviewed main branch including the workspace sources and template. Start one non-sleeping web dyno. Startup applies the schema and starts notification and cleanup jobs. Check `/ready` on the Heroku URL for database connectivity.

## Vercel

Use the [Windows build prerequisites](../../README.md) and Vercel CLI. Run from the repository root. Enter the actual Heroku web origin, including HTTPS and without a trailing slash. Only the public backend address goes into the [rewrite rules](https://vercel.com/docs/rewrites).

~~~powershell
$env:WORKSPACE_API_ORIGIN = Read-Host 'Heroku HTTPS origin'
pnpm build:vercel
if ($LASTEXITCODE) { throw 'Build failed' }
vercel link --cwd dist/vercel
vercel deploy --cwd dist/vercel --prod
~~~

Link the reserved project with the Other preset and default root directory. Deploy only `dist/vercel`. The local build supplies the WASM, Windows CLI, offline HTML, examples and translated security headers. Rebuild after any backend URL change. Keep provider secrets off Vercel. Preview domains cannot sign in against the production origin.

## Verify

Check `/api/v1/capabilities` through Vercel for an uncached response matching the reviewed testnet checkout. Test sign-in, logout and a representative encrypted upload through the proxy, including the largest intended file. Follow the [connected rehearsal](../acceptance/full-orbit-connected.md) before enabling access. Check both campaign briefs on the homepage and verify a downloaded WAV offline. If collaboration fails, restore the last working deployment and keep the offline demo available.
