const views = ["mesh", "globe"];

const cameraParameters = {
  azimuth: "absolute degrees around world Y, zero faces the target from +Z",
  elevation: "absolute degrees above the horizon, mesh 0..90, globe -90..90",
  distance: "absolute world units, mesh 50..1000, globe 1.5..10",
  target: "absolute world point [x, y, z]",
  orbit: "relative [azimuth, elevation] in degrees",
  pan: "relative horizontal and vertical pan in canvas pixels [dx, dy]",
  zoom: "relative factor, e.g. 2 halves camera distance",
};
export const sceneParameters = {
  view: views,
  threeD: "native app.threeD settings; rotateMesh or rotateGlobe 0 freezes auto-rotation",
  timeOfDay: ["dawn", "noon", "evening", "night"],
  camera: cameraParameters,
};
export const cameraCommands = [
  { name: "view3d.open", description: "打开或继续当前三维视图并返回相机位置", parameters: sceneParameters },
  {
    name: "view3d.camera",
    description: "读取相机、绕目标旋转、平移或缩放",
    parameters: { view: views, ...cameraParameters },
  },
  { name: "view3d.close", description: "返回平面地图", parameters: {} },
];

function cameraInput(changes) {
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) throw new Error("camera must be an object");
  for (const [key, value] of Object.entries(changes)) {
    if (!Object.hasOwn(cameraParameters, key)) throw new Error("Unknown camera option: " + key);
    if (["target", "orbit", "pan"].includes(key)) {
      const length = key === "target" ? 3 : 2;
      if (!Array.isArray(value) || value.length !== length || !value.every(Number.isFinite))
        throw new Error(key + " requires " + length + " finite numbers");
    } else if (!Number.isFinite(value) || (["distance", "zoom"].includes(key) && value <= 0)) {
      throw new Error("Invalid camera value for " + key);
    }
  }
  return changes;
}

export async function prepareScene(page, { view, threeD, timeOfDay, camera }) {
  if (view !== undefined && !views.includes(view)) throw new Error("view accepts mesh or globe");
  const changes = camera === undefined ? undefined : cameraInput(camera);
  await page.evaluate((options) => window.__fmgCamera.prepare(options), { view, threeD, timeOfDay });
  // The native controller returns before its asynchronous geometry and texture bake finishes.
  await page.waitForFunction(
    () => document.querySelector("#tooltip")?.dataset.main !== window.__fmgFormats.text("Loading") + "…",
    undefined,
    { timeout: 120000 },
  );
  return page.evaluate((changes) => window.__fmgCamera.camera(changes), changes);
}

export async function runCamera(page, name, params) {
  if (name === "view3d.open") return prepareScene(page, params);
  if (name === "view3d.camera") {
    const { view, ...camera } = params;
    return prepareScene(page, { view, camera });
  }
  if (name === "view3d.close") {
    await page.evaluate(() => FMG.Controllers.View3d.enterStandard());
    return { view: "standard" };
  }
  throw new Error("Unknown 3D camera command: " + name);
}
