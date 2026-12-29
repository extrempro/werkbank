/** Bild, Kamera und Bewegung, gemeinsam für alle 3D-Ansichten. Kennt React nicht. */
import {
  DirectionalLight,
  HemisphereLight,
  PerspectiveCamera,
  Scene,
  Spherical,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

export const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Flight {
  part: number;
  from: readonly [Vector3, Vector3];
  to: readonly [Vector3, Vector3];
}
export interface View3 {
  /** Beschreibung für Screenreader */
  label: string;
  /** Öffnung der Kamera in Grad */
  angle: number;
  nearest: number;
  farthest: number;
}

export abstract class BaseScene {
  readonly canvas: HTMLCanvasElement;
  protected readonly renderer = new WebGLRenderer({ antialias: true });
  protected readonly scene = new Scene();
  protected readonly camera: PerspectiveCamera;
  protected readonly controls: OrbitControls;
  protected dirty = true;
  /** Steht die Kamera schon passend zum Inhalt? */
  protected placed = false;
  private readonly observer: ResizeObserver;
  private flight: Flight | null = null;
  private last = 0;

  constructor(
    protected readonly box: HTMLElement,
    protected readonly view: View3,
  ) {
    this.camera = new PerspectiveCamera(view.angle, 1, view.nearest / 9, view.farthest * 2.25);
    this.canvas = this.renderer.domElement;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.canvas.setAttribute("role", "img");
    this.canvas.setAttribute("aria-label", view.label);
    box.append(this.canvas);
    this.controls = new OrbitControls(this.camera, this.canvas);
    Object.assign(this.controls, {
      enableDamping: !calm(),
      dampingFactor: 0.12,
      minDistance: view.nearest,
      maxDistance: view.farthest,
      minPolarAngle: 0.25,
      maxPolarAngle: 1.62,
      zoomToCursor: true,
    });
    this.controls.addEventListener("change", () => (this.dirty = true));
    this.controls.addEventListener("start", () => (this.flight = null));
    this.scene.add(new HemisphereLight(0xffffff, 0x8c96a8, 2.1));
    for (const [strength, x, y, z] of [
      [1.5, 2, 5, 5],
      [0.9, -3, 4, -5],
    ] as const) {
      const light = new DirectionalLight(0xffffff, strength);
      light.position.set(x, y, z);
      this.scene.add(light);
    }
    this.observer = new ResizeObserver(() => this.measure());
    this.observer.observe(box);
    this.renderer.setAnimationLoop((time) => this.frame(time));
  }

  /** Alles ins Bild */
  abstract overview(now?: boolean): void;
  /** Gibt es schon etwas zu zeigen? */
  protected abstract ready(): boolean;
  /** Was sich in jedem Bild bewegt; setzt `dirty`, wenn neu zu zeichnen ist */
  protected abstract animate(time: number): void;
  /** Kurz vor dem Zeichnen, z. B. Schilder ausblenden */
  protected abstract beforeDraw(): void;

  destroy() {
    this.renderer.setAnimationLoop(null);
    this.observer.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    // Browser erlauben nur wenige gleichzeitig; ohne das zählte jede geöffnete Ansicht weiter
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }

  /** Mausrad: nur wenn erlaubt, sonst scrollt die Seite */
  allowWheel(allowed: boolean) {
    this.controls.enableZoom = allowed;
  }

  /** Finger: im Vollbild ganz für die Ansicht, sonst scrollt senkrechtes Wischen die Seite */
  allowTouch(all: boolean) {
    this.canvas.style.touchAction = all ? "none" : "pan-y";
  }

  /** Ausgangsstellung (Taste 0) */
  home() {
    this.overview();
  }

  protected measure() {
    const { clientWidth: width, clientHeight: height } = this.box;
    if (width === 0 || height === 0) {
      return;
    }
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
    if (!this.placed && this.ready()) {
      this.placed = true;
      this.overview(true);
    }
  }

  private frame(time: number) {
    const passed = Math.min(0.05, (time - this.last) / 1000);
    this.last = time;
    if (this.flight) {
      const { from, to } = this.flight;
      this.flight.part = Math.min(1, this.flight.part + passed / 0.7);
      const eased = 1 - (1 - this.flight.part) ** 3;
      this.controls.target.lerpVectors(from[0], to[0], eased);
      this.camera.position.lerpVectors(from[1], to[1], eased);
      if (this.flight.part === 1) {
        this.flight = null;
      }
      this.dirty = true;
    }
    this.controls.update();
    this.animate(time);
    // Nur zeichnen, wenn sich etwas bewegt: schont Akku und Lüfter
    if (this.dirty && this.ready()) {
      this.dirty = false;
      this.beforeDraw();
      this.renderer.render(this.scene, this.camera);
    }
  }

  protected flyTo(target: Vector3, eye: Vector3, now = false) {
    if (now || calm()) {
      this.flight = null;
      this.controls.target.copy(target);
      this.camera.position.copy(eye);
      this.dirty = true;
    } else {
      const from = [this.controls.target.clone(), this.camera.position.clone()] as const;
      this.flight = { part: 0, from, to: [target, eye] };
    }
  }

  zoomBy(factor: number) {
    const { nearest, farthest } = this.view;
    const offset = this.camera.position.clone().sub(this.controls.target);
    offset.setLength(Math.min(farthest, Math.max(nearest, offset.length() / factor)));
    this.flyTo(this.controls.target.clone(), this.controls.target.clone().add(offset));
  }

  turnBy(around: number, up: number) {
    this.flight = null;
    const offset = this.camera.position.clone().sub(this.controls.target);
    const angle = new Spherical().setFromVector3(offset);
    angle.theta += around;
    angle.phi = Math.min(1.6, Math.max(0.3, angle.phi + up));
    this.camera.position.copy(this.controls.target).add(offset.setFromSpherical(angle));
    this.dirty = true;
  }

  /** Stelle des Fensters in den Maßen der Kamera (-1 bis 1) */
  protected pointAt(clientX: number, clientY: number): Vector2 {
    const frame = this.canvas.getBoundingClientRect();
    return new Vector2(
      ((clientX - frame.left) / frame.width) * 2 - 1,
      1 - ((clientY - frame.top) / frame.height) * 2,
    );
  }
}
