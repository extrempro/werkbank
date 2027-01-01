import { fibersText, isMixed } from "./fiber";

/** Fasertyp eines LWL-Wegs; passt er nicht zusammen, sagt es der Text */
export function FiberTag({ fibers }: { fibers: readonly string[] }) {
  if (isMixed(fibers)) {
    return <span className="pill pill-todo">Single- und Multimode</span>;
  }
  const text = fibersText(fibers);
  return text ? <span className="fiber-tag">{text}</span> : null;
}
