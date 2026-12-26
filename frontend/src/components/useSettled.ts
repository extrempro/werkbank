import { useEffect, useState } from "react";

/** Der Wert, sobald er sich kurz nicht mehr ändert, z. B. für eine Anfrage nach dem Tippen. */
export function useSettled<T>(value: T, delay = 200): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return settled;
}
