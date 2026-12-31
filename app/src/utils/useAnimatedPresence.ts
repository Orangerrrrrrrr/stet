import { useEffect, useState } from 'react';

/**
 * Keeps a modal/drawer/popover mounted long enough to play its exit animation smoothly.
 */
export function useAnimatedPresence(open: boolean, exitDurationMs = 240): {
  rendered: boolean;
  exiting: boolean;
} {
  const [rendered, setRendered] = useState(open);
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setExiting(false);
      return;
    }

    if (!rendered) return;
    setExiting(true);
    const timer = window.setTimeout(() => {
      setRendered(false);
      setExiting(false);
    }, exitDurationMs);

    return () => window.clearTimeout(timer);
  }, [open, rendered, exitDurationMs]);

  return { rendered, exiting };
}
