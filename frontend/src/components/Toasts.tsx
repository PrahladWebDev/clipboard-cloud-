'use client';

import { useCallback, useRef, useState } from 'react';

/** Short messages at the bottom of the screen, a few at a time. */
export function useToasts() {
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const next = useRef(0);
  const notify = useCallback((text: string) => {
    const id = next.current++;
    setToasts((all) => [...all.filter((t) => t.text !== text).slice(-2), { id, text }]);
    setTimeout(() => setToasts((all) => all.filter((t) => t.id !== id)), Math.max(3500, text.length * 70));
  }, []);
  const view = (
    <div className="toasts" role="status">
      {toasts.map((t) => <div key={t.id} className="toast">{t.text}</div>)}
    </div>
  );
  return { notify, view };
}
