#!/bin/sh
# Apply pending migrations, then hand off to the server.
#
# `migrate deploy` only ever applies committed migrations — it never prompts and
# never resets data, which is what you want on a boot path.
set -e

echo "→ applying database migrations"
node node_modules/prisma/build/index.js migrate deploy

echo "→ starting Personal OS"
exec "$@"
