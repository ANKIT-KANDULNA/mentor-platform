FROM node:20-alpine

WORKDIR /usr/src/app

# Install system dependencies (openssl is required by Prisma client)
RUN apk add --no-cache openssl

# Copy package files
COPY package*.json ./

# Install dependencies reproducibly from package-lock.json
RUN npm ci

# Copy prisma schema to generate client
COPY prisma ./prisma

# Generate Prisma Client
RUN npx prisma generate

# Copy the rest of the application code
COPY . .

# Normalize entrypoint line endings and permissions, then drop root privileges
RUN apk add --no-cache dos2unix \
  && dos2unix docker-entrypoint.sh \
  && chmod +x docker-entrypoint.sh \
  && apk del dos2unix \
  && chown -R node:node /usr/src/app

USER node

# Expose backend port
EXPOSE 8080

# Use entrypoint script to run bounded migrations and start server
ENTRYPOINT ["./docker-entrypoint.sh"]
