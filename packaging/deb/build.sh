#!/bin/sh
# Builds theta-agent_<version>_all.deb around the published npm release.
#
# Runs on any Debian-oid host with dpkg-deb, node, and npm — a release
# checkout supplies everything else (the control file and the shim ride in
# this directory). The payload is the registry release at the version the
# checked-in control pins, never a local tree, so the deb wraps exactly the
# form `npm install -g theta-agent` would carry. A release sweep edits
# control's Version line; the suite's pins in test/deb-package.test.mjs
# hold it in step with package.json. Attaching the built deb to the GitHub
# release is the owner's release step (the Releases-asset channel, the
# recommendation ratified on #231).
#
# The install shape is the Homebrew formula's (packaging/homebrew): pack
# the published release into the private prefix with npm so the peer
# dependencies — @earendil-works/pi-coding-agent among them, which is what
# provides `pi` — resolve from the pinned registry, whatever the building
# host's own npm config says. A folder spec would symlink node_modules into
# the disposable staging tree and fetch no peers. --ignore-scripts keeps
# the payload free of lifecycle scripts, the same letter the shipped form
# documents.
set -eu

cd "$(dirname "$0")"

VERSION="$(sed -n 's/^Version: //p' control)"
[ -n "$VERSION" ] || { echo "control carries no Version line" >&2; exit 2; }

STAGING="$(mktemp -d "${TMPDIR:-/tmp}/theta-deb.XXXXXX")"
trap 'rm -rf "$STAGING"' EXIT

PKGROOT="$STAGING/pkgroot"
mkdir -p "$PKGROOT/DEBIAN" "$PKGROOT/usr/lib/theta-agent" "$PKGROOT/usr/bin"
cp control "$PKGROOT/DEBIAN/control"

npm pack "theta-agent@$VERSION" \
  --pack-destination "$STAGING" \
  --registry=https://registry.npmjs.org
npm install --prefix "$PKGROOT/usr/lib/theta-agent" \
  --registry=https://registry.npmjs.org --no-audit --no-fund --ignore-scripts \
  "$STAGING/theta-agent-$VERSION.tgz"

install -m 755 theta.sh "$PKGROOT/usr/bin/theta"

# --root-owner-group: the staging tree is built unprivileged; the deb's
# entries still land owned by root, the way a dpkg-installed package ships.
dpkg-deb --build --root-owner-group "$PKGROOT" "$STAGING/theta-agent_${VERSION}_all.deb"
cp "$STAGING/theta-agent_${VERSION}_all.deb" ./theta-agent_${VERSION}_all.deb
echo "built theta-agent_${VERSION}_all.deb"
