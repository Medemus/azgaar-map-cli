import { View3d } from "@/controllers/view-3d";
import { timeOfDayPresets } from "@/data/view-3d-options";
import { Options } from "@/model/options/options-model";
import type { OptionsData } from "@/model/options/options-schema";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";

type ThreeD = OptionsData["app"]["threeD"];
type View = "mesh" | "globe";
type Camera = {
  azimuth?: number;
  elevation?: number;
  distance?: number;
  target?: [number, number, number];
  orbit?: [number, number];
  pan?: [number, number];
  zoom?: number;
};
type ViewRequest = {
  view?: View;
  threeD?: Omit<Partial<ThreeD>, "sun"> & { sun?: Partial<ThreeD["sun"]> };
  timeOfDay?: string;
};

const radians = Math.PI / 180;
const renderer = () => import("@/renderers/view-3d-renderer");
const activeCanvas = () => document.querySelector<HTMLCanvasElement>("#canvas3d");

function cameraState(controls: OrbitControls) {
  return {
    view: activeCanvas()?.dataset.type === "viewGlobe" ? "globe" : "mesh",
    azimuth: controls.getAzimuthalAngle() / radians,
    elevation: 90 - controls.getPolarAngle() / radians,
    distance: controls.getDistance(),
    target: controls.target.toArray(),
    position: controls.object.position.toArray(),
    limits: {
      elevation: [90 - controls.maxPolarAngle / radians, 90 - controls.minPolarAngle / radians],
      distance: [controls.minDistance, controls.maxDistance],
    },
  };
}

function setCamera(controls: OrbitControls, changes: Camera) {
  const current = cameraState(controls);
  const azimuth = (changes.azimuth ?? current.azimuth) + (changes.orbit?.[0] ?? 0);
  const requestedElevation = (changes.elevation ?? current.elevation) + (changes.orbit?.[1] ?? 0);
  const [minElevation, maxElevation] = current.limits.elevation;
  const elevation = Math.min(maxElevation, Math.max(minElevation, requestedElevation));
  const distance = (changes.distance ?? current.distance) / (changes.zoom ?? 1);
  const autoRotate = controls.autoRotate;
  const damping = controls.enableDamping;
  controls.autoRotate = false;
  controls.enableDamping = false;
  try {
    if (changes.target) controls.target.fromArray(changes.target);
    controls.object.position
      .setFromSphericalCoords(distance, (90 - elevation) * radians, azimuth * radians)
      .add(controls.target);
    controls.update();
    if (changes.pan) controls.pan(...changes.pan);
  } finally {
    controls.autoRotate = autoRotate;
    controls.enableDamping = damping;
  }
  return cameraState(controls);
}

async function prepare({ view, threeD, timeOfDay }: ViewRequest) {
  const canvas = activeCanvas();
  const current = canvas ? (canvas.dataset.type === "viewGlobe" ? "globe" : "mesh") : undefined;
  const next = view ?? current ?? "mesh";
  if (timeOfDay && (next !== "mesh" || !Object.hasOwn(timeOfDayPresets, timeOfDay)))
    throw new Error("Mesh timeOfDay accepts dawn, noon, evening or night");
  const config = options.app.threeD;
  let settingsChanged = false;
  if (threeD) {
    window.FMGSettings.validate({ app: { threeD } });
    const merged = { ...config, ...threeD, sun: { ...config.sun, ...threeD.sun } };
    settingsChanged = JSON.stringify(config) !== JSON.stringify(merged);
    if (settingsChanged)
      Options.set((state) => {
        state.app.threeD = merged;
      });
  }
  const scene = await renderer();
  if (!canvas || next !== current || settingsChanged) {
    const previous = canvas && current === next ? cameraState(scene.getCliOrbitControls()) : null;
    const type = next === current && canvas ? canvas.dataset.type! : next === "globe" ? "viewGlobe" : "viewMesh";
    await View3d.open(type);
    if (!activeCanvas()) throw new Error("3D renderer could not create a WebGL scene");
    if (previous) setCamera(scene.getCliOrbitControls(), previous);
  }
  if (timeOfDay) scene.setTimeOfDay(timeOfDay);
}

async function camera(changes?: Camera) {
  const controls = (await renderer()).getCliOrbitControls();
  if (!controls) throw new Error("Open a 3D scene before reading its camera");
  return changes && Object.keys(changes).length ? setCamera(controls, changes) : cameraState(controls);
}

Object.assign(window, { __fmgCamera: { prepare, camera } });
