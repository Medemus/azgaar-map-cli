export function drawOnMap({ points, clicks, modifiers = {} }) {
  const viewbox = document.getElementById("viewbox");
  const { width, height } = FMG.options.map.graph;
  if (!Array.isArray(points) || !points.length || points.some(p => !Array.isArray(p) || p.length !== 2
    || !p.every(Number.isFinite) || p[0] < 0 || p[0] >= width || p[1] < 0 || p[1] >= height)) {
    throw new Error("Supply [x,y] coordinates inside the map");
  }
  function send(type, point) {
    const screen = new DOMPoint(...point).matrixTransform(viewbox.getScreenCTM());
    const event = new MouseEvent(type, {
      view: window, bubbles: true, cancelable: true, clientX: screen.x, clientY: screen.y,
      button: 0, buttons: type === "mousedown" || type === "mousemove" ? 1 : 0, ...modifiers
    });
    (type === "mousemove" || type === "mouseup" ? window : viewbox).dispatchEvent(event);
  }
  if (clicks) {
    for (const point of points) send("click", point);
  } else {
    send("mousedown", points[0]);
    for (const point of points.slice(1)) send("mousemove", point);
    send("mouseup", points.at(-1));
  }
}
