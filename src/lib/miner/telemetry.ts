import type { SshSession } from '../ssh/client';

import type { GpuTelemetry, ResourceTelemetry, TelemetrySample } from '../types';

/**
 * Live resource telemetry from a rented machine.
 *
 * The console already opens an SSH session to every live rental on every
 * monitoring cycle, so the readings are taken in that session - one extra
 * command on a connection that is already open, not another connection over
 * Clore's slow proxy.
 *
 * **The container is not the machine.** Inside a Clore container `/proc/meminfo`
 * and `/proc/stat` describe the *host*: the whole server's memory and CPU,
 * not the rental's share of them. A rental capped at two CPU cores on a
 * sixty-four core server would report sixty-four cores and the server's load.
 * So the numbers that describe the rental come from the cgroup
 * (`/sys/fs/cgroup`), and the numbers that describe the machine's free
 * capacity come from `/proc` - the host's RAM and CPU are what is actually
 * available to be used.
 *
 * The GPU readings come from `nvidia-smi`, which is present wherever the
 * CUDA driver is, which is wherever a GPU trainer can run at all.
 */

/**
 * The command that takes one reading.
 *
 * Everything is printed as `KEY=VALUE` lines with one `GPU=` line per card,
 * so the output is trivial to parse and a field that is not there is simply a
 * field the machine did not report.
 */
