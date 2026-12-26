FROM --platform=$BUILDPLATFORM node:24-alpine AS builder
RUN apk add --no-cache git
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG PURELUKER_UPSTREAM_REF=""
ENV PURELUKER_UPSTREAM_REF=${PURELUKER_UPSTREAM_REF}
RUN npm run fetch-upstream && node scripts/fetch-upstream.mjs --target=sillytavern && npm run typecheck && npm run scan-contracts && npm run build && node scripts/build.mjs --target=sillytavern && npm test

FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist/web /usr/share/nginx/html
COPY --from=builder /app/dist/sillytavern /usr/share/nginx/html/st
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
