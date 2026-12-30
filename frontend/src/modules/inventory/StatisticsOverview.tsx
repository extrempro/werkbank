import { useId } from "react";
import { Link } from "../../components/Link";
import { percentText } from "./api";
import { numberText, type Card, type Fact, type SiteTable } from "./overviewApi";

const factText = ({ count, of, unit }: Fact) =>
  [numberText(count), of !== null && `von ${numberText(of)}`, unit].filter(Boolean).join(" ");

/** Ein Thema: Gesamtzahl, wie sie sich aufteilt und die wichtigsten Zahlen dazu. */
function Tile({ card }: { card: Card }) {
  const heading = useId();
  const all = card.parts.reduce((sum, part) => sum + part.count, 0);
  return (
    <section className="panel stat-tile" aria-labelledby={heading}>
      <h2 id={heading}>{card.title}</h2>
      <p className="stat-tile-total">
        <b>{numberText(card.total)}</b> {card.unit}
      </p>
      <div className="stat-tile-split" aria-hidden="true">
        {card.parts
          .filter((part) => part.count > 0)
          .map((part) => (
            <i
              key={part.label}
              className={`stat-tone-${part.tone}`}
              style={{ flexGrow: part.count }}
              title={`${part.label}: ${numberText(part.count)} (${percentText(part.count, all)})`}
            />
          ))}
      </div>
      <ul>
        {card.parts.map((part) => (
          <li key={part.label}>
            <Link to={part.link} className="stat-tile-line">
              <i className={`stat-tone-${part.tone}`} aria-hidden="true" />
              <span>{part.label}</span>
              <b>{numberText(part.count)}</b>
            </Link>
          </li>
        ))}
      </ul>
      <ul className="stat-tile-facts">
        {card.facts.map((fact) => (
          <li key={fact.label}>
            <Link to={fact.link} className="stat-tile-line">
              <span>{fact.label}</span>
              <b className={fact.warn ? "stat-attention" : undefined}>{factText(fact)}</b>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function BySite({ table }: { table: SiteTable }) {
  return (
    <section className="panel stat-card" aria-labelledby="stat-je-standort">
      <div className="panel-head stat-head">
        <h2 id="stat-je-standort">Je Standort</h2>
      </div>
      <div className="detail-body">
        <div className="table-wrap" tabIndex={0} role="region" aria-labelledby="stat-je-standort">
          <table className="stat-tile-table">
            <thead>
              <tr>
                <th scope="col">Standort</th>
                {table.columns.map((column) => (
                  <th key={column} scope="col" className="num">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row) => (
                <tr key={row.name}>
                  <th scope="row">{row.name}</th>
                  {row.cells.map((cell, index) => (
                    <td key={table.columns[index]} className="num">
                      {cell.count > 0 ? (
                        <Link
                          to={cell.link}
                          className="stat-cell"
                          aria-label={`${numberText(cell.count)} ${table.columns[index]}, ${row.name}`}
                        >
                          {numberText(cell.count)}
                        </Link>
                      ) : (
                        <span className="stat-cell budget-muted">0</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

/** Reiter „Überblick“: der ganze Bestand, soweit die Person ihn sehen darf. */
export function StatisticsOverview({ cards, bySite }: { cards: Card[]; bySite: SiteTable }) {
  return (
    <>
      <div className="stat-tiles">
        {cards.map((card) => (
          <Tile key={card.key} card={card} />
        ))}
      </div>
      {bySite.rows.length > 0 && <BySite table={bySite} />}
    </>
  );
}
