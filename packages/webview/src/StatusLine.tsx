// The live status line at the transcript tail (D13): a pulsing dot, the
// operation the session is on, and how long the turn has been running.
//
// The clock ticks here rather than in the state machine, so the reducer stays
// a pure function of the events that arrive and the elapsed reading stays
// current between them.

import { useEffect, useState } from 'react';

import { formatDuration } from '@sessionplane/protocol';

import {
  statusLineElapsedMs,
  statusLineOperation,
  type StatusLineState,
} from './turnStatus.js';

/** How often the elapsed reading refreshes while a turn runs. */
const TICK_MS = 1000;

export function StatusLine({ state }: { state: StatusLineState }): JSX.Element | null {
  const [now, setNow] = useState(() => Date.now());
  const running = state.running;

  useEffect(() => {
    if (!running) return undefined;
    // A turn that just started would otherwise read its elapsed against the
    // last render's clock until the first tick landed.
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [running]);

  if (!running) return null;
  const elapsed = statusLineElapsedMs(state, now);
  return (
    <div className="item status-line" role="status">
      <span className="status-pulse va-pulse" aria-hidden="true" />
      <span className="status-operation">{statusLineOperation(state)}</span>
      {elapsed !== undefined && <span className="status-elapsed">{formatDuration(elapsed)}</span>}
    </div>
  );
}
