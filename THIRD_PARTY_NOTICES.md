# StemProof distribution inventory

Externalize Labs [Core](https://github.com/Externalize-Labs/externalize/tree/a483d2d2365a2d2478cce02946b92d7c01d161b9) a483d2d2365a2d2478cce02946b92d7c01d161b9 and [exnode](https://github.com/Externalize-Labs/externalize-node/tree/7b575473f051f0f02d80ad35b0f68939426bd3b5) 7b575473f051f0f02d80ad35b0f68939426bd3b5 use Apache-2.0. The kit includes Apache-2.0 text. Core is linked with bundle and config only. exnode is built in the service image and is excluded from the user archives. The upstream public replay and validator lists are attributed to Externalize Labs. No upstream source modification is claimed.

## Files in each release archive

- Evidence PDFs use Noto Sans and Noto Sans SC from Google Fonts (regular instances with layout tables removed) and Noto Sans Arabic Regular from notofonts/noto-fonts. The WOFF files and SIL Open Font License notices are in packages/ui/src/fonts/.
- Inter Tight, IBM Plex Mono and IBM Plex Sans include their SIL Open Font License texts and copyright notices in inter-tight-LICENSE, plex-mono-LICENSE.txt and plex-sans-LICENSE.txt.
- The Windows CLI, checkout contract and browser WASM are built from locked Rust dependencies. See inventory.json for package versions and license files, rust-library.html for the compiler distribution's library notices and Apache-2.0.txt for Apache terms. The archives exclude the compiler, Stellar CLI, Go toolchain, browser executable and service image.
- The site uses React, Stellar SDK and the Varial wallet adapter. The verifier uses pdf-lib and its font engine. browser.json lists the npm package versions identified in each production output, including lazy chunks and workers. Vite and Rolldown notices cover generated helpers. The broader inventory includes build dependencies and optional integrations absent from the downloaded code.
- Keep the notices directory with the distributed files. The checks cover the six download archives. A separately published service image, rebuilt dependency graph or individual file distribution needs its own review.

## Sources and scope

Each inventory text filename is its SHA-256 plus .txt. Supplemental sources.json links these texts to pinned upstream files or published package metadata. The repository copy is in third-party/notices. The build also extracts complete MIT notices from locked package READMEs where available.

For packages declaring a license without a standalone file, entries marked “Declared license with standard text” use the published declaration and standard [MIT](https://spdx.org/licenses/MIT.html) or [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) terms. Author and contributor credits come from the packages. The fontkit entry includes the Joyent, Niklas von Hertzen and Google notices from its published JavaScript. No additional rights holder or copyright year was inferred.

[HOT Wallet SDK 1.0.11](https://github.com/hot-dao/hot-sdk-js/tree/e21124c912eeb4d29941e261ea6e98368933d041) has no license declaration or standalone text in the reviewed package. Its entry remains unknown. It appears in the installed dependency graph and is absent from all three emitted package lists. No permission to distribute that SDK is claimed. Packaging fails if any emitted package lacks a notice. This inventory documents the sources and texts collected and does not certify legal clearance.

## Demo recordings

The drums, bass and keys are original StemProof synthesis for redistribution with these examples. Pulse, Sub and Glass are aliases. The controlled demo operator authorized the example agreements and recordings in the signed grants. These permissions do not cover other projects. Testnet participants are team-controlled. No real client endorsement is implied.

## Optional audio matching

The [unfused CLAP model](https://huggingface.co/laion/clap-htsat-unfused) and the [INT8 ONNX export](https://huggingface.co/bdrgon/clap-htsat-unfused-audio-embedder-onnx/tree/49bc4fb0d489530de1f4752b1ad0a875e280e876) are marked Apache-2.0. The optional download is the unmodified audio_model_int8.onnx. Keep the Apache license in fixtures/receipts/upstream/LICENSE with any distribution. The browser processor uses the [LAION settings](https://huggingface.co/laion/clap-htsat-unfused/blob/8fa0f1c6d0433df6e97c127f64b2a1d6c0dcda8a/preprocessor_config.json) with a deterministic center crop. Microsoft ONNX Runtime Web 1.31.1 uses the MIT license in third-party/notices. PDF.js 6.5.438 is distributed under Apache-2.0.
