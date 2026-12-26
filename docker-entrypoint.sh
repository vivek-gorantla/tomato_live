#!/bin/sh
set -eu

if [ "${RUN_MIGRATIONS:-false}" = "true" ]; then
  echo "Running Prisma migrations..."
  ./node_modules/.bin/prisma migrate deploy --config prisma7.config.ts
fi

exec "$@"
