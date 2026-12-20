#!/bin/sh
# Apply pending migrations, then hand over to the app (exec, so signals reach node).
set -eu
node_modules/.bin/prisma migrate deploy
exec "$@"
