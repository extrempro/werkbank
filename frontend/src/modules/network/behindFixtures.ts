import type { Behind, BehindDevice } from "./behindApi";

/** Geräte hinter Adressen für die Tests, frei erfunden */
export const rackServer: BehindDevice = {
  source: "rack",
  id: 51,
  name: "srv-web-01",
  kind: "server",
  kind_text: "Server",
  model: "Modell S",
  place: "Serverraum · Rack A1",
  link: "/bestand/racks/geraete/51",
  port: "eth0",
  management: false,
};

export const behind = (extra: Partial<Behind> = {}): Behind => ({
  address: "10.0.0.1",
  way: [],
  state: "ohne",
  device: null,
  entry: "",
  host_id: null,
  hint: null,
  can_link: false,
  more: 0,
  ...extra,
});
