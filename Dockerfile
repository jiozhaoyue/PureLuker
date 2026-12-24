FROM --platform=$BUILDPLATFORM node:22-alpine AS builder
RUN apk add --no-cache git
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG PURELUKER_UPSTREAM_REF=""
ENV PURELUKER_UPSTREAM_REF=${PURELUKER_UPSTREAM_REF}
RUN npm run fetch-upstream && npm run typecheck && npm run scan-contracts && npm run build && npm test

FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist/web /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
