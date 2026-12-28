import { useEffect, useId, useState } from "react";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { createLowlight } from "lowlight";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { renderDiagram, type DiagramResult } from "./mermaid";
// Die Sprachen kommen aus dem highlight.js in package.json, der Kern aus dem, das lowlight selbst
// mitbringt (lowlight 3.3.0 lässt nur ~11.11.0 zu).
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import ini from "highlight.js/lib/languages/ini";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import nginx from "highlight.js/lib/languages/nginx";
import php from "highlight.js/lib/languages/php";
import phpTemplate from "highlight.js/lib/languages/php-template";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import sql from "highlight.js/lib/languages/sql";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

/** Sprachen zur Auswahl am Codeblock; leer heißt „Text“ ohne Hervorhebung. */
export const CODE_LANGUAGES: readonly { id: string; label: string }[] = [
  { id: "", label: "Text" },
  { id: "bash", label: "Bash / Shell" },
  { id: "powershell", label: "PowerShell" },
  { id: "python", label: "Python" },
  { id: "php", label: "PHP" },
  { id: "json", label: "JSON" },
  { id: "yaml", label: "YAML" },
  { id: "xml", label: "XML / HTML" },
  { id: "sql", label: "SQL" },
  { id: "ini", label: "INI / Config" },
  { id: "dockerfile", label: "Dockerfile" },
  { id: "nginx", label: "Nginx" },
  { id: "javascript", label: "JavaScript" },
  { id: "css", label: "CSS" },
  { id: "markdown", label: "Markdown" },
  { id: "diff", label: "Diff" },
  { id: "mermaid", label: "Mermaid (Diagramm)" },
];

const registered = createLowlight({
  bash,
  css,
  diff,
  dockerfile,
  ini,
  javascript,
  json,
  markdown,
  nginx,
  php,
  "php-template": phpTemplate,
  powershell,
  python,
  sql,
  xml,
  yaml,
});

/** Bis zu dieser Länge (Zeichen) wird ein Block eingefärbt; länger bleibt er einfarbig. */
export const HIGHLIGHT_MAX = 20_000;

const plain: typeof registered.highlightAuto = (value) => ({
  type: "root",
  children: [{ type: "text", value }],
  data: { language: undefined, relevance: 0 },
});

/**
 * PHP, das mit HTML gemischt ist, braucht eine eigene Grammatik: Die für PHP liest auch den Text
 * zwischen den Tags als Code (ein Apostroph färbt dann den Rest als Zeichenkette). Umgekehrt
 * färbt die gemischte nichts ohne „<?php“, deshalb bleibt sie die Ausnahme.
 */
export function grammarFor(language: string, value: string): string {
  if (language !== "php" || !/<\?(?:php|=)/i.test(value)) {
    return language;
  }
  const mixed = !value.trimStart().startsWith("<?") || /\?>\s*\S/.test(value);
  return mixed ? "php-template" : "php";
}

/**
 * Ohne gewählte Sprache bleibt der Code einfarbig: kein automatisches Raten. Sehr lange Blöcke
 * ebenso, damit die Seite beim Lesen und Tippen flüssig bleibt.
 */
const lowlight: typeof registered = {
  ...registered,
  highlight: (language, value, options) =>
    value.length > HIGHLIGHT_MAX
      ? plain(value)
      : registered.highlight(grammarFor(language, value), value, options),
  highlightAuto: plain,
};

/** Bekannte Sprache des Blocks, sonst "" (Text). */
export function codeLanguage(value: unknown): string {
  return typeof value === "string" && CODE_LANGUAGES.some((item) => item.id === value) ? value : "";
}

/** Wartezeit nach dem Tippen, bevor das Diagramm neu gezeichnet wird. */
const DIAGRAM_DELAY_MS = 400;

/** Gezeichnetes Mermaid-Diagramm zum Code des Blocks; Fehler mit der Meldung von Mermaid. */
export function DiagramView({ code, editable }: { code: string; editable: boolean }) {
  const [result, setResult] = useState<DiagramResult | null>(null);
  // Hell oder dunkel umgestellt: neu zeichnen, damit die Farben passen
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? "");
  useEffect(() => {
    const observer = new MutationObserver(() =>
      setTheme(document.documentElement.dataset.theme ?? ""),
    );
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(
      () => {
        void renderDiagram(code).then((next) => {
          if (current) setResult(next);
        });
      },
      editable ? DIAGRAM_DELAY_MS : 0,
    );
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [code, editable, theme]);

  if (result === null) {
    return (
      <div className="doku-diagram doku-diagram-loading" contentEditable={false}>
        Diagramm wird gezeichnet …
      </div>
    );
  }
  if (!result.ok) {
    return (
      <div className="doku-diagram doku-diagram-error" contentEditable={false}>
        <strong>Das Diagramm kann nicht gezeichnet werden.</strong>
        <pre>{result.error}</pre>
      </div>
    );
  }
  return (
    <div className="doku-diagram" contentEditable={false}>
      <img src={result.src} alt={result.alt} width={result.width} height={result.height} />
    </div>
  );
}

