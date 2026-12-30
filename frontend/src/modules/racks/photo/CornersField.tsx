import { useEffect, useRef, useState } from "react";
import { heText } from "../layout";
import { clickedAt, Handle } from "./Handle";
import { cut, paint } from "./image";
import { sizeFor, type Corners, type Pixels, type Point } from "./pixels";

const NAMES = ["links oben", "rechts oben", "rechts unten", "links unten"];
/** Lupe: Kantenlänge in Bildpunkten und Vergrößerung */
const GLASS = 132;
const ZOOM = 5;

/** Zeichnet die Umgebung einer Ecke und die beiden Kanten, die in ihr zusammenlaufen */
function drawGlass(
  canvas: HTMLCanvasElement,
  photo: HTMLCanvasElement,
  corners: Corners,
  active: number,
) {
  const context = canvas.getContext("2d");
  const [x, y] = corners[active]!;
  const take = (GLASS / ZOOM) * (photo.width / Math.max(1, photo.clientWidth));
  if (!context) {
    return;
  }
  const to = (point: Point): Point => [
    ((point[0] - x) / take + 0.5) * GLASS,
    ((point[1] - y) / take + 0.5) * GLASS,
  ];
  context.fillStyle = "#888";
  context.fillRect(0, 0, GLASS, GLASS);
  context.drawImage(photo, x - take / 2, y - take / 2, take, take, 0, 0, GLASS, GLASS);
  for (const [color, width] of [
    ["#fff", 4],
    ["#0b57d0", 2],
  ] as const) {
    context.strokeStyle = color;
    context.lineWidth = width;
    context.beginPath();
    context.moveTo(...to(corners[(active + 3) % 4]!));
    context.lineTo(GLASS / 2, GLASS / 2);
    context.lineTo(...to(corners[(active + 1) % 4]!));
    context.stroke();
  }
}

/** Die vier Ecken der Front auf dem Foto: ziehen, hinklicken oder Pfeiltasten; darunter sofort
 * das Ergebnis */
export function CornersField({
  pixels,
  corners,
  units,
  onChange,
}: {
  pixels: Pixels;
  corners: Corners;
  units: number;
  onChange: (corners: Corners) => void;
}) {
  const photo = useRef<HTMLCanvasElement>(null);
  const glass = useRef<HTMLCanvasElement>(null);
  const result = useRef<HTMLCanvasElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const { width, height } = pixels;
  useEffect(() => {
    if (photo.current) {
      paint(photo.current, pixels);
    }
  }, [pixels]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (result.current) {
        paint(result.current, cut(pixels, corners, units, 900));
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [pixels, corners, units]);
  useEffect(() => {
    if (active !== null && glass.current && photo.current) {
      drawGlass(glass.current, photo.current, corners, active);
    }
  }, [active, corners]);
  const move = (index: number, [x, y]: Point) =>
    onChange(
      corners.map((corner, at) => (at === index ? [x * width, y * height] : corner)) as Corners,
    );
  const line = corners.map((corner) => corner.join(","));
  return (
    <div className="photo-corners">
      <div
        className="photo-stage"
        onClick={(event) => {
          const [x, y] = clickedAt(event);
          const far = corners.map((corner) =>
            Math.hypot(corner[0] - x * width, corner[1] - y * height),
          );
          move(far.indexOf(Math.min(...far)), [x, y]);
        }}
      >
        <canvas ref={photo} aria-hidden="true" />
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
          <path fillRule="evenodd" d={`M0 0H${width}V${height}H0ZM${line.join("L")}Z`} />
          <polygon points={line.join(" ")} className="photo-line-under" />
          <polygon points={line.join(" ")} />
        </svg>
        {corners.map(([x, y], index) => (
          <Handle
            key={NAMES[index]}
            label={`Ecke ${NAMES[index]}`}
            point={[x / width, y / height]}
            low={index > 1}
            step={[1 / width, 1 / height]}
            onMove={(point) => move(index, point)}
            onActive={(on) => setActive(on ? index : null)}
          />
        ))}
        <canvas
          ref={glass}
          className="photo-glass"
          width={GLASS}
          height={GLASS}
          hidden={active === null}
          aria-hidden="true"
          data-right={(active !== null && corners[active]![0] < width / 2) || undefined}
        />
      </div>
      <p className="form-label">Ergebnis</p>
      <canvas ref={result} className="photo-front" role="img" aria-label="Zugeschnittene Front" />
      {!sizeFor(corners, units).fits && (
        <p className="hint-box hint-warn" role="status">
          Der Ausschnitt passt nicht zu {heText(units)} HE über die ganze Rackbreite. Bei schmalen
          Geräten ist das richtig, sonst prüf die Ecken.
        </p>
      )}
    </div>
  );
}
