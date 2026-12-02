# syntax=docker/dockerfile:1

FROM node:22-alpine AS client-builder
ARG VITE_SITE_URL=""
ENV VITE_SITE_URL=${VITE_SITE_URL}
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

FROM golang:1.25-alpine AS server-builder
WORKDIR /app/server
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/kairo-server ./cmd/kairo-server

FROM alpine:3.21
RUN apk add --no-cache ffmpeg ca-certificates wget \
  && addgroup -S kairo && adduser -S kairo -G kairo \
  && mkdir -p /data /app/public && chown -R kairo:kairo /data /app

WORKDIR /app
COPY --from=server-builder /out/kairo-server /app/kairo-server
COPY --from=client-builder /app/client/dist /app/public

ENV KAIRO_ADDR=:8080 \
    KAIRO_DATA_DIR=/data \
    KAIRO_STATIC_DIR=/app/public \
    KAIRO_EXPORT_WORKERS=1

EXPOSE 8080
USER kairo

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/api/health || exit 1

ENTRYPOINT ["/app/kairo-server"]
