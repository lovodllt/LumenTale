import { useEffect, useState } from "react";

export function useAutoDismissMessage(timeoutMs = 3200) {
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), timeoutMs);
    return () => window.clearTimeout(timer);
  }, [message, timeoutMs]);

  return [message, setMessage] as const;
}