export function buildTelemetryCommand(): string {
  return [
    'echo "###TELEMETRY###"',

    // --- CPU -------------------------------------------------------------
    // The counters are sampled a second apart, which is also how the
    // utilisation is worked out: two samples and the time between them.
    'cores=$(grep -c "^processor" /proc/cpuinfo 2>/dev/null || echo 0)',
    'model=$(grep -m1 "^model name" /proc/cpuinfo 2>/dev/null | cut -d: -f2- | sed "s/^ *//")',
    'load=$(cut -d" " -f1-3 /proc/loadavg 2>/dev/null)',
    'read _ u1 n1 s1 i1 w1 q1 sq1 st1 _ < /proc/stat',
    'cg2a=$(grep "^usage_usec" /sys/fs/cgroup/cpu.stat 2>/dev/null | cut -d" " -f2)',
    'cg1a=$(cat /sys/fs/cgroup/cpu/cpuacct.usage 2>/dev/null)',
    'sleep 1',
    'read _ u2 n2 s2 i2 w2 q2 sq2 st2 _ < /proc/stat',
    'cg2b=$(grep "^usage_usec" /sys/fs/cgroup/cpu.stat 2>/dev/null | cut -d" " -f2)',
    'cg1b=$(cat /sys/fs/cgroup/cpu/cpuacct.usage 2>/dev/null)',
    // The machine's own utilisation, which includes any other tenant.
    't1=$((u1+n1+s1+i1+w1+q1+sq1+st1)); t2=$((u2+n2+s2+i2+w2+q2+sq2+st2))',
    'i1t=$((i1+w1)); i2t=$((i2+w2))',
    'machine=""',
    'if [ "$t2" -gt "$t1" ]; then machine=$(( (100*((t2-t1)-(i2t-i1t)))/(t2-t1) )); fi',
    // This container\'s usage against the allowance it was given.
    'limit=""',
    'container=""',
    'if [ -n "$cg2a" ] && [ -n "$cg2b" ] && [ "$cg2b" -gt "$cg2a" ]; then',
    '  b=$(cut -d" " -f1 /sys/fs/cgroup/cpu.max 2>/dev/null)',
    '  p=$(cut -d" " -f2 /sys/fs/cgroup/cpu.max 2>/dev/null)',
    '  if [ "$b" = "max" ] || [ -z "$p" ] || [ "$p" -le 0 ]; then limit=$cores; else limit=$(( (b + p - 1) / p )); fi',
    '  container=$(( (cg2b - cg2a) / 10000 / limit ))',
    'elif [ -n "$cg1a" ] && [ -n "$cg1b" ] && [ "$cg1b" -gt "$cg1a" ]; then',
    '  q=$(cat /sys/fs/cgroup/cpu/cpu.cfs_quota_us 2>/dev/null)',
    '  p=$(cat /sys/fs/cgroup/cpu/cpu.cfs_period_us 2>/dev/null)',
    '  if [ -n "$q" ] && [ "$q" -gt 0 ] && [ -n "$p" ] && [ "$p" -gt 0 ]; then limit=$(( (q + p - 1) / p )); else limit=$cores; fi',
    '  container=$(( (cg1b - cg1a) / 10000000 / limit ))',
    'fi',
    'thr=$(grep "^nr_throttled" /sys/fs/cgroup/cpu.stat 2>/dev/null | cut -d" " -f2)',
    'per=$(grep "^nr_periods" /sys/fs/cgroup/cpu.stat 2>/dev/null | cut -d" " -f2)',
    'echo "CPU_CORES=$cores"',
    'echo "CPU_LIMIT_CORES=$limit"',
    'echo "CPU_MACHINE_USAGE=$machine"',
    'echo "CPU_CONTAINER_USAGE=$container"',
    'echo "CPU_MODEL=$model"',
    'echo "CPU_LOAD=$load"',
    'echo "CPU_THROTTLED=$thr"',
    'echo "CPU_PERIODS=$per"',

    // --- memory ----------------------------------------------------------
    'mem_used=""',
    'mem_limit=""',
    'if [ -f /sys/fs/cgroup/memory.current ]; then',
    '  mem_used=$(cat /sys/fs/cgroup/memory.current 2>/dev/null)',
    '  mem_limit=$(cat /sys/fs/cgroup/memory.max 2>/dev/null)',
    'elif [ -f /sys/fs/cgroup/memory/memory.usage_in_bytes ]; then',
    '  mem_used=$(cat /sys/fs/cgroup/memory/memory.usage_in_bytes 2>/dev/null)',
    '  mem_limit=$(cat /sys/fs/cgroup/memory/memory.limit_in_bytes 2>/dev/null)',
    'fi',
    // "max" and the cgroup v1 "no limit" sentinel both mean uncapped.
    'case "$mem_limit" in ""|*[!0-9]*) mem_limit="" ;; esac',
    'if [ -n "$mem_limit" ] && [ "$mem_limit" -gt 1000000000000 ]; then mem_limit=""; fi',
    'if [ -z "$mem_used" ]; then mem_used=0; fi',
    'host_total=$(grep "^MemTotal:" /proc/meminfo 2>/dev/null | cut -d: -f2 | tr -dc "0-9")',
    'host_avail=$(grep "^MemAvailable:" /proc/meminfo 2>/dev/null | cut -d: -f2 | tr -dc "0-9")',
    'if [ -z "$host_total" ]; then host_total=0; fi',
    'if [ -z "$host_avail" ]; then host_avail=0; fi',
    'echo "MEM_USED_MB=$(( mem_used / 1048576 ))"',
    'echo "MEM_LIMIT_MB=$(( mem_limit / 1048576 ))"',
    'echo "MEM_TOTAL_MB=$(( host_total / 1024 ))"',
    'echo "MEM_AVAILABLE_MB=$(( host_avail / 1024 ))"',

    // --- disk ------------------------------------------------------------
    'disk=$(df -k / 2>/dev/null | tail -1 | sed "s/^ *//")',
    'disk_total=$(echo "$disk" | tr -s " " | cut -d" " -f2)',
    'disk_used=$(echo "$disk" | tr -s " " | cut -d" " -f3)',
    'case "$disk_total" in ""|*[!0-9]*) disk_total=0 ;; esac',
    'case "$disk_used" in ""|*[!0-9]*) disk_used=0 ;; esac',
    'echo "DISK_USED_MB=$(( disk_used / 1024 ))"',
    'echo "DISK_TOTAL_MB=$(( disk_total / 1024 ))"',

    // --- GPUs ------------------------------------------------------------
    // The comma is turned into a bar so a card name with a space in it does
    // not split the line, and every card is marked "GPU=" so the reader can
    // tell a card line from anything else the machine printed.
    'if command -v nvidia-smi >/dev/null 2>&1; then',
    '  nvidia-smi --query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw --format=csv,noheader,nounits 2>/dev/null | sed "s/, /|/g; s/^/GPU=/"',
    'fi',
    'echo "###END###"',
  ].join('\n');
}

