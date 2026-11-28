# Aigarth Cloud - Qubic Compute Console
#
# Two stages: build the Next.js output, then run it on a lean runtime image.
# The runtime image keeps ssh-keygen, because the console generates its own SSH
# key pair for each rented machine.
#
#   docker build -t aigarth/qubic-compute-console .
#   docker run --rm -p 127.0.0.1:3000:3000 -v qrc-data:/app/.data aigarth/qubic-compute-console

FROM node:22-alpine AS build

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build


FROM node:22-alpine AS runtime

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# The console binds to loopback on purpose, because it holds a spendable API
# token. Inside a container the loopback rule is enforced by the port
# publishing, so the process listens on all interfaces and only the host
# decides what is reachable.
ENV QRC_HOST=0.0.0.0
ENV QRC_PORT=3000

# ssh-keygen writes the key pair the console uses to reach a rented machine.
RUN apk add --no-cache openssh-client tini

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next-core ./.next-core
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/next.config.ts ./next.config.ts

# Local state. Mount a volume here so the encryption key and the order history
# survive a container rebuild.
RUN mkdir -p /app/.data && chown -R node:node /app
VOLUME ["/app/.data"]

USER node
EXPOSE 3000

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["npx", "next", "start", "--hostname", "0.0.0.0", "--port", "3000"]
