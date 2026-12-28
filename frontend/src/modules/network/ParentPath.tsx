import { Link } from "../../components/Link";
import { parentPath } from "./parentsApi";
import type { ParentRef } from "./subnetsApi";

/** „Liegt in“: übergeordnete Netze, das größte zuerst. Ohne eins steht nichts da. */
export function ParentPath({ within }: { within: readonly ParentRef[] }) {
  return within.length === 0 ? null : (
    <nav className="net-path" aria-label="Liegt in">
      <span className="small budget-muted" aria-hidden="true">
        Liegt in
      </span>
      <ol>
        {within.map((parent) => (
          <li key={parent.id}>
            <Link to={parentPath(parent.id)} className="dns-wrap">
              <span className="mono">{parent.cidr}</span> {parent.name}
            </Link>
          </li>
        ))}
      </ol>
    </nav>
  );
}