/** A number the machine reported, or undefined when it reported nonsense. */
function number(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes('N/A') || trimmed.includes('[')) return undefined;
  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** One GPU line: `index|name|utilisation|memory used|memory total|temp|power`. */
function parseGpu(line: string): GpuTelemetry | undefined {
  const parts = line.split('|');
  const index = number(parts[0]);
  const name = parts[1]?.trim();
  if (index === undefined || !name) return undefined;
  return {
    index,
    name,
    utilisationPct: number(parts[2]),
    memoryUsedMb: number(parts[3]),
    memoryTotalMb: number(parts[4]),
    temperatureC: number(parts[5]),
    powerW: number(parts[6]),
  };
}

/**
 * Read one telemetry sample out of the command's output.
 *
 * A field the machine did not report is left out rather than guessed at, so
 * the page can say "not reported" instead of showing a zero that looks like
 * a measurement.
 */
export function parseTelemetry(raw: string, at = Date.now()): ResourceTelemetry | undefined {
  const values = new Map<string, string>();
  const gpus: GpuTelemetry[] = [];

  for (const rawLine of raw.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('GPU=')) {
      const gpu = parseGpu(line.slice(4));
      if (gpu) gpus.push(gpu);
      continue;
    }
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    values.set(line.slice(0, eq), line.slice(eq + 1));
  }

  if (values.size === 0 && gpus.length === 0) return undefined;

  const cores = number(values.get('CPU_CORES'));
  const machineUsagePct = number(values.get('CPU_MACHINE_USAGE'));
  const containerUsagePct = number(values.get('CPU_CONTAINER_USAGE'));
  const load = values.get('CPU_LOAD')?.trim().split(/\s+/).map(Number).filter(Number.isFinite);

  const throttled = number(values.get('CPU_THROTTLED'));
  const periods = number(values.get('CPU_PERIODS'));

  const memUsedMb = number(values.get('MEM_USED_MB'));
  const memTotalMb = number(values.get('MEM_TOTAL_MB'));
  const memAvailableMb = number(values.get('MEM_AVAILABLE_MB'));
  const memLimitMb = number(values.get('MEM_LIMIT_MB'));

  const diskUsedMb = number(values.get('DISK_USED_MB'));
  const diskTotalMb = number(values.get('DISK_TOTAL_MB'));

  const telemetry: ResourceTelemetry = { at, gpus };

  if (
    cores !== undefined ||
    machineUsagePct !== undefined ||
    containerUsagePct !== undefined ||
    values.has('CPU_MODEL')
  ) {
    telemetry.cpu = {
      machineUsagePct,
      containerUsagePct,
      cores: cores ?? 0,
      limitCores: number(values.get('CPU_LIMIT_CORES')),
      model: values.get('CPU_MODEL')?.trim() || undefined,
      load:
        load && load.length >= 3
          ? [load[0], load[1], load[2]]
          : undefined,
      throttledPct:
        throttled !== undefined && periods !== undefined && periods > 0
          ? Math.round((throttled / periods) * 1000) / 10
          : undefined,
    };
  }

  if (memUsedMb !== undefined || memTotalMb !== undefined) {
    telemetry.memory = {
      usedMb: memUsedMb ?? 0,
      totalMb: memTotalMb ?? 0,
      availableMb: memAvailableMb ?? 0,
      limitMb: memLimitMb && memLimitMb > 0 ? memLimitMb : undefined,
    };
  }

  if (diskUsedMb !== undefined || diskTotalMb !== undefined) {
    telemetry.disk = { usedMb: diskUsedMb ?? 0, totalMb: diskTotalMb ?? 0 };
  }

  return telemetry;
}

/**
 * Take one reading over an open SSH session.
 *
 * A failure here is never fatal to the caller: telemetry is a measurement,
 * and a measurement that cannot be taken is simply not stored.
 */
