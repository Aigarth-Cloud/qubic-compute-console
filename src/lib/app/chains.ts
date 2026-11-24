import type { ChainId } from './types';

/**
 * The chains a client can pay on.
 *
 * QUBIC is always available because it is what the pool mines. USDT is
 * accepted on the three networks it is most used on: Solana, Tron and BNB
 * Chain.
 */
export interface ChainDefinition {
  id: ChainId;
  /** "USDT on Solana". */
  label: string;
  /** The currency that is sent. */
  currency: 'USDT' | 'QUBIC';
  /** The network the currency travels on. */
  network: string;
  /** How many decimal places the asset has on the chain. */
  decimals: number;
  /**
   * How many decimal places a payment is actually made to.
   *
   * USDT has six decimals on the chains we accept, but a payment is made in
   * cents in practice - and the extra digits are what identify a deposit, so
   * they have to be visible in the amount the client is shown.
   */
  payPrecision: number;
  /** Whether the network carries a memo or tag that identifies the payer. */
  supportsMemo: boolean;
  /** A block explorer for the transaction, when there is one. */
  explorer?: string;
  /** How the deposit is recognised, spelled out for the client. */
  howToIdentify: string;
}

export const CHAINS: ChainDefinition[] = [
  {
    id: 'usdt-sol',
    label: 'USDT on Solana',
    currency: 'USDT',
    network: 'Solana',
    decimals: 6,
    payPrecision: 2,
    supportsMemo: false,
    explorer: 'https://solscan.io/tx/',
    howToIdentify:
      'Send the exact amount shown. The last digits make your deposit unique, so it can be matched to your order.',
  },
  {
    id: 'usdt-tron',
    label: 'USDT on Tron',
    currency: 'USDT',
    network: 'TRON',
    decimals: 6,
    payPrecision: 2,
    supportsMemo: true,
    explorer: 'https://tronscan.org/#/transaction/',
    howToIdentify:
      'Send the exact amount shown and attach the reference as the memo or tag.',
  },
  {
    id: 'usdt-bnb',
    label: 'USDT on BNB Chain',
    currency: 'USDT',
    network: 'BNB Chain',
    decimals: 6,
    payPrecision: 2,
    supportsMemo: false,
    explorer: 'https://bscscan.com/tx/',
    howToIdentify:
      'Send the exact amount shown. The last digits make your deposit unique, so it can be matched to your order.',
  },
  {
    id: 'qubic',
    label: 'QUBIC',
    currency: 'QUBIC',
    network: 'Qubic',
    decimals: 0,
    payPrecision: 0,
    supportsMemo: false,
    explorer: 'https://explorer.qubic.org/tx/',
    howToIdentify:
      'Send the exact amount shown. The last digits make your deposit unique, so it can be matched to your order.',
  },
];

export function findChain(id: ChainId): ChainDefinition | undefined {
  return CHAINS.find((chain) => chain.id === id);
}

/**
 * Format an amount in a chain's own currency.
 *
 * The amount is shown exactly. The last digits are what make the deposit
 * identifiable, so rounding them off in the display would leave the client
 * sending the wrong number.
 */
export function formatChainAmount(chain: ChainDefinition, amount: number): string {
  if (chain.currency === 'QUBIC') {
    return `${Math.round(amount).toLocaleString('en-US')} QUBIC`;
  }
  return `${formatPayable(amount, chain.decimals)} USDT`;
}

/**
 * A number with the decimals that matter and no more.
 *
 * `15.73` stays `15.73`; `15.730042` keeps all six of its digits.
 */
export function formatPayable(amount: number, decimals: number): string {
  if (decimals <= 0) return String(Math.round(amount));
  const fixed = amount.toFixed(decimals);
  const trimmed = fixed.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  const [whole, fraction = ''] = trimmed.split('.');
  if (fraction.length <= 2) return `${whole}.${fraction.padEnd(2, '0')}`;
  return trimmed;
}
