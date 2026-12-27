import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  mergeAttributes,
  Node,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditorState,
  type Editor,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { NodeSelection, Plugin, Selection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { errorText } from "../../api";
import { Field } from "../../components/Field";
import { FileDrop } from "../../components/FileDrop";
import { Icon } from "../../components/Icon";
import { IconButton } from "../../components/IconButton";
import { resizeImage, type SmallImage } from "../../components/resizeImage";
import { copyImage, imageUrl, uploadImage } from "./api";
import { BlockDialog } from "./BlockDialog";
import { ImageBar } from "./ImageBar";
import { ImageGrips, PERCENT_MAX, PERCENT_MIN, STEPS } from "./ImageResize";

/* Bild im Text: Im Dokument stehen nur die Kennung und Angaben dazu, nie eine Adresse. Das Bild
   gehört zur Seite und kommt vom Server, solange man die Seite lesen darf (images_api.py). */

export interface ImageAttrs {
  id: string;
  alt: string;
  caption: string;
  /** Breite in Prozent der Textbreite */
  percent: number;
  width: number | null;
  height: number | null;
}

const TYPES = ["image/png", "image/jpeg", "image/webp"];
const FILE_MAX = 20 * 1024 * 1024;
const PIXELS_MAX = 2000;
/** Bildschirmfotos bleiben bis zu dieser Größe PNG, damit Schrift scharf ist */
const PNG_MAX = 1536 * 1024;
/** Grenzen des Servers (image_store.py) */
const UPLOAD_MAX = 3 * 1024 * 1024;
const PIXELS_MIN = 20;
const TEXT_MAX = 300;

const IMAGE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Breite, wie sie auch der Server annimmt; sonst volle Breite */
function percentOf(value: unknown): number {
  const number = Number(value);
  return Number.isInteger(number) && number >= PERCENT_MIN && number <= PERCENT_MAX
    ? number
    : PERCENT_MAX;
}

/** Kleine Bilder nicht unscharf auf die ganze Breite ziehen (Text am PC etwa 700 Pixel breit) */
const natural = (width: number) => percentOf(Math.min(100, Math.max(10, Math.round(width / 7))));

/** Zahl aus einem Attribut, wie sie auch der Server annimmt */
function side(value: string | null): number | null {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 && number <= 4000 ? number : null;
}

/** Eine Zeile ohne Steuerzeichen, höchstens so lang wie auf dem Server */
function line(value: string | null): string {
  return [...(value ?? "")]
    .map((ch) => (ch.charCodeAt(0) < 32 ? " " : ch))
    .join("")
    .slice(0, TEXT_MAX);
}

/** Prüft und verkleinert die gewählte Datei; wirft mit einem Text für die Person. */
async function prepare(file: File): Promise<SmallImage> {
  if (!TYPES.includes(file.type)) {
    throw new Error("Das geht nur mit PNG, JPEG oder WebP.");
  }
  if (file.size > FILE_MAX) {
    throw new Error("Die Datei ist größer als 20 MB.");
  }
  const small = await resizeImage(file, PIXELS_MAX, PNG_MAX).catch(() => {
    throw new Error("Das Bild lässt sich nicht lesen.");
  });
  if (small.data.size > UPLOAD_MAX) {
    throw new Error("Das Bild ist auch verkleinert noch größer als 3 MB.");
  }
  if (Math.min(small.width, small.height) < PIXELS_MIN) {
    throw new Error("Das Bild ist zu klein oder zu schmal.");
  }
  return small;
}

/** Gewählte Datei prüfen und verkleinern; nur das Ergebnis der letzten Wahl gilt. */
function usePicture(first: File | null) {
  const [file, setFile] = useState<File | null>(first);
  const [small, setSmall] = useState<SmallImage | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    if (file) {
      prepare(file).then(
        (result) => current && setSmall(result),
        (problem: unknown) => {
          if (current) {
            setError((problem as Error).message);
            setFile(null);
          }
        },
      );
    }
    return () => {
      current = false;
    };
  }, [file]);
  const choose = (next: File | null) => {
    setSmall(null);
    setError(null);
    setFile(next);
  };
  return { file, small, error, setError, choose };
}

