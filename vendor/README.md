# Vendored engine

`three-bundle.min.js` is three.js **r186** plus `GLTFLoader`, bundled by esbuild as
a single IIFE that assigns the global `THREE`.

The game ships as one HTML file containing one classic `<script>`, and three.js
stopped publishing a UMD build after r159 (and the non-module `examples/js`
GLTFLoader after r147). Bundling to an IIFE ourselves is what keeps the project on
a current engine without turning it into an ES-module app.

To regenerate:

    npm install three esbuild
    printf "export * from 'three';\nexport { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';\n" > entry.js
    esbuild entry.js --bundle --format=iife --global-name=THREE \
      --minify --legal-comments=none --target=es2019 \
      --outfile=vendor/three-bundle.min.js

three.js is MIT licensed.

## Offline pairing libraries

- `qrcode-generator.js`: `package/qrcode.js` from `qrcode-generator@1.4.4` (MIT, `qrcode-generator.LICENSE` from upstream tag `js1.4.4`), **pre-minified**.
- `jsQR.js`: `package/dist/jsQR.js` from `jsqr@1.4.0` (Apache-2.0, `jsQR.LICENSE` from the npm package), **pre-minified**.

The build embeds both files as they are, with their notices, so scanning and generation
work offline without a CDN. They are minified once with terser (`--compress --mangle`,
default non-module mode, so the top-level `qrcode` and `jsQR` globals keep their names).
That cut the single-file build by about 162 KB. Each file starts with a one-line `/*! */`
header naming the version, licence and minifier, and `tests/test_release_build.py`
checks it. To regenerate (needs Node; nothing is installed globally):

    npm pack qrcode-generator@1.4.4 jsqr@1.4.0
    tar -xzf qrcode-generator-1.4.4.tgz && mv package qrcode-pkg
    tar -xzf jsqr-1.4.0.tgz && mv package jsqr-pkg
    { head -1 vendor/jsQR.js; npx -y terser@5.51.2 jsqr-pkg/dist/jsQR.js --compress --mangle; } > jsQR.tmp
    { head -1 vendor/qrcode-generator.js; npx -y terser@5.51.2 qrcode-pkg/qrcode.js --compress --mangle; } > qrcode.tmp
    mv jsQR.tmp vendor/jsQR.js && mv qrcode.tmp vendor/qrcode-generator.js

For a new upstream version, update the version in each header line too. Then run
`python3 scripts/dev.py gate --full` (it includes the QR round-trip in
`tests/test_nearby_reliability.js`) and `python -u tests/probe_nearby.py`.