/** Steht die Schreibmarke im Block? Dann zeigt ein Diagramm beim Bearbeiten seinen Code. */
function useCaretInside(
  editor: ReactNodeViewProps["editor"],
  getPos: ReactNodeViewProps["getPos"],
  size: number,
  active: boolean,
): boolean {
  const [inside, setInside] = useState(false);
  useEffect(() => {
    if (!active) {
      return;
    }
    const check = () => {
      const pos = typeof getPos === "function" ? getPos() : undefined;
      if (typeof pos !== "number") {
        setInside(false);
        return;
      }
      const { from, to } = editor.state.selection;
      setInside(editor.isFocused && from > pos && to < pos + size);
    };
    check();
    editor.on("selectionUpdate", check);
    editor.on("focus", check);
    editor.on("blur", check);
    return () => {
      editor.off("selectionUpdate", check);
      editor.off("focus", check);
      editor.off("blur", check);
    };
  }, [editor, getPos, size, active]);
  return active && inside;
}

function CodeView({ node, editor, getPos, updateAttributes }: ReactNodeViewProps) {
  const language = codeLanguage(node.attrs.language);
  const diagram = language === "mermaid";
  const [showCode, setShowCode] = useState(false);
  const editing = useCaretInside(editor, getPos, node.nodeSize, diagram && editor.isEditable);
  // Diagramm: nur die Grafik; Code mit „Code anzeigen“ (je Diagramm, nur für mich) oder
  // beim Bearbeiten, solange die Schreibmarke im Code steht. „Code ausblenden“ nimmt die
  // Schreibmarke dabei aus dem Block.
  const codeVisible = !diagram || showCode || editing;
  const label = CODE_LANGUAGES.find((item) => item.id === language)?.label ?? "Text";
  const [copied, setCopied] = useState<"ja" | "fehler" | null>(null);
  const selectId = useId();

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = window.setTimeout(() => setCopied(null), 3000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = () => {
    const text = node.textContent;
    if (!navigator.clipboard) {
      setCopied("fehler");
      return;
    }
    navigator.clipboard.writeText(text).then(
      () => setCopied("ja"),
      () => setCopied("fehler"),
    );
  };

  return (
    <NodeViewWrapper
      as="figure"
      className={`doku-code${diagram ? " doku-code-diagram" : ""}${codeVisible ? "" : " doku-code-hidden"}`}
    >
      <figcaption className="doku-code-bar" contentEditable={false}>
        {editor.isEditable ? (
          <>
            <label className="doku-code-label" htmlFor={selectId}>
              Sprache
            </label>
            <select
              id={selectId}
              className="doku-code-select"
              value={language}
              onChange={(event) => updateAttributes({ language: event.target.value || null })}
            >
              {CODE_LANGUAGES.map((item) => (
                <option key={item.id || "text"} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </>
        ) : (
          <span className="doku-code-label">{label}</span>
        )}
        {diagram && <InfoTip term="doku.diagramm" />}
        {diagram && (
          <button
            type="button"
            className="doku-code-copy"
            aria-expanded={codeVisible}
            // Fokus bleibt im Editor, sonst springt der Code beim Drücken schon zu
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (!codeVisible) {
                setShowCode(true);
                return;
              }
              setShowCode(false);
              // Schreibmarke im Code: aus dem Block nehmen, sonst bliebe er offen
              if (editing) {
                editor.commands.blur();
              }
            }}
          >
            <Icon name="encoding" />
            {codeVisible ? "Code ausblenden" : "Code anzeigen"}
          </button>
        )}
        <button
          type="button"
          className="doku-code-copy"
          aria-label={`Code kopieren (${label})`}
          onClick={copy}
        >
          <Icon name="kopieren" />
          {copied === "ja" ? "Kopiert" : "Kopieren"}
        </button>
        <span role="status" className="visually-hidden">
          {copied === "ja" ? "Code kopiert." : ""}
        </span>
        {copied === "fehler" && (
          <span role="alert" className="doku-code-error">
            Kopieren ist hier nicht möglich. Markiere den Code und kopiere ihn selbst.
          </span>
        )}
      </figcaption>
      <pre>
        <NodeViewContent<"code"> as="code" className={language ? `language-${language}` : ""} />
      </pre>
      {diagram && <DiagramView code={node.textContent} editable={editor.isEditable} />}
    </NodeViewWrapper>
  );
}

/** Codeblock mit Sprache, Hervorhebung und „Kopieren“ (ersetzt den Codeblock des StarterKit). */
export const DokuCodeBlock = CodeBlockLowlight.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeView);
  },
}).configure({ lowlight, defaultLanguage: null, languageClassPrefix: "language-" });
