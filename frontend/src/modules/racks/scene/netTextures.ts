/** Front eines Geräts mit Namen und angedeuteten Anschlüssen */
import { CanvasTexture, SRGBColorSpace } from "three";
import { isMerged, kindText, type NetUnit } from "../topology";
import { shortName } from "../topologyLayout";
import { canvasOf } from "./textures";

const WIDTH = 640;
const BODY = { switch: "#1d2637", router: "#a83a1c", firewall: "#a83a1c" };
const PORT = { switch: "#8fb0f0", router: "#f3b7a4", firewall: "#f3b7a4" };

export function unitTexture(unit: NetUnit, w: number, h: number): CanvasTexture {
  const height = Math.round((WIDTH * h) / w);
  const { canvas, pen } = canvasOf(WIDTH, height);
  const middle = height / 2;
  const big = unit.core || unit.kind !== "switch";
  pen.fillStyle = BODY[unit.kind];
  pen.fillRect(0, 0, WIDTH, height);
  pen.fillStyle = "#f4f6fb";
  pen.fillRect(8, 6, 350, height - 12);
  pen.fillStyle = "#10182a";
  pen.textBaseline = "middle";
  pen.font = `700 ${big ? 46 : 38}px Inter, sans-serif`;
  pen.fillText(
    shortName(unit.name, isMerged(unit) ? 19 : big ? 15 : 17),
    18,
    big ? middle - 14 : middle + 2,
    330,
  );
  if (big) {
    pen.font = "500 26px Inter, sans-serif";
    pen.fillText(isMerged(unit) ? "HA-Verbund" : kindText(unit), 18, middle + 27, 330);
  }
  pen.fillStyle = PORT[unit.kind];
  for (let index = 0; index < 10; index += 1) {
    for (const row of [0, 1]) {
      pen.fillRect(374 + index * 24 + (index > 4 ? 8 : 0), middle - 21 + row * 23, 17, 17);
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}
