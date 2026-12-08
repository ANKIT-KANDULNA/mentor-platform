#!/bin/sh

# Exit immediately if a command exits with a non-zero status
set -e

if [ -z "${DIRECT_URL:-}" ] && [ -n "${DATABASE_URL:-}" ]; then
  export DIRECT_URL="$DATABASE_URL"
fi

MAX_RETRIES="${MIGRATE_MAX_RETRIES:-10}"
RETRY_DELAY="${MIGRATE_RETRY_DELAY_SEC:-3}"
ATTEMPT=1

echo "Waiting for database to be ready and applying migrations (max ${MAX_RETRIES} attempts)..."
until npx prisma migrate deploy; do
  if [ "$ATTEMPT" -ge "$MAX_RETRIES" ]; then
    echo "ERROR: Prisma migrations failed after ${MAX_RETRIES} attempts. Check DATABASE_URL, DIRECT_URL, and database availability." >&2
    exit 1
  fi
  echo "Database/migration attempt ${ATTEMPT}/${MAX_RETRIES} failed. Retrying in ${RETRY_DELAY}s..."
  ATTEMPT=$((ATTEMPT + 1))
  sleep "$RETRY_DELAY"
done

echo "Database migrations applied successfully!"

# Start the application server
echo "Starting Express Server..."
exec node src/server.js
