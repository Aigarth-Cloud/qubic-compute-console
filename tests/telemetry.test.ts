import { describe, expect, it } from 'vitest';

import {
  appendTelemetrySample,
  buildTelemetryCommand,
  gpuEnergyInterval,
  parseTelemetry,
  telemetrySample,
  TELEMETRY_HISTORY_LIMIT,
} from '@/lib/miner/telemetry';

/**
 * A reading off a real rental, taken on 2026-11-07.
 *
 * The machine is a 16-thread i5 with one RTX 5060 Ti, no cgroup CPU cap and
 * no memory cap, so the container's own numbers are what it gets.
 */
const SAMPLE = [
  '###TELEMETRY###',
  'CPU_CORES=16',
  'CPU_LIMIT_CORES=16',
  'CPU_MACHINE_USAGE=100',
  'CPU_CONTAINER_USAGE=100',
  'CPU_MODEL=13th Gen Intel(R) Core(TM) i5-13400F',
  'CPU_LOAD=16.13 16.23 16.28',
  'CPU_THROTTLED=0',
  'CPU_PERIODS=0',
  'MEM_USED_MB=2087',
  'MEM_LIMIT_MB=0',
  'MEM_TOTAL_MB=64019',
  'MEM_AVAILABLE_MB=60324',
  'DISK_USED_MB=145729',
  'DISK_TOTAL_MB=848295',
  'GPU=0|NVIDIA GeForce RTX 5060 Ti|100|1390|16311|52|64.33',
  '###END###',
].join('\n');

describe('reading a machine\'s own resources', () => {
  it('reads the CPU, the memory and the disk', () => {
    const telemetry = parseTelemetry(SAMPLE, 1_700_000_000_000);

    expect(telemetry?.at).toBe(1_700_000_000_000);
    expect(telemetry?.cpu?.cores).toBe(16);
    expect(telemetry?.cpu?.machineUsagePct).toBe(100);
    expect(telemetry?.cpu?.containerUsagePct).toBe(100);
    expect(telemetry?.cpu?.model).toBe('13th Gen Intel(R) Core(TM) i5-13400F');
    expect(telemetry?.cpu?.load).toEqual([16.13, 16.23, 16.28]);
    expect(telemetry?.memory?.usedMb).toBe(2087);
    expect(telemetry?.memory?.totalMb).toBe(64019);
    expect(telemetry?.memory?.availableMb).toBe(60324);
    expect(telemetry?.disk?.usedMb).toBe(145729);
    expect(telemetry?.disk?.totalMb).toBe(848295);
  });

  it('reads the GPU', () => {
    const telemetry = parseTelemetry(SAMPLE);

    expect(telemetry?.gpus).toHaveLength(1);
    expect(telemetry?.gpus[0]).toEqual({
      index: 0,
      name: 'NVIDIA GeForce RTX 5060 Ti',
      utilisationPct: 100,
      memoryUsedMb: 1390,
      memoryTotalMb: 16311,
      temperatureC: 52,
      powerW: 64.33,
    });
  });

  it('reads several cards', () => {
    const raw = [
      'CPU_CORES=8',
      'GPU=0|NVIDIA GeForce RTX 5090|97|1200|32607|61|340.50',
      'GPU=1|NVIDIA GeForce RTX 5090|4|900|32607|38|120.25',
    ].join('\n');

    const telemetry = parseTelemetry(raw);

    expect(telemetry?.gpus).toHaveLength(2);
    expect(telemetry?.gpus[1]?.utilisationPct).toBe(4);
    expect(telemetry?.gpus[1]?.memoryTotalMb).toBe(32607);
  });

  it('leaves out what the machine did not report', () => {
    // A card that cannot report its power draw says so, and a missing value
    // must not turn into a zero that looks like a measurement.
    const raw = ['CPU_CORES=4', 'GPU=0|AMD Radeon PRO W7900|55|2048|32768|[N/A]|[N/A]'].join('\n');

    const telemetry = parseTelemetry(raw);

    expect(telemetry?.gpus[0]?.utilisationPct).toBe(55);
    expect(telemetry?.gpus[0]?.memoryUsedMb).toBe(2048);
    expect(telemetry?.gpus[0]?.temperatureC).toBeUndefined();
    expect(telemetry?.gpus[0]?.powerW).toBeUndefined();
    expect(telemetry?.cpu?.machineUsagePct).toBeUndefined();
    expect(telemetry?.memory).toBeUndefined();
  });

  it('reports the share of the cgroup periods that were throttled', () => {
    const raw = ['CPU_CORES=16', 'CPU_THROTTLED=25', 'CPU_PERIODS=100'].join('\n');

    expect(parseTelemetry(raw)?.cpu?.throttledPct).toBe(25);
  });

  it('leaves the memory cap out when the host sets none', () => {
    // "max" and the cgroup v1 sentinel both mean uncapped.
    expect(parseTelemetry(SAMPLE)?.memory?.limitMb).toBeUndefined();
    expect(parseTelemetry('MEM_USED_MB=10\nMEM_LIMIT_MB=16384')?.memory?.limitMb).toBe(16384);
  });

  it('has nothing to say about output that is not a reading', () => {
    expect(parseTelemetry('')).toBeUndefined();
    expect(parseTelemetry('###END###\n')).toBeUndefined();
  });
});

