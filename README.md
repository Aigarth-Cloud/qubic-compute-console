# Aigarth Cloud - Qubic Compute Console

Rent GPU compute, mine QUBIC, and monitor your compute resources from one console. Sharing or renting out spare GPU, memory, and compute capacity for custom AI tasks is planned; it is not available in this release.

This Core dashboard runs locally, connects to compute providers and the Jetski Qubic miner, and binds to 127.0.0.1 by default.

## Requirements

Node.js 22.13 or newer, npm, and SSH tools.

## Run

```sh
npm ci
npm run build
npm start
```

Open http://127.0.0.1:3000 and complete setup. Local credentials and state live in `.data/` and are ignored by Git.

## Develop

```sh
npm run dev
npm run check
```

This repository contains the Core surface. Advanced operator research and client management stay in a separate local workspace. Shared Core changes are synced into this repository from that workspace before commits.
