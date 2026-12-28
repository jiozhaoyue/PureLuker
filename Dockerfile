FROM node:24-alpine AS builder
WORKDIR /app
RUN apk add --no-cache git
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run fetch-upstream && node scripts/fetch-upstream.mjs --target=sillytavern \
    && npm run typecheck && npm run check:docs-sync && npm run scan-contracts \
    && npm run build && node scripts/build.mjs --target=sillytavern && npm run build:unified && npm test

FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist/unified /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