describe('the command that takes the reading', () => {
  it('reads the cgroup rather than trusting /proc for the container', () => {
    // Inside a Clore container /proc describes the host, so the container's
    // own allowance has to come from the cgroup.
    const command = buildTelemetryCommand();

    expect(command).toContain('/sys/fs/cgroup/cpu.stat');
    expect(command).toContain('/sys/fs/cgroup/memory.current');
    expect(command).toContain('nvidia-smi');
  });

  it('marks every card line so the reader can tell it apart', () => {
    // `nvidia-smi` prints bare CSV. Without the marker the reader has no way
    // to tell a card line from anything else the machine printed, and the
    // cards go missing while the rest of the reading still looks fine.
    const command = buildTelemetryCommand();

    expect(command).toContain('s/^/GPU=/');
  });

  it('does not build a command line out of anything the machine sends back', () => {
    // The command is a fixed script: it reads files and prints numbers, and
    // nothing it reads can become part of another command.
    const command = buildTelemetryCommand();

    expect(command).not.toContain('rm ');
    expect(command).not.toContain('curl ');
    expect(command).not.toContain('wget ');
  });
});

describe('the rolling history', () => {
  it('turns a reading into the percentages the trend lines use', () => {
    const telemetry = parseTelemetry(SAMPLE, 1_700_000_000_000);
    const sample = telemetrySample(telemetry!);

    expect(sample.t).toBe(1_700_000_000_000);
    expect(sample.gpuPct).toBe(100);
    expect(sample.cpuPct).toBe(100);
    // 1,390 MB of 16,311 MB is about 8.5%.
    expect(sample.vramPct).toBeCloseTo(8.52, 1);
    // The machine's RAM in use: 64,019 MB total less 60,324 MB free is
    // 3,695 MB, about 5.8% of the host's memory.
    expect(sample.ramPct).toBeCloseTo(5.77, 1);
    expect(sample.gpuTempC).toBe(52);
    expect(sample.gpuPowerW).toBe(64.33);
  });

  it('leaves out what the machine did not report', () => {
    const telemetry = parseTelemetry('CPU_CORES=4');
    const sample = telemetrySample(telemetry!);

    expect(sample.gpuPct).toBeUndefined();
    expect(sample.vramPct).toBeUndefined();
    expect(sample.ramPct).toBeUndefined();
    expect(sample.cpuPct).toBeUndefined();
    expect(sample.gpuPowerW).toBeUndefined();
  });

  it('sums all card watts and tracks the hottest card', () => {
    const reading = parseTelemetry('GPU=0|RTX 5090|80|100|1000|62|300\nGPU=1|RTX 5090|70|100|1000|71|250', 1000)!;
    expect(telemetrySample(reading)).toMatchObject({ gpuTempC: 71, gpuPowerW: 550 });
    const incomplete = parseTelemetry('GPU=0|RTX 5090|80|100|1000|62|300\nGPU=1|RTX 5090|70|100|1000|71|[N/A]', 1000)!;
    expect(telemetrySample(incomplete).gpuPowerW).toBeUndefined();
  });

  it('integrates watt readings into kWh and excludes long or missing intervals', () => {
    const first = { t: 0, gpuPowerW: 200 };
    const second = { t: 60_000, gpuPowerW: 400 };
    expect(gpuEnergyInterval(first, second)).toEqual({ kwh: 0.005, hours: 1 / 60 });
    expect(gpuEnergyInterval(second, { t: 12 * 60_000, gpuPowerW: 400 })).toEqual({ kwh: 0, hours: 0 });
    expect(gpuEnergyInterval(first, { t: 60_000 })).toEqual({ kwh: 0, hours: 0 });
  });

  it('keeps the newest readings and drops the oldest', () => {
    let history = appendTelemetrySample(undefined, { t: 1, gpuPct: 1 });
    for (let i = 2; i <= TELEMETRY_HISTORY_LIMIT + 10; i += 1) {
      history = appendTelemetrySample(history, { t: i, gpuPct: i });
    }

    expect(history).toHaveLength(TELEMETRY_HISTORY_LIMIT);
    expect(history[0].gpuPct).toBe(11);
    expect(history[history.length - 1].gpuPct).toBe(TELEMETRY_HISTORY_LIMIT + 10);
  });

  it('never grows past the limit, however many readings arrive', () => {
    let history = appendTelemetrySample(undefined, { t: 0, gpuPct: 0 });
    for (let i = 0; i < 500; i += 1) {
      history = appendTelemetrySample(history, { t: i, gpuPct: i });
    }

    expect(history.length).toBeLessThanOrEqual(TELEMETRY_HISTORY_LIMIT);
  });
});