/** Bild wählen, beschreiben und hochladen; mit `initial` nur die Angaben ändern. */
export function ImageForm({
  pageId,
  initial,
  file: first = null,
  more = 0,
  onSubmit,
  onCancel,
}: {
  pageId: string;
  initial: ImageAttrs | null;
  /** Schon gewählte Datei (eingefügt oder hineingezogen) */
  file?: File | null;
  /** Weitere Dateien, die danach kommen */
  more?: number;
  onSubmit: (attrs: ImageAttrs) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const picture = usePicture(first);
  const [alt, setAlt] = useState(initial?.alt ?? "");
  const [caption, setCaption] = useState(initial?.caption ?? "");
  const [chosen, setChosen] = useState<number | null>(initial?.percent ?? null);
  const [altError, setAltError] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const altInput = useRef<HTMLInputElement>(null);
  const own = initial ? initial.percent : natural(picture.small?.width ?? 700);
  const percent = chosen ?? own;
  const working = picture.file !== null && picture.small === null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // Das Fenster hängt per Portal im Editor: Das Formular darf dort nichts weiter auslösen
    event.stopPropagation();
    if (sending || working) {
      return;
    }
    const small = picture.small;
    if (!initial && !small) {
      picture.setError(picture.error ?? "Wähle ein Bild aus.");
      return;
    }
    if (!alt.trim()) {
      setAltError("Beschreibe kurz, was auf dem Bild zu sehen ist.");
      altInput.current?.focus();
      return;
    }
    const texts = { alt: line(alt.trim()), caption: line(caption.trim()), percent };
    if (initial) {
      onSubmit({ ...initial, ...texts });
      return;
    }
    setSending(true);
    setFailed(null);
    try {
      const saved = await uploadImage(pageId, (small as SmallImage).data);
      onSubmit({ id: saved.id, width: saved.width, height: saved.height, ...texts });
    } catch (problem) {
      setFailed(errorText(problem, "Das Bild konnte nicht hochgeladen werden."));
      setSending(false);
    }
  };

  // Gezogene Breite oder Originalgröße als eigene Auswahl neben den Stufen
  const options = STEPS.some((step) => step.percent === own)
    ? STEPS
    : [{ percent: own, label: `${initial ? "Eigene" : "Original"} (${own} %)` }, ...STEPS];
  const shown = initial ? imageUrl(pageId, initial.id) : picture.small?.preview;
  return (
    <form
      className="doku-picker"
      onSubmit={(event) => void submit(event)}
      noValidate
      aria-labelledby={`${id}-titel`}
    >
      <h2 id={`${id}-titel`} className="doku-picker-title">
        {initial ? "Bild ändern" : "Bild einfügen"}
      </h2>
      {!initial && (
        <FileDrop
          label="Bild (PNG, JPEG oder WebP, bis 20 MB)"
          accept={TYPES.join(",")}
          file={
            picture.file && {
              name: picture.file.name,
              size: picture.small?.data.size ?? picture.file.size,
            }
          }
          detail={picture.small ? "bereit" : "wird vorbereitet …"}
          error={picture.error}
          disabled={sending}
          onFile={picture.choose}
          onClear={() => picture.choose(null)}
        />
      )}
      {shown && <img className="doku-image-preview" src={shown} alt="Vorschau des Bilds" />}
      <Field
        label="Beschreibung"
        required
        hint="Was ist zu sehen? Screenreader lesen den Text vor, und er steht da, wenn das Bild fehlt."
        error={altError}
      >
        {(control) => (
          <input
            {...control}
            ref={altInput}
            type="text"
            value={alt}
            maxLength={TEXT_MAX}
            autoComplete="off"
            onChange={(event) => {
              setAlt(event.target.value);
              setAltError(null);
            }}
          />
        )}
      </Field>
      <Field label="Bildunterschrift" hint="Freiwillig, steht unter dem Bild.">
        {(control) => (
          <input
            {...control}
            type="text"
            value={caption}
            maxLength={TEXT_MAX}
            autoComplete="off"
            onChange={(event) => setCaption(event.target.value)}
          />
        )}
      </Field>
      <fieldset className="doku-picker-kinds doku-image-sizes">
        <legend>Größe</legend>
        {options.map((option) => (
          <label key={option.percent} className="segmented-radio">
            <input
              type="radio"
              name={`${id}-groesse`}
              checked={percent === option.percent}
              onChange={() => setChosen(option.percent)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </fieldset>
      {more > 0 && (
        <p className="small">
          Danach {more === 1 ? "kommt noch ein Bild" : `kommen noch ${more} Bilder`}.
        </p>
      )}
      {failed && (
        <p className="hint-box hint-bad" role="alert">
          {failed}
        </p>
      )}
      <div className="doku-picker-actions">
        <button type="submit" className="button button-primary" disabled={sending || working}>
          {sending ? "Wird hochgeladen …" : initial ? "Übernehmen" : "Einfügen"}
        </button>
        <button type="button" className="button button-secondary" onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

/** Bild groß ansehen, z. B. Bildschirmfotos am Handy */
function ImageLarge({
  attrs,
  src,
  onClose,
}: {
  attrs: ImageAttrs;
  src: string;
  onClose: () => void;
}) {
  return (
    <BlockDialog label={`Bild: ${attrs.alt || "ohne Beschreibung"}`} wide onClose={onClose}>
      <div className="doku-image-large">
        <IconButton icon="schliessen" label="Schließen" variant="ghost" onClick={onClose} />
        {/* Der Rahmen scrollt, auch mit der Tastatur */}
        <div className="doku-image-scroll" tabIndex={0} role="group" aria-label="Bildausschnitt">
          <img
            src={src}
            alt={attrs.alt}
            width={attrs.width ?? undefined}
            height={attrs.height ?? undefined}
          />
        </div>
      </div>
    </BlockDialog>
  );
}

interface ImageStorage {
  /** Hatte der Text schon einmal den Fokus? */
  touched: boolean;
}

/** Schreibmarke hinter das Bild; die Leiste verschwindet */
function leave(editor: Editor, end: number): boolean {
  editor.view.dispatch(
    editor.state.tr.setSelection(Selection.near(editor.state.doc.resolve(end), 1)),
  );
  editor.view.focus();
  return true;
}

function ImageView({
  node,
  editor,
  extension,
  getPos,
  updateAttributes,
  deleteNode,
}: ReactNodeViewProps) {
  const attrs = node.attrs as ImageAttrs;
  const storage = extension.storage as ImageStorage;
  // Nur dieses Bild allein, nicht als Teil von markiertem Text (`selected` gilt für beides). Beginnt
  // die Seite mit einem Bild, steht die Auswahl beim Öffnen schon dort: erst ab dem ersten Fokus.
  const chosen = useEditorState({
    editor,
    selector: ({ editor: current }) =>
      current.isEditable &&
      (current.isFocused || storage.touched) &&
      current.state.selection instanceof NodeSelection &&
      current.state.selection.from === getPos(),
  });
  const pageId = (extension.options as { pageId: string | null }).pageId;
  const [open, setOpen] = useState<"gross" | "aendern" | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  // Während des Ziehens nur hier; gespeichert wird einmal beim Loslassen
  const [dragged, setDragged] = useState<number | null>(null);
  const percent = dragged ?? percentOf(attrs.percent);
  const src = pageId && attrs.id ? imageUrl(pageId, attrs.id) : null;
  const close = () => setOpen(null);
  const choose = () => {
    const at = getPos();
    if (at !== undefined) {
      editor.commands.setNodeSelection(at);
      editor.view.focus();
    }
  };
  const resize = (next: number) => {
    setDragged(null);
    if (next !== attrs.percent) {
      updateAttributes({ percent: next });
    }
  };
  const picture =
    !src || broken === attrs.id ? (
      <p className="doku-image-missing">
        <Icon name="bild" />
        <span>
          Das Bild lässt sich nicht anzeigen{attrs.alt ? `: ${attrs.alt}` : ""}.
          {editor.isEditable && " Entferne es und füge es neu ein."}
        </span>
      </p>
    ) : (
      <img
        src={src}
        alt={attrs.alt}
        width={attrs.width ?? undefined}
        height={attrs.height ?? undefined}
        loading="lazy"
        draggable={false}
        onError={() => setBroken(attrs.id)}
      />
    );
  return (
    <NodeViewWrapper
      as="figure"
      className="doku-image"
      data-gewaehlt={chosen || undefined}
      style={{ width: `${percent}%` }}
    >
      <div
        className="doku-image-box"
        contentEditable={false}
        onKeyDown={(event) => {
          const at = getPos();
          // Aus Leiste und Griff; Fenster hängen per Portal hier und schließen sich selbst
          if (
            event.key === "Escape" &&
            at !== undefined &&
            event.currentTarget.contains(event.target as HTMLElement)
          ) {
            event.preventDefault();
            leave(editor, at + node.nodeSize);
          }
        }}
      >
        {editor.isEditable ? (
          <>
            {chosen && (
              <ImageBar
                percent={percent}
                onPercent={resize}
                onSettings={() => setOpen("aendern")}
                onRemove={deleteNode}
              />
            )}
            {/* Tastatur: Pfeiltasten führen im Text auf das Bild, Tab dann in die Leiste */}
            <div className="doku-image-pick" onClick={choose}>
              {picture}
            </div>
            {chosen && <ImageGrips percent={percent} onPreview={setDragged} onCommit={resize} />}
          </>
        ) : src && broken !== attrs.id ? (
          <button
            type="button"
            className="doku-image-open"
            title="Größer ansehen"
            onClick={() => setOpen("gross")}
          >
            {picture}
            <span className="visually-hidden">, größer ansehen</span>
          </button>
        ) : (
          picture
        )}
      </div>
      {attrs.caption && <figcaption contentEditable={false}>{attrs.caption}</figcaption>}
      {open === "gross" && src && <ImageLarge attrs={attrs} src={src} onClose={close} />}
      {open === "aendern" && pageId && (
        <BlockDialog label="Bild ändern" onClose={close}>
          <ImageForm
            pageId={pageId}
            initial={attrs}
            onSubmit={(next) => {
              updateAttributes({ ...next });
              close();
              // Erst, wenn das Fenster zu ist: Der Fokus kehrt in den Text zurück und mit ihm
              // manchmal eine andere Auswahl
              window.setTimeout(() => !editor.isDestroyed && choose(), 0);
            }}
            onCancel={close}
          />
        </BlockDialog>
      )}
    </NodeViewWrapper>
  );
}

/** Bilder in der Zwischenablage und die Seite, auf der sie kopiert wurden */
function pastedImages(html: string): Map<string, string> {
  const found = new Map<string, string>();
  // Nur gelesen, nie angezeigt: Der Parser lädt nichts und führt nichts aus
  const pasted = new DOMParser().parseFromString(html, "text/html");
  for (const figure of pasted.querySelectorAll("figure[data-doku-image]")) {
    const id = figure.getAttribute("data-doku-image") ?? "";
    const source = figure.getAttribute("data-page") ?? "";
    if (IMAGE_ID.test(id) && IMAGE_ID.test(source)) {
      found.set(id, source);
    }
  }
  return found;
}

/**
 * Von einer anderen Seite eingefügt: Der Server legt eine Kopie für diese Seite an, danach zeigen
 * die Bilder auf die Kopie. Darf die Person das Bild dort nicht sehen, bleibt der Platzhalter.
 */
async function adoptImages(view: EditorView, pageId: string, images: Map<string, string>) {
  for (const [id, source] of images) {
    const copy = source === pageId ? null : await copyImage(pageId, source, id).catch(() => null);
    if (!copy || copy.id === id || view.isDestroyed) {
      continue;
    }
    const change = view.state.tr;
    view.state.doc.descendants((node, pos) => {
      if (node.type.name === "image" && node.attrs.id === id) {
        change.setNodeAttribute(pos, "id", copy.id);
      }
    });
    if (change.docChanged) {
      view.dispatch(change);
    }
  }
}

/** Bild als eigener Absatz, mit Beschreibung und freiwilliger Unterschrift. */
export const ImageBlock = Node.create<{ pageId: string | null }, ImageStorage>({
  name: "image",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  addOptions() {
    return { pageId: null };
  },
  addStorage() {
    return { touched: false };
  },
  onFocus() {
    this.storage.touched = true;
  },
  addAttributes() {
    return {
      id: { default: null, rendered: false },
      alt: { default: "", rendered: false },
      caption: { default: "", rendered: false },
      percent: { default: PERCENT_MAX, rendered: false },
      width: { default: null, rendered: false },
      height: { default: null, rendered: false },
    };
  },
  parseHTML() {
    return [
      {
        tag: "figure[data-doku-image]",
        getAttrs: (element: HTMLElement) => {
          const read = (name: string) => element.getAttribute(`data-${name}`);
          const id = read("doku-image");
          return id && IMAGE_ID.test(id)
            ? {
                id,
                alt: line(read("alt")),
                caption: line(read("caption")),
                percent: percentOf(read("percent") ?? PERCENT_MAX),
                width: side(read("width")),
                height: side(read("height")),
              }
            : false;
        },
      },
    ];
  },
  renderHTML({ node, HTMLAttributes }) {
    const attrs = node.attrs as ImageAttrs;
    return [
      "figure",
      mergeAttributes(HTMLAttributes, {
        "data-doku-image": attrs.id,
        "data-page": this.options.pageId,
        "data-alt": attrs.alt,
        "data-caption": attrs.caption,
        "data-percent": attrs.percent,
        "data-width": attrs.width,
        "data-height": attrs.height,
      }),
      attrs.caption || attrs.alt,
    ];
  },
  renderText({ node }) {
    return String(node.attrs.caption || node.attrs.alt);
  },
  addNodeView() {
    return ReactNodeViewRenderer(ImageView);
  },
  addKeyboardShortcuts() {
    const chosen = () => {
      const { selection } = this.editor.state;
      return selection instanceof NodeSelection && selection.node.type === this.type
        ? selection
        : null;
    };
    return {
      Tab: () => {
        const bar =
          chosen() &&
          this.editor.view.dom.querySelector<HTMLElement>("[data-gewaehlt] .doku-image-bar button");
        bar?.focus();
        return Boolean(bar);
      },
      // Zurück in den Text hinter dem Bild
      Escape: () => {
        const selection = chosen();
        return selection !== null && leave(this.editor, selection.to);
      },
    };
  },
  addProseMirrorPlugins() {
    const { pageId } = this.options;
    return [
      new Plugin({
        props: {
          transformPastedHTML: (html, view) => {
            const images = pastedImages(html);
            if (pageId && view.editable && images.size > 0) {
              // Erst einfügen lassen, dann die Kennungen tauschen
              window.setTimeout(() => void adoptImages(view, pageId, images), 0);
            }
            return html;
          },
        },
      }),
    ];
  },
});
