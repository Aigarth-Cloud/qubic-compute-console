'use client';

import { Badge } from '@/components/ui';

/**
 * The tag that says which pool a rig mines on.
 *
 * The two pools are the shared PPLNS pool and the rig's own solo pool, and
 * they are not interchangeable: the pool keys a rig by alias *and* mode, so a
 * rig on one is invisible to the other and its counters do not carry over.
 *
 * The tag uses the pool's own names, which is what the operator sees in the
 * pool's dashboard and in the rig file's keys (`qrc-2416274|PPLNS`). Solo is
 * the odd one out, so it wears the accent the pool-mode control uses and the
 * one rig that behaves differently is easy to pick out of a list.
 */
export function ModeTag({
  mode,
  className = '',
}: {
  mode: 'pplns' | 'solo' | 'qli';
  className?: string;
}) {
  return (
    <Badge tone={mode === 'solo' || mode === 'qli' ? 'accent' : 'neutral'} className={className}>
      {mode === 'solo' ? 'SOLO' : mode === 'qli' ? 'QLI' : 'PPLNS'}
    </Badge>
  );
}
