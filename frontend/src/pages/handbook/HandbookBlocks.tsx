import type { ReactNode } from "react";
import { Link } from "../../components/Link";
import {
  findTopic,
  topicPath,
  type Block,
  type PathStep,
  type Topic,
  type TopicTarget,
  type WayStop,
} from "../../handbook";
import { FlowFigure, OverviewFigure, stepId } from "./HandbookFigures";

/** Verweis auf ein anderes Thema. Darf die Person es nicht sehen, bleibt nur `fallback`. */
export function TopicLink({
  roles,
  target,
  children,
  fallback = null,
}: {
  roles: readonly string[];
  target: TopicTarget | undefined;
  /** Text des Verweises; ohne Angabe der Titel des Themas */
  children?: ReactNode;
  fallback?: ReactNode;
}) {
  const ref = target && findTopic(roles, target[0], target[1]);
  if (!ref) {
    return fallback;
  }
  return <Link to={topicPath(ref.area.id, ref.topic.id)}>{children ?? ref.topic.title}</Link>;
}

function PathView({ steps, roles }: { steps: readonly PathStep[]; roles: readonly string[] }) {
  return (
    <ol className="handbook-path">
      {steps.map((step, index) => (
        <li key={step.title} id={stepId(index)} tabIndex={-1}>
          <span className="handbook-path-number" aria-hidden="true">
            {index + 1}
          </span>
          <div className="handbook-path-body">
            <h3>
              {step.title}
              {step.optional && <span className="pill pill-neutral">freiwillig</span>}
            </h3>
            <p>{step.text}</p>
            <dl>
              <div>
                <dt>Recht</dt>
                <dd>{step.right}</dd>
              </div>
              <div>
                <dt>Pflicht</dt>
                <dd>{step.required}</dd>
              </div>
              {step.note && (
                <div>
                  <dt>Gut zu wissen</dt>
                  <dd>{step.note}</dd>
                </div>
              )}
            </dl>
            <TopicLink roles={roles} target={step.topic} />
          </div>
        </li>
      ))}
    </ol>
  );
}

function TableView({ block }: { block: Extract<Block, { kind: "table" }> }) {
  return (
    <table className="handbook-table">
      <caption className="visually-hidden">{block.caption}</caption>
      <thead>
        <tr>
          {block.head.map((name) => (
            <th key={name} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {block.rows.map((row, index) => (
          <tr key={index}>
            {row.map((cell, column) => (
              <td key={column} data-label={block.head[column]}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function WayView({ stops }: { stops: readonly WayStop[] }) {
  return (
    <ol className="handbook-way">
      {stops.map((stop) => (
        <li key={stop.name}>
          <span className="handbook-way-stop">
            <strong>{stop.name}</strong> <span>{stop.port}</span>
          </span>{" "}
          {stop.next && <span className="handbook-way-link">{stop.next}</span>}
        </li>
      ))}
    </ol>
  );
}

/** Ein Baustein eines Themas, immer als Text dargestellt, nie als HTML. */
export function BlockView({
  block,
  topic,
  roles,
}: {
  block: Block;
  topic: Topic;
  roles: readonly string[];
}) {
  switch (block.kind) {
    case "text":
      return <p>{block.text}</p>;
    case "heading":
      return <h2>{block.text}</h2>;
    case "hint":
      return (
        <p className="hint-box">
          <strong>Hinweis: </strong>
          {block.text}
        </p>
      );
    case "list":
      return (
        <ul>
          {block.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      );
    case "steps":
      return (
        <ol className="handbook-steps">
          {block.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ol>
      );
    case "terms":
      return (
        <dl className="handbook-terms">
          {block.items.map(([term, meaning, target]) => (
            <div key={term}>
              <dt>
                <TopicLink roles={roles} target={target} fallback={term}>
                  {term}
                </TopicLink>
              </dt>
              <dd>{meaning}</dd>
            </div>
          ))}
        </dl>
      );
    case "faq":
      return (
        <dl className="handbook-faq">
          {block.items.map(([question, answer]) => (
            <div key={question}>
              <dt>{question}</dt>
              <dd>{answer}</dd>
            </div>
          ))}
        </dl>
      );
    case "table":
      return <TableView block={block} />;
    case "way":
      return <WayView stops={block.stops} />;
    case "path":
      return <PathView steps={block.steps} roles={roles} />;
    case "figure": {
      if (block.figure === "overview") {
        return <OverviewFigure />;
      }
      const path = topic.blocks.find((entry) => entry.kind === "path");
      return path ? <FlowFigure steps={path.steps} /> : null;
    }
  }
}
