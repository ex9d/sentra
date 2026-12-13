import { useEffect, useState } from "react";

export function useSearchQuery(query: string, enabled: boolean) {
  const text = enabled && !query.startsWith(">") ? query.trim() : "";
  const [settled, setSettled] = useState("");

  useEffect(() => {
    if (!text) {
      setSettled("");
      return;
    }
    const timer = setTimeout(() => setSettled(text), 300);
    return () => clearTimeout(timer);
  }, [text]);

  // Hide results for an old query immediately, even while the user is typing.
  return {
    text,
    lookup: text === settled ? text : "",
    isDebouncing: Boolean(text && text !== settled),
  };
}
