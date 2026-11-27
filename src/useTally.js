import { useCallback, useEffect, useRef, useState } from "react";
import { getConfig } from "./api.js";

// Netlify Functions cannot hold a live stream open, so that build asks for the tally every few seconds.
// The Node server pushes changes over Server-Sent Events instead. Either way every visitor sees the same numbers.
const POLL = import.meta.env.VITE_LIVE_MODE === "poll";
const POLL_MS = 4000;

export function useTally() {
  const [config, setConfig] = useState(null);
  const [state, setState] = useState(null);
  const [conn, setConn] = useState("connecting"); // connecting | live | offline
  const fetchNow = useRef(() => {});

  useEffect(() => {
    let cancelled = false;
    getConfig().then((c) => !cancelled && setConfig(c)).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const keep = (d) => setState((prev) => (prev && prev.updatedAt === d.updatedAt ? prev : d));

    if (POLL) {
      let stopped = false;
      let timer;
      const tick = async () => {
        clearTimeout(timer);
        try {
          const r = await fetch("/api/state", { cache: "no-store" });
          if (!r.ok) throw new Error("bad status");
          keep(await r.json());
          setConn("live");
        } catch {
          setConn("connecting");
        }
        if (!stopped) timer = setTimeout(tick, document.hidden ? 20000 : POLL_MS);
      };
      fetchNow.current = tick;
      const onVisible = () => { if (!document.hidden) tick(); };
      document.addEventListener("visibilitychange", onVisible);
      tick();
      return () => { stopped = true; clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
    }

    const es = new EventSource("/api/stream");
    es.onopen = () => setConn("live");
    es.addEventListener("state", (e) => { keep(JSON.parse(e.data)); setConn("live"); });
    es.onerror = () => setConn(es.readyState === EventSource.CLOSED ? "offline" : "connecting");
    return () => es.close();
  }, []);

  const refresh = useCallback(() => fetchNow.current(), []);
  return { config, state, conn, refresh };
}
