# Security

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Use **GitHub's private vulnerability reporting** for this repository:

1. Go to the **Security** tab of the repository.
2. Click **Report a vulnerability**.
3. Describe the issue and the impact.

You will get an acknowledgement. Fixes for confirmed issues are published as a
normal release, and the advisory is published after a fix is available.

Please include: the version or commit you tested, the steps to reproduce, and
what an attacker gains. A proof of concept is welcome and treated as a
confidential artefact.

## What this software holds

The console holds credentials that can spend money, so it is worth being
precise about what it keeps and where.

| Secret | Where it lives | How it is protected |
| --- | --- | --- |
| Clore API token | `.data/state.db` (SQLite) | Encrypted at rest with AES-256-GCM. The key is a separate file, `.data/master.key`. |
| Provider API keys | `.data/state.db` | Same encryption, same key. |
| SSH private key | `.data/ssh/` | Generated on the machine. Never transmitted anywhere except to the machine being rented, over SSH. |
| Qubic wallet address | `.data/state.db` | Public by nature. It is the address that receives mining payouts. |

What the console never does:

- It never sends a stored secret back to the browser. The setup and settings
  pages show a fingerprint of the token, not the token.
- It never writes a secret into a log line.
- It never puts a secret in a URL.

## How it is protected at runtime

- **Loopback by default.** The console binds to `127.0.0.1`. It holds a
  spendable API token and remote shell access, so exposing it to a network is
  a deliberate decision, not a default.
- **CSRF and origin checks.** Every mutating request is checked against the
  `Origin` and `Host` headers, a double-submit CSRF token, and a required
  `Content-Type: application/json`.
- **Approval before spending.** Nothing is rented without an explicit
  approval in the request. Nothing is deployed without one either.
- **Spend caps.** Automatic provisioning is off by default and bounded by a
  daily cap. Automatic renewal is never enabled.
- **Pinned SSH host keys.** A changed host key aborts the connection instead of
  silently trusting a new machine.
- **Secrets are decrypted only when a call needs them.** The decrypted token
  lives in memory for the duration of that call.

## What it talks to

The console calls these services over the internet. Every call is a public,
unauthenticated read, except the calls to Clore, which carry your token so
the console can list and order machines for you. No stored secret is sent
anywhere else.

| Service | Why |
| --- | --- |
| `api.clore.ai` | The marketplace listing, your orders and the spend to date |
| `qubic.jetskipool.ai` | The pool's live epoch rate, hash rate and share count |
| `explorer.qubic.org`, `rpc.qubic.org` | Epoch, tick and network state |
| `fapi.binance.com` | Public BTCUSDT prices and hourly candles for the BPP9000 paper engine |
| `report.qubic.tools` | The BPP9000 forward call for the BPP9000 paper engine |
| `api.mexc.com`, `api.gateio.ws`, `api.lbank.info`, `safe.trade` | Public QUBIC order books for the BPP9000 market view |

Set `QRC_TRADING_OWNER=none` in `.env.local` to stop the paper engine. That
removes the two timer-driven rows. The market view still reads the four
venues when you open it, because that is the page you asked for.

The rented machine is reached over SSH, on the address Clore gives you. The
miner's own traffic goes to the pool and the Qubic network from that machine,
not from yours.

## Known limits

These are deliberate trade-offs, not oversights.

- **There is no user login.** The console is a single-operator tool that trusts
  the machine it runs on. The CSRF and origin checks stop a browser on another
  site from driving it; they do not stop another process on the same machine.
  If you need to reach it from another machine, put an authenticating reverse
  proxy in front of it.
- **The data directory is plaintext on disk.** The secrets inside it are
  encrypted, but the database, the master key file and the SSH key are ordinary
  files. Anyone who can read that directory can read the key.
- **The node_modules tree is trusted.** The console depends on `ssh2` and
  `next`. Keep the lockfile intact and install with `npm ci`.

## Running it safely

- Keep it on loopback unless you have put an authenticating proxy in front.
- Back up `.data/` if the machine matters to you, and keep that backup as
  sensitive as the directory itself.
- Use a Clore account dedicated to this console, with a spending limit set on
  the Clore side as well.
- Review the Clore marketplace and the console's own order list after the
  first rental.
