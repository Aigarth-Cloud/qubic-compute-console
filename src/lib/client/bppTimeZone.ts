'use client';

import { useEffect, useState } from 'react';

const KEY = 'qrc-bpp-time-zone';
const CHANGE = 'qrc-bpp-time-zone-change';

export function validTimeZone(value: string): boolean {
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; }
  catch { return false; }
}

export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

export function readBppTimeZonePreference(): string {
  try {
    const saved = localStorage.getItem(KEY);
    return saved && validTimeZone(saved) ? saved : 'device';
  } catch { return 'device'; }
}

export function setBppTimeZonePreference(value: string): void {
  if (value !== 'device' && !validTimeZone(value)) throw new Error('Choose a valid timezone.');
  try {
    if (value === 'device') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, value);
  } catch { /* The choice still applies in this page view. */ }
  window.dispatchEvent(new CustomEvent(CHANGE, { detail: value }));
}

export function useBppTimeZone(): string {
  const [timeZone, setTimeZone] = useState('local time');
  useEffect(() => {
    const refresh = () => setTimeZone(readBppTimeZonePreference() === 'device' ? deviceTimeZone() : readBppTimeZonePreference());
    const changed = (event: Event) => {
      const choice = (event as CustomEvent<string>).detail;
      setTimeZone(choice === 'device' ? deviceTimeZone() : choice);
    };
    refresh();
    window.addEventListener(CHANGE, changed);
    window.addEventListener('storage', refresh);
    return () => { window.removeEventListener(CHANGE, changed); window.removeEventListener('storage', refresh); };
  }, []);
  return timeZone;
}

export function formatBppHour(value: number, timeZone: string): string {
  return new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
    ...(validTimeZone(timeZone) ? { timeZone } : {}) });
}

export function formatBppTime(value: number, timeZone: string): string {
  return new Date(value).toLocaleTimeString(undefined, { hour12: false, ...(validTimeZone(timeZone) ? { timeZone } : {}) });
}
