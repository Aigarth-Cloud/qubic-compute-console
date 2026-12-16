# Aigarth Cloud - Qubic Compute Console

## Core Basic Online (view only)

The hosted view at [console.aigarth.cloud](https://console.aigarth.cloud) uses the same Core Basic dashboard and sidebar. Add any 60-letter QUBIC payout wallet to watch miners already running on Jetski PPLNS or SOLO, including machines rented and configured elsewhere. No Clore token is required. The browser keeps the wallet list and up to 96 recent pool snapshots per wallet; the server fetches public Jetski data without saving a user record.

Optionally connect a Clore token to view account balances and orders. The browser encrypts the token and saved account view with a passphrase in IndexedDB, and sends account reads directly to Clore. The hosted UI and server reject rent, cancel, miner deployment, and trade requests. For those actions, run the local console below.

Rent GPU compute, mine QUBIC, and keep the books on it, from one console that runs on your own machine.

The console rents a machine from the [Clore.ai](https://clore.ai) marketplace, deploys the official Jetski Qubic miner on it over SSH, tracks what the machine costs against what the mining earns, and stops and releases the machine when you ask.

Nothing is mocked. Every price, hash rate and SOL count comes from the live services.

**You bring your own keys.** The console never holds your money and never spends anything without your explicit approval.

## Requirements

| Requirement | Notes |
| --- | --- |
| Node.js 22.13 or newer | 22 LTS |
| npm | comes with Node |
| `ssh-keygen` | present by default on Windows, macOS and Linux |

No database server. No cloud account. No Docker on your machine: the rented machine runs Docker, and your machine only needs an SSH client.

Check everything at once:

```sh
npm run doctor
```

## Start it

```sh
git clone https://github.com/Aigarth-Cloud/qubic-compute-console.git
cd qubic-compute-console
npm start
```

`npm start` installs dependencies if they are missing, builds if there is no build, and serves the console on <http://127.0.0.1:3000>.

When a newer Core revision appears on GitHub, a banner appears throughout the local console. It links to the source ZIP and explains the update steps. If you cloned the repository, stop the console, run `git pull --ff-only` in the project folder, then run `npm start` again. The launcher rebuilds changed source and configuration. If you installed from a ZIP, download the new source and keep your local `.env.local` and `.data` folder when moving to it. The banner checks GitHub every 15 minutes; a temporary GitHub outage does not claim that an update is available.

The console binds to loopback because it holds a spendable API token and remote shell access. Opening it to a network is a deliberate decision, not a default. If you need to reach it from another machine, put an authenticating reverse proxy in front of it.

For development with hot reload:

```sh
npm run dev
```

## The two things it needs

Both are entered on the **Setup** page. The console starts without either one, and you can browse the marketplace before configuring anything: the Clore listing is public.

### 1. Your Clore API token

Clore authenticates with a plain token in an `auth` header.

1. Sign in at <https://clore.ai>.
2. Open your account settings and find the API section.
3. Create a token and copy it.

The console checks the token against Clore before saving it, so a typo is reported straight away rather than surfacing later as a confusing failure.

The token is stored encrypted with AES-256-GCM. The key lives in a separate file, `.data/master.key`. Neither file is committed to Git, and the token is never sent back to the browser: the UI shows only the first and last four characters.

### 2. Your Qubic wallet address

The public address that receives your mining payouts. It is public information, like a bank account number: it is where the money arrives, not a secret.

## Your first rental, safely

The console will not spend money, start mining, or enable auto-renewal without you approving each step.

**Open the Marketplace.** You are looking at Clore's live listing, around 2,700 machines, at the price the console will actually be charged. Filter by maximum price, GPU type, and machines that are not already rented.

**Approve the rental.** Press **Rent this machine**, then **Approve and rent**. The console generates its own SSH key pair, asks Clore to install the public key on the machine, and creates the order. It records the order as `pending` and only treats it as running once Clore lists it. If the price moved between viewing and approving, the order is refused and you are asked to confirm the new price.

**Deploy the miner.** Every rental carries a **Deploy miner** button. The console connects over SSH, uploads the official client, and starts it behind a watchdog so it survives the SSH tunnel dropping. The first deployment uploads a 12 MB binary, so on a slow link it takes a while. The worker record is written before the upload starts, so closing the tab mid-upload does not lose track of the miner.

**Confirm it is mining.** A worker only shows as **running** when there is evidence of real work: the pool has seen its alias with a fresh heartbeat, or the miner logged a hash rate. A container that is merely up shows as **starting**, because a miner can be running and disconnected from the pool at the same time.

**Stop and release.** Press **Terminate** on the rental. The console stops the miner first, then cancels the order with Clore. The machine is released and the meter stops.

## What it shows you

| Page | What it is for |
| --- | --- |
| **Dashboard** | Cost, revenue and profit across the fleet, and the break-even rate |
| **Marketplace** | Clore's live listing, at the price you will actually be charged |
| **Workers** | Rentals and miners: hash rate, SOL count, deploy and terminate |
| **Telemetry** | What each miner is doing right now |
| **Neural Observatory** | Live view of the Qubic network |
| **BPP9000 Trading** | Maria's live BTC calls, scored accuracy, a separate paper research account, and QUBIC market depth |
| **Settings** | Credentials, auto-deploy, auto-terminate, mining mode |
| **Setup** | The first-run wizard |

## BPP9000 Trading

The **BPP9000 Trading** page has three views.

**BPP9000 / Maria** shows Qubic Church's sealed UP/DOWN call on the matching BTC spot hourly candle. The active candle has a gold LIVE frame; settled candles show hit or miss. The headline accuracy uses Qubic Church's scored record, excluding the first 24 training hours of the epoch, skipped calls, and pending hours. Core reads the public call feed and cannot access a wallet or place a Polymarket order.

**QUBIC market** shows the live order book for QUBIC on MEXC, Gate, LBank and SafeTrade, and what a given amount would cost if you bought it on each venue.

**Paper research** is a separate simulated BTC futures account. Its signal source is selected in that view and is not Maria's sealed call.

Nothing on the Core BPP9000 page can spend money. The Core export contains no wallet account reader or Maria order endpoint. The paper account lives in the local database and never leaves the machine. Set `QRC_TRADING_OWNER=none` in `.env.local` to keep the public views and drop the paper engine.

## How the numbers are calculated

**Cost.** Clore quotes a price per day plus a one-off creation fee. Spend accrues with wall-clock time at the quoted daily rate, because that is how Clore bills on-demand orders. When Clore reports an actual spend figure, that value wins.

**Revenue.** The Jetski pool publishes a live valuation of the running epoch, and one share is worth a different number of QUBIC in every epoch. The console reads that rate straight from the pool, so its figures match the pool's own dashboard.

```
revenue USD = pool shares x QUBIC per share (current epoch) x QUBIC price USD
```

**Profit.**

```
profit = revenue - cost
```

Revenue is an estimate, not a payout. The live rate moves while the epoch is running, and the QUBIC price moves every minute. Actual payouts depend on the epoch reward pool and on the price at payout time.

The pool's share counter restarts at every epoch rollover, so the console rebuilds it into a cumulative total that survives the reset. Without that, a profitable fleet looks like it is losing money after a rollover.

## The rules the console enforces

| Rule |
| --- |
| Nothing is rented without an explicit approval in the request |
| Nothing is deployed without an explicit approval |
| Auto-deploy only starts a miner on a rental you already paid for, and is off by default |
| Auto-renewal is never enabled |
| A rental is active only once Clore lists it |
| A miner is running only with observed activity, never because a container is up |
| A running epoch is valued with the pool's live rate, not a carried-over one |
| The worker record is written before the upload, so a miner is never left untracked |
| An upload that stops moving for five minutes is failed and retried |
| Auto-terminate is off by default and needs three consecutive bad checks |
| The miner stops when the rental expires |
| Clore is called at most once per second |
| SSH host keys are pinned: a changed key aborts the connection |
| The token is encrypted at rest and never leaves the server |
| The Core BPP9000 views are read-only or paper and cannot place an order |

## Docker

```sh
docker build -t qubic-compute-console .
docker run --rm -p 127.0.0.1:3000:3000 -v qrc-data:/app/.data qubic-compute-console
```

The port is published on loopback on purpose. The image listens on `0.0.0.0` inside the container because the host decides what is reachable.

Mount the volume. The encryption key and the order history live in `/app/.data`, and without the volume they are gone when the container is removed.

## Where the state lives

Everything is under `.data/` in the project directory.

| Path | What it is |
| --- | --- |
| `.data/state.db` | SQLite database: settings, orders, workers, snapshots |
| `.data/master.key` | The key that encrypts the stored secrets |
| `.data/ssh/` | The SSH key pair the console generates for itself |

`.data/` is ignored by Git. It is also as sensitive as the token inside it: anyone who can read `.data/master.key` can decrypt the token.

## Develop

```sh
npm run dev        # dev server with hot reload
npm run check      # typecheck, lint, test and build
npm test           # unit tests
```

## Licence

Qubic Anti-Military License. See [LICENSE](LICENSE).

Commercial use, modification and redistribution are permitted. The licence restricts use in the military sphere and requires each user to take reasonable steps to keep their use of the software clear of military purposes.

## Security

See [SECURITY.md](SECURITY.md) for what the console stores, how it is protected, and how to report a vulnerability.

## Support

Open an issue on GitHub. If you have found a security problem, please use the repository's private vulnerability reporting instead of a public issue.
