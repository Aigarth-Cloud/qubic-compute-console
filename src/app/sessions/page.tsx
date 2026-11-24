import { redirect } from 'next/navigation';

/**
 * The rental history used to have a page of its own.
 *
 * It is the same information the workers page shows - a rental is the machine
 * and a worker is the miner on it - so it is one page now, with a tab for
 * each. The old address still works: it lands on the rentals tab.
 */
export default function SessionsPage(): never {
  redirect('/workers?tab=fleet');
}
