# Release and verification

Studio and the GitHub core ZIP use v1.0.1. The Mooncakes distribution uses 0.2.0 with the same core files. Only change the module version in an isolated copy and compare package members before publishing. [Registry version policy](https://docs.moonbitlang.com/en/stable/toolchain/moon/module.html#name)

## Local packaging for the v1.0.1

~~~sh
moon package --list
moon package
python tests/package_smoke.py
python tests/release_zip.py canonicalize _build/publish/jojochensmart-lab-moonpicross-1.0.1.zip _build/moonpicross-1.0.1-source.zip
python tests/package_smoke.py --canonical _build/moonpicross-1.0.1-source.zip
node scripts/build-studio.mjs
python scripts/reconcile-release.py studio _build/studio-preview
~~~

Use a fresh canonical output path on each run. The script preserves every safe file entry, normalizes CRLF to LF for known UTF-8 source and documentation files, and fixes order, timestamp, mode and compression for the portable source ZIP. The regular MoonBit tool still creates the Mooncakes input. The canonical source ZIP is suitable as a separately identified offline source asset. It makes no assertion about the registry-generated archive or the browser build.

## After release authorization

1. Review the final diff and verify the release branch SHA. Run CI on that SHA. Preserve the existing v0.1.0 release.
2. Save the unmodified MoonBit archive from each release job as a downloadable artifact before the runner is removed. Retain the listed hash and canonical archive separately.
3. Compare paths, decompressed member hashes and ZIP attributes with python tests/release_zip.py compare. Run the isolated consumer on the exact archive selected for distribution.
4. For a future registry release, use a supported MoonBit toolchain once the registry accepts the intended version. Check the namespace and version with the official publication workflow. After approved publication, install that exact version in a new project and run the consumer checks. Verify any separately approved Pages deployment.
