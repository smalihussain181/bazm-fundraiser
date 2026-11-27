import { useEffect, useState } from "react";
import { getConfig } from "./api.js";

// Subscribes to the server's live stream. Every visitor receives the same
// tally the moment anyone's payment is confirmed or a mat is reserved.
export function useTally() {
  const [config, setConfig] = useState(null);
  const [state, setState] = useState(null);
  const [conn, setConn] = useState("connecting"); // connecting | live | offline

  useEffect(() => {
    let cancelled = false;
    getConfig().then((c) => !cancelled && setConfig(c)).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const es = new EventSource("/api/stream");
    es.onopen = () => setConn("live");
    es.addEventListener("state", (e) => {
      setState(JSON.parse(e.data));
      setConn("live");
    });
    es.onerror = () => setConn(es.readyState === EventSource.CLOSED ? "offline" : "connecting");
    return () => es.close();
  }, []);

  return { config, state, conn };
}
