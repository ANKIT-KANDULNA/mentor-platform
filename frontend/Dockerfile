# Stage 1: Build the React app
FROM node:20-alpine AS build

WORKDIR /usr/src/app

COPY package*.json ./

RUN npm ci

COPY . .

# Inject build-time environment variables for API, Socket.IO, and optional TURN
ARG VITE_API_URL=/api/v1
ARG VITE_SOCKET_URL=
ARG VITE_TURN_SERVER_URL=
ARG VITE_TURN_USERNAME=
ARG VITE_TURN_CREDENTIAL=

ENV VITE_API_URL=$VITE_API_URL \
    VITE_SOCKET_URL=$VITE_SOCKET_URL \
    VITE_TURN_SERVER_URL=$VITE_TURN_SERVER_URL \
    VITE_TURN_USERNAME=$VITE_TURN_USERNAME \
    VITE_TURN_CREDENTIAL=$VITE_TURN_CREDENTIAL

RUN npm run build

# Stage 2: Serve static files with Nginx (with self-signed SSL for LAN/phone testing)
FROM nginx:1.25-alpine

RUN apk add --no-cache openssl && \
    mkdir -p /etc/nginx/ssl && \
    openssl req -x509 -nodes -days 365 \
      -newkey rsa:2048 \
      -keyout /etc/nginx/ssl/selfsigned.key \
      -out /etc/nginx/ssl/selfsigned.crt \
      -subj "/CN=localhost" && \
    apk del openssl

COPY --from=build /usr/src/app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80 443

CMD ["nginx", "-g", "daemon off;"]
