FROM node:20-alpine

WORKDIR /usr/src/app

# Install system dependencies (openssl is required by Prisma client)
RUN apk add --no-cache openssl

# Copy package files
COPY package*.json ./

# Install dependencies (use npm install to avoid issues if lockfile is out of sync)
RUN npm install

# Copy prisma schema to generate client
COPY prisma ./prisma

# Generate Prisma Client
RUN npx prisma generate

# Copy the rest of the application code
COPY . .

# Expose backend port
EXPOSE 8080

# Make the entrypoint script executable and convert line endings
RUN apk add --no-cache dos2unix && dos2unix docker-entrypoint.sh && chmod +x docker-entrypoint.sh

# Use entrypoint script to run migrations and start server
ENTRYPOINT ["./docker-entrypoint.sh"]
