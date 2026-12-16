import { fragment, vertex } from "./optics.ts";

function compile(gl: WebGL2RenderingContext, kind: number, source: string) {
  const shader = gl.createShader(kind);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
}

function material(gl: WebGL2RenderingContext) {
  const program = gl.createProgram();
  const vs = compile(gl, gl.VERTEX_SHADER, vertex);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
  if (!vs || !fs) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  return (name: string) => gl.getUniformLocation(program, name);
}

function surface(
  gl: WebGL2RenderingContext,
  location: WebGLUniformLocation | null,
  slot: number,
  image: HTMLImageElement,
) {
  gl.activeTexture(gl.TEXTURE0 + slot);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.uniform1i(location, slot);
}

function place(
  gl: WebGL2RenderingContext,
  location: WebGLUniformLocation | null,
  image: HTMLImageElement,
) {
  const box = image.getBoundingClientRect();
  gl.uniform4f(location, box.x, box.y, box.width, box.height);
}

export async function glass(
  footer: HTMLElement,
  before: HTMLImageElement,
  after: HTMLImageElement,
  controller: AbortController,
) {
  const { signal } = controller;
  if (matchMedia("(prefers-reduced-transparency: reduce)").matches) return;
  await Promise.all([before.decode(), after.decode()]);
  if (signal.aborted) return;
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", {
    antialias: false,
    depth: false,
    alpha: true,
    powerPreference: "low-power",
  });
  if (!gl) return;
  const uniform = material(gl);
  if (!uniform) return;
  surface(gl, uniform("beforeImage"), 0, before);
  surface(gl, uniform("afterImage"), 1, after);
  const prev = uniform("beforeRect"),
    next = uniform("afterRect");
  const center = uniform("center"),
    radius = uniform("radius"),
    tilt = uniform("tilt"),
    approve = uniform("approve");
  if (gl.getError() !== gl.NO_ERROR) return;
  const targets = [...footer.querySelectorAll(":scope > button,:scope > a,button[value=approve]")];
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let frame = 0;
  let pointerX = 0,
    pointerY = 0,
    lightX = 0,
    lightY = 0;
  function paint(context: WebGL2RenderingContext) {
    frame = 0;
    if (signal.aborted) return;
    const amount = motion.matches ? 1 : 0.28;
    lightX += (pointerX - lightX) * amount;
    lightY += (pointerY - lightY) * amount;
    const area = canvas.getBoundingClientRect();
    const ratio = Math.min(3, window.devicePixelRatio);
    const width = Math.round(area.width * ratio),
      height = Math.round(area.height * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.clear(context.COLOR_BUFFER_BIT);
    place(context, prev, before);
    place(context, next, after);
    for (const target of targets) {
      const rect = target.getBoundingClientRect();
      const x = rect.x + rect.width / 2,
        y = rect.y + rect.height / 2;
      const side = Math.round(rect.width * ratio);
      context.viewport(
        Math.round((rect.x - area.x) * ratio),
        Math.round((area.bottom - rect.bottom) * ratio),
        side,
        side,
      );
      context.uniform2f(center, x, y);
      context.uniform1f(radius, rect.width / 2);
      context.uniform1i(approve, Number(target.matches("[value=approve]")));
      const parallax = (x - innerWidth * 0.5) / 220;
      const offset = motion.matches ? 0 : Math.min(1, scrollY / 300);
      context.uniform2f(tilt, parallax - lightX, offset + lightY);
      context.drawArrays(context.TRIANGLES, 0, 3);
    }
    if (Math.hypot(pointerX - lightX, pointerY - lightY) > 0.005) schedule();
  }
  const schedule = () => {
    frame ||= requestAnimationFrame(() => {
      paint(gl);
    });
  };
  const resize = new ResizeObserver(schedule);
  resize.observe(footer);
  resize.observe(before);
  resize.observe(after);
  const cleanup = () => {
    resize.disconnect();
    cancelAnimationFrame(frame);
    canvas.remove();
  };
  canvas.setAttribute("aria-hidden", "true");
  footer.prepend(canvas);
  signal.addEventListener("abort", cleanup, { once: true });
  canvas.addEventListener(
    "webglcontextlost",
    () => {
      controller.abort();
    },
    { once: true, signal },
  );
  globalThis.addEventListener("resize", schedule, { signal });
  globalThis.addEventListener("scroll", schedule, { passive: true, signal });
  const move = (event: PointerEvent) => {
    if (motion.matches) return;
    pointerX = (event.clientX / innerWidth) * 2 - 1;
    pointerY = (event.clientY / innerHeight) * 2 - 1;
    schedule();
  };
  const rest = () => {
    pointerX = 0;
    pointerY = 0;
    schedule();
  };
  const options = { passive: true, signal };
  globalThis.addEventListener("pointermove", move, options);
  footer.addEventListener("pointerdown", move, options);
  footer.addEventListener("pointerup", rest, options);
  footer.addEventListener("pointercancel", rest, options);
  motion.addEventListener("change", rest, options);
  paint(gl);
}
