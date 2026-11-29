#!/bin/sh
set -eu
wash_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$wash_root"
if [ -d tools/node/bin ]; then PATH="$wash_root/tools/node/bin:$PATH"; export PATH; fi
cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo build --workspace --locked
npm run build:tui
npm test
npm run test:integration
