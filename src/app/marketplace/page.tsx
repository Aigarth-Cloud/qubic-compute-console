'use client';

import { useMemo, useState } from 'react';

import { PageHeader } from '@/components/console/PageHeader';
import { TableRowsSkeleton } from '@/components/console/PageSkeleton';
import { RentalStartupTracker } from '@/components/console/RentalStartup';
import { StatCard } from '@/components/console/StatCard';
import { Icon } from '@/components/icons';
import {
  Badge,
  Button,
  Callout,
  Dot,
  EmptyState,
  Field,
  KeyValue,
  Panel,
  Select,
  Spinner,
  Table,
  Td,
  TextInput,
  Th,
} from '@/components/ui';
import { apiFetch, usd, useApi } from '@/lib/client/api';
import { cpuTrainerLabel } from '@/lib/cpuTrainer';
import { HostedMarketplace } from '@/components/console/HostedMarketplace';
import type { MarketplaceEntry, MarketplacePayload, ProviderMarketplaceResult } from '@/lib/types';

/**
 * Marketplace.
 *
 * Every machine shown here is a live listing from Clore's public API - the
 * price on a listing is the price the console will ask Clore to charge.
 *
 * Renting is a two-step, explicit action: "Rent" reveals the real cost and a
 * confirm button. Nothing is spent until that button is pressed.
 */

type RentalType = 'on-demand' | 'spot';
type MarketplaceTab = 'clore' | 'providers';

export default function MarketplacePage() {
  if (process.env.NEXT_PUBLIC_QRC_HOSTED_VIEW_ONLY === '1') return <HostedMarketplace />;
  return <LocalMarketplacePage />;
}

