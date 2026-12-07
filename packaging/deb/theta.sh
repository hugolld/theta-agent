#!/bin/bash
export PATH="/usr/lib/theta-agent/node_modules/.bin:$PATH"
exec /usr/bin/node /usr/lib/theta-agent/node_modules/theta-agent/bin/theta.mjs "$@"
