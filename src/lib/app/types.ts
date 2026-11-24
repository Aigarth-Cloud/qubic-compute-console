/**
 * The client-facing app's own types.
 *
 * A client buys a share of the mining pool for a fixed term. They pay in
 * stablecoins or QUBIC, the money funds machines on Clore, and they receive
 * their share of the QUBIC the pool actually mines.
 */

/** The ways a client can pay. */
export type ChainId = 'usdt-sol' | 'usdt-tron' | 'usdt-bnb' | 'qubic';

/** What a client order is doing. */
export type ClientOrderStatus =
  /** Created; waiting for the money to arrive. */
  | 'awaiting_deposit'
  /** The client says the money has been sent. */
  | 'submitted'
  /** The operator has seen the money and funded the pool. */
  | 'confirmed'
  /** Running: the pool is mining and the client's share is accruing. */
  | 'active'
  /** The client asked for what they have earned. */
  | 'payout_requested'
  /** Paid out. */
  | 'paid_out'
  /** The deposit never arrived. */
  | 'expired'
  /** Cancelled by the operator. */
  | 'cancelled';

/** One client's order. */
export interface ClientOrder {
  id: string;
  /**
   * The code the client uses to follow their order.
   *
   * It is the only thing that identifies the order from the outside, so it
   * has to be unguessable: it is the key to somebody's balance.
   */
  code: string;
  chain: ChainId;
  /** The currency the client paid in. */
  currency: 'USDT' | 'QUBIC';
  /** The price of the term, in the currency paid. */
  amount: number;
  /** The same price in USD, at the rate the order was created at. */
  amountUsd: number;
  /** The pool share that was bought, as a fraction (0.05 = 5%). */
  share: number;
  /**
   * What the compute this share uses costs per day, in USD.
   *
   * It is the operator's cost, and it is what the client's money is spent on
   * over the term. It is fixed at the moment of the order, so a deposit
   * always funds a known amount of machine time.
   */
  costUsdPerDay: number;
  /** How many days the share runs for. */
  termDays: number;
  /** The address the money goes to. */
  depositAddress: string;
  /**
   * The exact amount to send.
   *
   * It is not always the same as `amount`: a few hundredths are added so that
   * two deposits to the same address can be told apart, because Solana and
   * BNB Chain have no memo field and Tron's is optional.
   */
  amountToSend: number;
  /** The memo to attach, for chains that have one. */
  memo?: string;
  status: ClientOrderStatus;
  createdAt: number;
  /** After this the order is expired and the money is not accepted. */
  expiresAt: number;
  submittedAt?: number;
  confirmedAt?: number;
  /** The pool share starts accruing here. */
  activeAt?: number;
  /** When the term ends. */
  endsAt?: number;
  /** QUBIC paid out so far. */
  paidQubic?: number;
  /** When the payout was made. */
  paidAt?: number;
  /** The client's wallet, so the payout has somewhere to go. */
  payoutAddress?: string;
  /** Why the order was cancelled, when it was. */
  cancelReason?: string;
  /** How many Clore orders this deposit paid for. */
  fundedOrders?: number[];
}

/** The operator's settings for the client app. */
export interface ClientAppSettings {
  /** Whether the client app accepts new orders. */
  enabled: boolean;
  /**
   * Where the money goes, per chain.
   *
   * A chain with no address cannot be paid on, so it does not appear in the
   * wizard at all.
   */
  depositAddresses: Partial<Record<ChainId, string>>;
  /**
   * How much Clore spend per day client money may fund.
   *
   * Zero means client deposits never buy a machine on their own. This is the
   * hard ceiling on automatic provisioning: the console will not rent past
   * it, whatever the deposit is worth.
   */
  spendCapUsdPerDay: number;
  /**
   * The margin over the machine cost.
   *
   * The client's daily fee is the cost of the compute their share uses plus
   * this margin.
   */
  markupPct: number;
  /** Smallest deposit the wizard accepts, in USD. */
  minDepositUsd: number;
  /** Largest deposit the wizard accepts, in USD. */
  maxDepositUsd: number;
  /** How long a deposit may sit unconfirmed. */
  depositExpiryMs: number;
  /** The terms, in days, a client can buy. */
  terms: number[];
  /** The shares of the pool, as percentages, a client can buy. */
  shares: number[];
}

/**
 * The defaults for the client app.
 *
 * They live here rather than in the orders module so that the store can use
 * them without pulling in the rest of the client app.
 */
export function defaultClientAppSettings(): ClientAppSettings {
  return {
    enabled: false,
    depositAddresses: {},
    spendCapUsdPerDay: 0,
    markupPct: 40,
    minDepositUsd: 5,
    maxDepositUsd: 5_000,
    depositExpiryMs: 24 * 60 * 60_000,
    terms: [7, 30, 90],
    shares: [1, 2, 5, 10],
  };
}
