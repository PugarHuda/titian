import { useSyncExternalStore } from "react";

// The time in seconds, ticking once a second; 0 while prerendering, so server and client agree.
const subscribe = (tick: () => void) => { const t = setInterval(tick, 1000); return () => clearInterval(t); };
export const useNow = () => useSyncExternalStore(subscribe, () => Math.floor(Date.now() / 1000), () => 0);
