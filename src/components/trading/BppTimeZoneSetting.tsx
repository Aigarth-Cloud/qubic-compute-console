'use client';

import { useEffect, useState } from 'react';
import { deviceTimeZone, readBppTimeZonePreference, setBppTimeZonePreference } from '@/lib/client/bppTimeZone';

export function BppTimeZoneSetting() {
  const [choice, setChoice] = useState('device');
  const [device, setDevice] = useState('Detecting…');
  const [zones, setZones] = useState<string[]>([]);
  useEffect(() => {
    setChoice(readBppTimeZonePreference());
    setDevice(deviceTimeZone());
    setZones(typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []);
  }, []);

  return <section className="rounded-2xl border border-ink-800 bg-ink-900 p-5">
    <h2 className="text-base font-semibold text-ink-100">BPP9000 display timezone</h2>
    <p className="mt-1 text-sm text-ink-400">Prediction, chart and position times use this zone. The default follows this device.</p>
    <label htmlFor="bpp-time-zone" className="mt-4 block text-xs font-semibold text-ink-300">Time zone</label>
    <select id="bpp-time-zone" value={choice} onChange={event => { setChoice(event.target.value); setBppTimeZonePreference(event.target.value); }} className="mt-1.5 w-full max-w-md rounded-xl border border-ink-700 bg-ink-850 px-3 py-2.5 text-sm text-ink-100">
      <option value="device">Use this device ({device})</option>
      {choice !== 'device' && !zones.includes(choice) && <option value={choice}>{choice}</option>}
      {zones.map(zone => <option key={zone} value={zone}>{zone}</option>)}
    </select>
    <p className="mt-2 text-xs text-ink-500">Saved in this browser. Changing it updates the BPP9000 display without changing market hours.</p>
  </section>;
}