function LocalMarketplacePage() {
  const [search, setSearch] = useState('');
  const [gpu, setGpu] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [availableOnly, setAvailableOnly] = useState(true);
  const [sort, setSort] = useState('default');
  const [limit, setLimit] = useState('60');
  const [activeTab, setActiveTab] = useState<MarketplaceTab>('clore');

  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (gpu.trim()) params.set('gpu', gpu.trim());
    if (maxPrice) params.set('maxPrice', maxPrice);
    if (availableOnly) params.set('availableOnly', 'true');
    params.set('sort', sort);
    params.set('limit', limit);
    return params.toString();
  }, [search, gpu, maxPrice, availableOnly, sort, limit]);

  const { data, error, loading, refreshing, reload } = useApi<MarketplacePayload>(
    `/api/marketplace?${query}`,
    { intervalMs: 60_000 },
  );
  const { data: providerData } = useApi<{ providers: ProviderMarketplaceResult[] }>(
    '/api/providers/marketplace',
    { intervalMs: 60_000 },
  );

  /**
   * The machine the operator has open, and whether the approval block is up.
   * The listing itself stays in the table; this is the detail beside it.
   */
  const [openId, setOpenId] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [type, setType] = useState<RentalType>('on-demand');
  const [busy, setBusy] = useState(false);
  const [rentError, setRentError] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: number; message: string } | null>(null);
  const [providerRentBusy, setProviderRentBusy] = useState<string | null>(null);
  const [providerRentMessage, setProviderRentMessage] = useState<string | null>(null);
  const [providerRentError, setProviderRentError] = useState<string | null>(null);

  /**
   * The rental that is starting up.
   *
   * A rented machine is not ready when the order is accepted: Clore still has
   * to boot the container, the console still has to upload the miner and the
   * pool still has to confirm the rig. The tracker follows that until the
   * miner is running, so the operator is not left wondering whether the
   * machine they are paying for is doing anything.
   */
  const [starting, setStarting] = useState<{ orderId: number; label: string } | null>(null);

  /**
   * Whether the console deploys miners by itself.
   *
   * This decides whether the tracker offers a button or says the console is
   * already on it. Offering the button when the engine is about to deploy as
   * well would put two miners on the same machine.
   */
  const { data: settings } = useApi<{ autoDeployMiner: boolean }>('/api/settings');
  const autoDeploy = settings?.autoDeployMiner ?? false;

  async function rentProviderOffer(provider: 'vast' | 'runpod' | 'vultr', offer: NonNullable<MarketplacePayload['providers']>[number]['offers'][number]) {
    if (offer.priceUsdPerHour === undefined) return;
    const image = provider === 'vast'
      ? 'pytorch/pytorch:2.4.0-cuda12.4-cudnn9-runtime'
      : provider === 'runpod'
        ? 'runpod/pytorch:1.0.3-cu1281-torch291-ubuntu2404'
        : 'ubuntu:22.04';
    const approved = window.confirm(
      `Rent ${offer.label} on ${provider === 'vast' ? 'Vast.ai' : 'RunPod'} for ${usd(offer.priceUsdPerHour)}/hour? The console will use the provider SSH key and deploy the Qubic miner.`,
    );
    if (!approved) return;
    setProviderRentBusy(`${provider}:${offer.id}`);
    setProviderRentMessage(null);
    setProviderRentError(null);
    try {
      const result = await apiFetch<{ message: string }>('/api/provider-rentals', {
        method: 'POST',
        json: {
          provider,
          offerId: offer.id,
          label: `qrc-${provider}-${offer.label}`,
          image,
          priceUsdPerHour: offer.priceUsdPerHour,
          approved: true,
        },
      });
      setProviderRentMessage(result.message);
    } catch (caught) {
      setProviderRentError((caught as Error).message);
    } finally {
      setProviderRentBusy(null);
    }
  }

  const entries = data?.entries ?? [];
  const selected = entries.find((entry) => entry.id === openId) ?? null;

  const availableCount = entries.filter((entry) => !entry.rented).length;
  const cheapestOnDemand = lowestPrice(entries.map((entry) => entry.onDemandUsdPerDay));
  const cheapestSpot = lowestPrice(entries.map((entry) => entry.spotUsdPerDay));

  function openMachine(id: number, mode: 'view' | 'confirm') {
    setOpenId(id);
    setConfirming(mode === 'confirm');
    setType('on-demand');
    setRentError(null);
    setDone((current) => (current && current.id === id ? current : null));
  }

  /**
   * Rent the machine that is open.
   *
   * The approval is explicit: the operator has seen the daily rate in the
   * confirmation block and pressed the button. The request carries
   * `approved: true` and the price the operator was shown, so the server can
   * refuse it if the listing has moved.
   */
  async function rent() {
    if (!selected) return;
    const price = type === 'spot' ? selected.spotUsdPerDay : selected.onDemandUsdPerDay;

    setBusy(true);
    setRentError(null);
    try {
      const result = await apiFetch<{
        message: string;
        session: { id: number; label: string };
      }>('/api/rentals', {
        method: 'POST',
        json: {
          serverId: selected.id,
          type,
          expectedPriceUsd: price,
          approved: true,
        },
      });
      setDone({ id: selected.id, message: result.message });
      // The order exists, so the machine is already being billed. Follow the
      // startup from here until the miner is actually running.
      setStarting({ orderId: result.session.id, label: selected.gpu ?? selected.label });
      setConfirming(false);
    } catch (caught) {
      setRentError((caught as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Find a machine"
        subtitle="Live listings from the Clore.ai marketplace. The price shown is the price the console will ask Clore to charge."
        live={Boolean(data) && !error}
        meta={
          <span className="flex items-center gap-2 text-[11.5px] text-ink-400">
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-mint-500" />
              Last updated:{' '}
              {data
                ? new Date(data.fetchedAt).toLocaleTimeString(undefined, {
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : 'never'}
            </span>
            <Button variant="secondary" size="sm" onClick={() => void reload()} disabled={refreshing}>
              {refreshing ? <Spinner /> : <Icon name="refresh" size={13} />}
              Refresh
            </Button>
          </span>
        }
      />

      {error ? (
        <Callout tone="danger" title="Could not load the marketplace">
          {error}
        </Callout>
      ) : null}

      <div className="border-b border-ink-800" role="tablist" aria-label="Marketplace providers">
        <div className="flex gap-1 overflow-x-auto">
          {([
            ['clore', 'Clore marketplace'],
            ['providers', 'Other providers'],
          ] as const).map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              onClick={() => setActiveTab(tab)}
              className={`border-b-2 px-3 py-2.5 text-[12px] font-semibold transition-colors ${
                activeTab === tab
                  ? 'border-accent-400 text-ink-100'
                  : 'border-transparent text-ink-500 hover:border-ink-600 hover:text-ink-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'clore' ? (
        <>

      {/* What the listing looks like right now. */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Listings matching"
          icon="server"
          tone="accent"
          value={data ? data.matched.toLocaleString() : '-'}
          delta={
            <span className="text-ink-400">
              of {data ? data.total.toLocaleString() : '-'} in the marketplace
            </span>
          }
          deltaTone="neutral"
          footnote="the live Clore listing"
        />
        <StatCard
          label="Available now"
          icon="check-circle"
          tone="mint"
          value={data ? availableCount.toLocaleString() : '-'}
          delta={
            <span className="text-ink-400">of {entries.length.toLocaleString()} shown</span>
          }
          deltaTone="neutral"
          footnote="machines that are not rented right now"
        />
        <StatCard
          label="Cheapest on-demand"
          icon="wallet"
          tone="amber"
          value={cheapestOnDemand === null ? '-' : usd(cheapestOnDemand)}
          footnote="per day · the lowest rate in the listings shown"
        />
        <StatCard
          label="Cheapest spot"
          icon="zap"
          tone="violet"
          value={cheapestSpot === null ? '-' : usd(cheapestSpot)}
          delta={
            cheapestSpot === null ? (
              <span className="text-ink-400">no spot listings in this page</span>
            ) : undefined
          }
          deltaTone="neutral"
          footnote="per day · the lowest spot rate in the listings shown"
        />
      </div>

      <Panel title="Filters" icon="filter">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Search" htmlFor="search">
            <TextInput
              id="search"
              placeholder="GPU, CPU, country..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </Field>
          <Field label="GPU" htmlFor="gpu">
            <TextInput
              id="gpu"
              placeholder="A10, 4090, L40..."
              value={gpu}
              onChange={(event) => setGpu(event.target.value)}
            />
          </Field>
          <Field label="Max price (USD/day)" htmlFor="maxPrice">
            <TextInput
              id="maxPrice"
              type="number"
              min={0}
              step="0.5"
              placeholder="10"
              value={maxPrice}
              onChange={(event) => setMaxPrice(event.target.value)}
            />
          </Field>
          <Field label="Sort by" htmlFor="sort">
            <Select id="sort" value={sort} onChange={(event) => setSort(event.target.value)}>
              <option value="default">Default</option>
              <option value="price-asc">Cheapest first</option>
              <option value="price-desc">Most expensive</option>
              <option value="reliability">Best rated</option>
            </Select>
          </Field>
          <Field label="Show" htmlFor="limit">
            <Select id="limit" value={limit} onChange={(event) => setLimit(event.target.value)}>
              <option value="30">30</option>
              <option value="60">60</option>
              <option value="120">120</option>
              <option value="200">200</option>
            </Select>
          </Field>
        </div>
        <label className="mt-3 flex items-center gap-2 text-[12.5px] text-ink-300">
          <input
            type="checkbox"
            checked={availableOnly}
            onChange={(event) => setAvailableOnly(event.target.checked)}
            className="h-3.5 w-3.5 rounded border-ink-600 bg-ink-900 accent-accent-500"
          />
          Only show machines that are not rented right now
        </label>
      </Panel>

      {starting ? (
        <Panel
          title="Starting up"
          icon="zap"
          actions={<Badge tone="accent">Order #{starting.orderId}</Badge>}
        >
          <RentalStartupTracker
            orderId={starting.orderId}
            label={starting.label}
            autoDeploy={autoDeploy}
            onDismiss={() => setStarting(null)}
          />
        </Panel>
      ) : null}

      {/* The listing, and the machine the operator has open beside it. */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel
          title="Live listings"
          icon="server"
          actions={<Badge tone="neutral">{entries.length} shown</Badge>}
          bodyClassName="p-0"
        >
          {loading && !data ? (
            <TableRowsSkeleton rows={6} />
          ) : error && !data ? (
            <EmptyState
              icon={<Icon name="alert" size={22} />}
              title="Nothing to show yet"
              description="The marketplace could not be read. Fix the connection and try again."
            />
          ) : entries.length === 0 ? (
            <EmptyState
              icon={<Icon name="search" size={22} />}
              title="No machines match those filters"
              description="Try widening the price limit or clearing the GPU filter."
            />
          ) : (
            <Table
              head={
                <>
                  <Th className="pl-5">Machine</Th>
                  <Th className="whitespace-nowrap">Specs</Th>
                  <Th className="whitespace-nowrap">Location</Th>
                  <Th className="text-right">Price / day</Th>
                  <Th className="pr-5">Status</Th>
                </>
              }
            >
              {entries.map((entry) => (
                <tr
                  key={entry.id}
                  onClick={() => openMachine(entry.id, 'view')}
                  className={`cursor-pointer transition-colors ${
                    selected?.id === entry.id
                      ? 'bg-accent-500/10'
                      : 'hover:bg-ink-800/40'
                  }`}
                >
                  <Td className="pl-5">
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        openMachine(entry.id, 'view');
                      }}
                      aria-label={`See the details of ${entry.gpu ?? entry.label}`}
                      className="block min-w-0 max-w-[195px] text-left"
                    >
                      <span
                        className="block truncate text-[13px] font-semibold text-ink-100"
                        title={entry.label}
                      >
                        {entry.gpu ?? entry.label}
                      </span>
                      <span
                        className="mt-0.5 block truncate text-[11.5px] text-ink-400"
                        title={entry.cpu}
                      >
                        {entry.cpu ?? 'CPU machine'}
                      </span>
                    </button>
                  </Td>
                  <Td>
                    <span className="block whitespace-nowrap text-[12.5px] text-ink-200">
                      <span className="text-ink-500">RAM</span> {entry.ramGb ? `${entry.ramGb} GB` : '-'}
                    </span>
                    <span className="mt-0.5 block whitespace-nowrap text-[11.5px] text-ink-400">
                      <span className="text-ink-500">Cores</span> {entry.cpus ?? '-'}
                    </span>
                    <span className="mt-0.5 block whitespace-nowrap text-[11.5px] text-ink-400">
                      <span className="text-ink-500">Trainer</span> {cpuTrainerLabel(entry.cpu)}
                    </span>
                    <span className="mt-0.5 block whitespace-nowrap text-[11.5px] text-ink-400">
                      <span className="text-ink-500">Disk</span> {formatDisk(entry.disk)}
                    </span>
                  </Td>
                  <Td>
                    <span className="block text-[12.5px] text-ink-200">{entry.country ?? '-'}</span>
                    <span className="mt-0.5 block text-[11.5px] text-ink-400">
                      <span className="text-ink-500">Network</span>{' '}
                      {entry.downloadMbps ? `${entry.downloadMbps.toFixed(0)} Mbps` : '-'}
                    </span>
                  </Td>
                  <Td className="whitespace-nowrap text-right">
                    <span className="tabular block text-[13px] font-semibold text-ink-50">
                      {usd(entry.onDemandUsdPerDay)}
                    </span>
                    <span className="mt-0.5 block text-[11.5px] text-ink-400">
                      <span className="text-ink-500">Spot</span>{' '}
                      {entry.spotUsdPerDay ? usd(entry.spotUsdPerDay) : '-'}
                    </span>
                  </Td>
                  <Td className="whitespace-nowrap pr-5">
                    <div className="flex items-center justify-between gap-3">
                      {entry.rented ? (
                        <Badge tone="negative">
                          <Dot tone="negative" />
                          rented
                        </Badge>
                      ) : (
                        <Badge tone="positive">
                          <Dot tone="positive" />
                          available
                        </Badge>
                      )}
                      <Icon name="chevron-right" size={14} className="text-ink-600" />
                    </div>
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Panel>

        {/*
          The detail panel sticks beside the listing.

          The listing is 60 rows tall and the detail is a screenful, so
          without this the operator scrolls the list and the panel they
          opened goes off the top. The panel holds its own height and scrolls
          inside it instead of growing with the page.
        */}
        <Panel
          title="Rental details"
          icon="wallet"
          className="xl:sticky xl:top-4 xl:flex xl:max-h-[calc(100vh-2rem)] xl:flex-col xl:overflow-hidden"
          bodyClassName="xl:min-h-0 xl:flex-1 xl:overflow-y-auto p-5"
        >
          {selected ? (
            <MachineDetail
              entry={selected}
              confirming={confirming}
              type={type}
              busy={busy}
              error={rentError}
              done={done && done.id === selected.id ? done.message : null}
              onTypeChange={setType}
              onConfirm={() => setConfirming(true)}
              onCancel={() => setConfirming(false)}
              onRent={() => void rent()}
            />
          ) : (
            <EmptyState
              icon={<Icon name="rig" size={22} />}
              title="No machine selected"
              description="Pick a listing to see its full specification and rent it."
            />
          )}
        </Panel>
      </div>
        </>
      ) : (
        <ProviderMarketplacePanel
          providerData={providerData}
          providerRentBusy={providerRentBusy}
          providerRentMessage={providerRentMessage}
          providerRentError={providerRentError}
          onRent={rentProviderOffer}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function ProviderMarketplacePanel({
  providerData,
  providerRentBusy,
  providerRentMessage,
  providerRentError,
  onRent,
}: {
  providerData: { providers: ProviderMarketplaceResult[] } | null;
  providerRentBusy: string | null;
  providerRentMessage: string | null;
  providerRentError: string | null;
  onRent: (
  provider: 'vast' | 'runpod' | 'vultr',
    offer: ProviderMarketplaceResult['offers'][number],
  ) => void;
}) {
  const providers = providerData?.providers ?? [];
  const hasProviders = providers.some((provider) => provider.configured || provider.offers.length > 0);

  return hasProviders ? (
    <Panel
      title="Other provider offers"
      icon="globe"
      eyebrow="VAST · RUNPOD · TENSORDOCK · AKASH"
      actions={<Badge tone="neutral">provider marketplace</Badge>}
    >
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {providers.map((provider) => (
          <div key={provider.provider} className="rounded-xl border border-ink-800 bg-ink-850/30 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[12px] font-semibold text-ink-100">{provider.providerName}</p>
              <Badge tone={provider.error ? 'negative' : provider.configured ? 'positive' : 'neutral'}>
                {provider.error ? 'error' : provider.configured ? `${provider.offers.length} offers` : 'not connected'}
              </Badge>
            </div>
            {provider.error ? (
              <p className="mt-2 text-[10.5px] text-rose-300">{provider.error}</p>
            ) : provider.offers.length ? (
              <div className="mt-3 space-y-2">
                {provider.offers.slice(0, 4).map((offer) => (
                  <div key={offer.id} className="rounded-lg bg-ink-950/35 px-2 py-1.5 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-ink-300" title={offer.label}>{offer.label}</span>
                      <span className="tabular whitespace-nowrap text-ink-100">
                        {offer.priceUsdPerHour === undefined ? '-' : `${usd(offer.priceUsdPerHour)}/h`}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-[10px] text-ink-500" title={offer.cpu}>
                      <span className="text-ink-600">CPU</span>{' '}
                      {offer.cpu ?? (provider.provider === 'runpod' ? 'varies by pod' : 'not published')}
                    </p>
                    {offer.cpu ? (
                      <p className="mt-0.5 truncate text-[10px] text-ink-500" title="Estimated from the published CPU model">
                        <span className="text-ink-600">Trainer</span>{' '}{cpuTrainerLabel(offer.cpu)}
                      </p>
                    ) : null}
                        {provider.provider === 'vast' || provider.provider === 'runpod' || provider.provider === 'vultr' ? (
                      <button
                        type="button"
                        onClick={() => onRent(provider.provider as 'vast' | 'runpod' | 'vultr', offer)}
                        disabled={providerRentBusy !== null || offer.priceUsdPerHour === undefined}
                        className="mt-2 w-full rounded-md border border-accent-500/30 px-2 py-1 text-[10.5px] font-semibold text-accent-300 transition-colors hover:bg-accent-500/10 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {providerRentBusy === `${provider.provider}:${offer.id}` ? 'Submitting...' : 'Rent for mining'}
                      </button>
                        ) : offer.externalUrl ? (
                          <a
                            href={offer.externalUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-2 block w-full rounded-md border border-ink-700 px-2 py-1 text-center text-[10.5px] font-semibold text-ink-300 transition-colors hover:bg-ink-800/70"
                          >
                            Open provider
                          </a>
                        ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-[10.5px] text-ink-500">
                Add an API key in Settings to load this provider&apos;s offers.
              </p>
            )}
          </div>
        ))}
      </div>
      {providerRentMessage ? <Callout tone="success" title="Provider rental submitted">{providerRentMessage}</Callout> : null}
      {providerRentError ? <Callout tone="danger" title="Provider rental failed">{providerRentError}</Callout> : null}
    </Panel>
  ) : (
    <EmptyState
      icon={<Icon name="globe" size={22} />}
      title="No provider offers yet"
      description="Connect Vast, RunPod, TensorDock, or Akash in Settings to load their marketplace options."
    />
  );
}

/* ------------------------------------------------------------------ */

/**
 * The machine the operator has open: everything the listing says about it,
 * and the approval that rents it.
 */
function MachineDetail({
  entry,
  confirming,
  type,
  busy,
  error,
  done,
  onTypeChange,
  onConfirm,
  onCancel,
  onRent,
}: {
  entry: MarketplaceEntry;
  confirming: boolean;
  type: RentalType;
  busy: boolean;
  error: string | null;
  done: string | null;
  onTypeChange: (type: RentalType) => void;
  onConfirm: () => void;
  onCancel: () => void;
  onRent: () => void;
}) {
  const price = type === 'spot' ? entry.spotUsdPerDay : entry.onDemandUsdPerDay;

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[15px] font-bold text-ink-50" title={entry.label}>
            {entry.gpu ?? entry.label}
          </p>
          <p className="mt-0.5 truncate text-[12px] text-ink-400" title={entry.cpu}>
            {entry.cpu ?? 'CPU machine'}
          </p>
        </div>
        {entry.rented ? (
          <Badge tone="negative">
            <Dot tone="negative" />
            rented
          </Badge>
        ) : (
          <Badge tone="positive">
            <Dot tone="positive" />
            available
          </Badge>
        )}
      </div>

      <div>
        <p className="eyebrow">Specification</p>
        <div className="mt-2">
          <KeyValue label="RAM">{entry.ramGb ? `${entry.ramGb} GB` : '-'}</KeyValue>
          <KeyValue label="Cores">{entry.cpus ?? '-'}</KeyValue>
          <KeyValue label="CPU trainer">
            <Badge tone={entry.cpuTrainer === 'dead' ? 'negative' : entry.cpuTrainer === 'unknown' ? 'neutral' : 'info'}>
              {cpuTrainerLabel(entry.cpu)}
            </Badge>
          </KeyValue>
          <KeyValue label="Disk">{entry.disk?.trim() ?? '-'}</KeyValue>
          <KeyValue label="Country">{entry.country ?? '-'}</KeyValue>
          <KeyValue label="Network">
            {entry.downloadMbps ? `${entry.downloadMbps.toFixed(0)} Mbps` : '-'}
          </KeyValue>
          <KeyValue label="CUDA">{entry.cudaVersion ?? '-'}</KeyValue>
        </div>
      </div>

      <div className="flex items-end justify-between gap-3 border-t border-ink-800 pt-3">
        <div>
          <p className="eyebrow">On-demand</p>
          <p className="tabular text-lg font-semibold text-ink-50">
            {usd(entry.onDemandUsdPerDay)}
            <span className="ml-1 text-[12px] font-normal text-ink-500">/day</span>
          </p>
        </div>
        <div className="text-right">
          <p className="eyebrow">Spot</p>
          <p className="tabular text-[13px] text-ink-300">
            {entry.spotUsdPerDay ? `${usd(entry.spotUsdPerDay)}/day` : '-'}
          </p>
        </div>
      </div>

      {entry.partialGpuRental ? (
        <p className="flex items-center gap-1.5 text-[11.5px] text-ink-500">
          <Dot tone="info" /> Supports renting a single GPU.
        </p>
      ) : null}

      {done ? (
        <Callout tone="success" title="Order submitted">
          {done} The tracker above follows it until the miner is running.
        </Callout>
      ) : null}

      {error ? <Callout tone="danger">{error}</Callout> : null}

      {confirming ? (
        <div className="rounded-xl border border-accent-500/30 bg-accent-500/10 p-3.5">
          <p className="eyebrow">Confirm this rental</p>
          <p className="mt-1.5 text-[13px] leading-relaxed text-ink-200">
            You are about to rent{' '}
            <span className="font-medium">{entry.gpu ?? `machine ${entry.id}`}</span> for{' '}
            <span className="tabular font-medium text-ink-50">{usd(price)}</span> per day.
          </p>
          <div className="mt-3 space-y-2">
            <Field label="Rental type" htmlFor={`type-${entry.id}`}>
              <Select
                id={`type-${entry.id}`}
                value={type}
                onChange={(event) => onTypeChange(event.target.value as RentalType)}
              >
                <option value="on-demand">On-demand - billed per day</option>
                <option value="spot" disabled={!entry.spotUsdPerDay}>
                  Spot - pay for what you use{entry.spotUsdPerDay ? '' : ' (not offered)'}
                </option>
              </Select>
            </Field>
            <p className="text-[11.5px] leading-relaxed text-ink-400">
              Clore bills the daily rate for the time the machine runs. The console stops the miner
              and cancels the order when you ask it to.
            </p>
            <div className="flex gap-2">
              <Button size="sm" onClick={onRent} disabled={busy}>
                {busy ? <Spinner /> : null}
                Approve and rent
              </Button>
              <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
                Cancel
              </Button>
            </div>
          </div>
        </div>
      ) : done ? (
        // The order is placed. Offering the button again would invite a
        // second order on a machine this account already holds.
        <p className="text-[11.5px] leading-relaxed text-ink-500">
          This machine has been rented. Watch it start in the tracker above.
        </p>
      ) : (
        <Button size="sm" onClick={onConfirm} disabled={entry.rented} className="w-full">
          {entry.rented ? 'Already rented' : 'Rent this machine'}
        </Button>
      )}
    </div>
  );
}

/**
 * The lowest daily rate in a list of prices.
 *
 * A zero spot price means the machine is not offered on spot at all, so it is
 * left out rather than counted as the cheapest.
 */
function lowestPrice(values: number[]): number | null {
  const usable = values.filter((value) => Number.isFinite(value) && value > 0);
  return usable.length > 0 ? Math.min(...usable) : null;
}

/**
 * Clore's disk field is not always a size.
 *
 * Most listings say "558.5123GB", but some carry the drive's model name
 * instead - "SAMSUNG MZVL8512HE" - which is noise in a table and, at that
 * length, wide enough to push the whole listing off its panel. So the size is
 * pulled out when there is one and the model is left out of the table; the
 * detail panel beside it still shows the listing's own wording.
 */
function formatDisk(disk: string | undefined): string {
  const value = disk?.trim();
  if (!value) return '-';
  const match = value.match(/([\d.]+)\s*(TB|GB|MB)/i);
  if (!match) return '-';
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return '-';
  const unit = match[2].toUpperCase();
  const rounded =
    amount >= 100 ? Math.round(amount).toString() : amount.toFixed(1).replace(/\.0$/, '');
  return `${rounded} ${unit}`;
}
