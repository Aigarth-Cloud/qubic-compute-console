import type { CloreWallet } from '@/lib/types';

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const BTC_ADDRESS = /^(bc1[ac-hj-np-z02-9]{11,71}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/;

export type DepositAsset = 'USDT' | 'USDC' | 'CLORE' | 'BTC';
export type DepositWalletName = 'USD-Blockchain' | 'CLORE-Blockchain' | 'bitcoin';
export interface CloreDepositOption {
  key: string;
  asset: DepositAsset;
  network: string;
  walletName: DepositWalletName;
  address: string;
  balance: number;
  minimum: number;
}
export interface CloreDepositWatch {
  key: string;
  asset: DepositAsset;
  walletName: DepositWalletName;
  address: string;
  baseline: number;
  amount: number;
  startedAt: number;
}

/** The API supplies addresses and balances; Clore's published currency guide supplies networks. */
export function cloreDepositOptions(wallets: CloreWallet[]): CloreDepositOption[] {
  const usd = wallets.find((wallet) => wallet.name === 'USD-Blockchain' && EVM_ADDRESS.test(wallet.deposit));
  const clore = wallets.find((wallet) => wallet.name === 'CLORE-Blockchain' && EVM_ADDRESS.test(wallet.deposit));
  const btc = wallets.find((wallet) => wallet.name === 'bitcoin' && BTC_ADDRESS.test(wallet.deposit));
  return [
    ...(['USDT', 'USDC'] as const).flatMap((asset) => usd ? [
      { key: `${asset}-ethereum`, asset, network: 'Ethereum · ERC-20', walletName: 'USD-Blockchain' as const, address: usd.deposit, balance: usd.balance, minimum: 10 },
      { key: `${asset}-bnb`, asset, network: 'BNB Chain · BEP-20', walletName: 'USD-Blockchain' as const, address: usd.deposit, balance: usd.balance, minimum: 10 },
    ] : []),
    ...(clore ? [{ key: 'CLORE-ethereum', asset: 'CLORE' as const, network: 'Ethereum · ERC-20', walletName: 'CLORE-Blockchain' as const, address: clore.deposit, balance: clore.balance, minimum: 2_000 }] : []),
    ...(btc ? [{ key: 'BTC-bitcoin', asset: 'BTC' as const, network: 'Bitcoin mainnet', walletName: 'bitcoin' as const, address: btc.deposit, balance: btc.balance, minimum: 0 }] : []),
  ];
}

export function cloreDepositProgress(watch: CloreDepositWatch, wallets: CloreWallet[]): { credited: number; percent: number } | null {
  const wallet = wallets.find((item) => item.name === watch.walletName && item.deposit === watch.address);
  if (!wallet || !Number.isFinite(wallet.balance) || !Number.isFinite(watch.baseline) || !Number.isFinite(watch.amount) || watch.amount <= 0) return null;
  const credited = Math.max(0, wallet.balance - watch.baseline);
  return { credited, percent: Math.min(100, credited / watch.amount * 100) };
}