export async function collectTelemetry(
  session: SshSession,
): Promise<ResourceTelemetry | undefined> {
  try {
    const result = await session.exec(buildTelemetryCommand());
    return parseTelemetry(result.stdout);
  } catch {
    return undefined;
  }
}

/**
 * How many samples a rig keeps.
 *
 * The engine visits every rig on every cycle, so this is a few hours of
 * readings - long enough to show a trend, short enough that the state file
 * does not grow without limit.
 */
export const TELEMETRY_HISTORY_LIMIT = 60;

/** The average of the numbers the machine actually reported. */
function average(values: Array<number | undefined>): number | undefined {
  const reported = values.filter((value): value is number => value !== undefined);
  if (reported.length === 0) return undefined;
  return reported.reduce((total, value) => total + value, 0) / reported.length;
}

/** A share of a whole, as a percentage, or undefined when there is no whole. */
function percent(part: number, whole: number): number | undefined {
  if (!whole) return undefined;
  return (part / whole) * 100;
}

/**
 * The one-line summary of a reading, for the trend charts.
 *
 * Everything is a percentage so that readings from different machines can sit
 * on one axis. A field the machine did not report stays out of the sample
 * rather than becoming a zero.
 */
export function telemetrySample(telemetry: ResourceTelemetry): TelemetrySample {
  const usedVram = telemetry.gpus.reduce((total, gpu) => total + (gpu.memoryUsedMb ?? 0), 0);
  const totalVram = telemetry.gpus.reduce((total, gpu) => total + (gpu.memoryTotalMb ?? 0), 0);
  const temperatures = telemetry.gpus.map((gpu) => gpu.temperatureC).filter((value): value is number => value !== undefined);
  const power = telemetry.gpus.map((gpu) => gpu.powerW);

  return {
    t: telemetry.at,
    gpuPct: average(telemetry.gpus.map((gpu) => gpu.utilisationPct)),
    cpuPct: telemetry.cpu?.machineUsagePct,
    vramPct: percent(usedVram, totalVram),
    // The machine's own RAM in use, the same scope as the CPU figure: the
    // host's total minus what the host says is still free. The container's
    // own usage is a share of the host, not a utilisation, and mixing the
    // two would put a number on the chart that means something else.
    ramPct:
      telemetry.memory && telemetry.memory.totalMb
        ? percent(
            telemetry.memory.totalMb - telemetry.memory.availableMb,
            telemetry.memory.totalMb,
          )
        : undefined,
    gpuTempC: temperatures.length ? Math.max(...temperatures) : undefined,
    gpuPowerW: power.length && power.every((value) => value !== undefined && value >= 0)
      ? power.reduce<number>((total, value) => total + (value ?? 0), 0)
      : undefined,
  };
}

/**
 * Integrate reported GPU watts between two nearby readings. A long outage is
 * an unknown interval, not permission to assume the old wattage continued.
 */
export function gpuEnergyInterval(previous: TelemetrySample | undefined, next: TelemetrySample): {
  kwh: number;
  hours: number;
} {
  if (previous?.gpuPowerW === undefined || next.gpuPowerW === undefined) return { kwh: 0, hours: 0 };
  const elapsedMs = next.t - previous.t;
  if (elapsedMs <= 0 || elapsedMs > 10 * 60_000) return { kwh: 0, hours: 0 };
  const hours = elapsedMs / 3_600_000;
  return { kwh: ((previous.gpuPowerW + next.gpuPowerW) / 2 / 1000) * hours, hours };
}

/**
 * Add a sample to a rig's history, keeping the newest ones.
 *
 * The oldest sample is dropped once the history is full, so the list is
 * always the most recent readings and never grows past the limit.
 */
export function appendTelemetrySample(
  history: TelemetrySample[] | undefined,
  sample: TelemetrySample,
  limit = TELEMETRY_HISTORY_LIMIT,
): TelemetrySample[] {
  const next = [...(history ?? []), sample];
  return next.length > limit ? next.slice(next.length - limit) : next;
}
