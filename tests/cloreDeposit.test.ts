import { describe, expect, it } from 'vitest';

import { cloreDepositOptions, cloreDepositProgress, type CloreDepositWatch } from '@/lib/clore/deposit';
import type { CloreWallet } from '@/lib/types';

const usdAddress = `0x${'a'.repeat(40)}`;
const cloreAddress = `0x${'b'.repeat(40)}`;
const btcAddress = `bc1q${'a'.repeat(38)}`;
const wallets: CloreWallet[] = [
  { name: 'USD-Blockchain', deposit: usdAddress, balance: 16.59 },
  { name: 'CLORE-Blockchain', deposit: cloreAddress, balance: 0 },
  { name: 'bitcoin', deposit: btcAddress, balance: 0 },
];

describe('Clore deposit destinations', () => {
  it('uses each live wallet address only for its documented asset and network', () => {
    const options = cloreDepositOptions(wallets);
    expect(options.map((option) => option.key)).toEqual([
      'USDT-ethereum', 'USDT-bnb', 'USDC-ethereum', 'USDC-bnb', 'CLORE-ethereum', 'BTC-bitcoin',
    ]);
    expect(options.filter((option) => option.asset === 'USDT' || option.asset === 'USDC').every((option) => option.address === usdAddress && option.walletName === 'USD-Blockchain')).toBe(true);
    expect(options.find((option) => option.asset === 'CLORE')?.address).toBe(cloreAddress);
    expect(options.find((option) => option.asset === 'BTC')?.address).toBe(btcAddress);
  });

  it('does not display malformed or testnet addresses as deposit QR codes', () => {
    expect(cloreDepositOptions([
      { name: 'USD-Blockchain', deposit: 'not-an-address', balance: 1 },
      { name: 'bitcoin', deposit: `tb1q${'a'.repeat(38)}`, balance: 1 },
    ])).toEqual([]);
  });
});

describe('Clore deposit balance watch', () => {
  const watch: CloreDepositWatch = { key: 'USDT-ethereum', asset: 'USDT', walletName: 'USD-Blockchain', address: usdAddress, baseline: 10, amount: 20, startedAt: 1 };

  it('shows partial credit and caps the displayed meter at 100%', () => {
    expect(cloreDepositProgress(watch, [{ ...wallets[0], balance: 15 }])).toEqual({ credited: 5, percent: 25 });
    expect(cloreDepositProgress(watch, [{ ...wallets[0], balance: 35 }])).toEqual({ credited: 25, percent: 100 });
  });

  it('stops tracking when the account address changes or wallet data is missing', () => {
    expect(cloreDepositProgress(watch, [])).toBeNull();
    expect(cloreDepositProgress(watch, [{ ...wallets[0], deposit: cloreAddress }])).toBeNull();
  });
});
