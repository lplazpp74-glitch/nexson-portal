/**
 * Ultra-lightweight 60fps 3D Hero Crystal (zero background canvas lag, auto-pauses off-screen).
 */
export function mountHeroCrystal(canvas) {
  if (!canvas) return () => {};
  const ctx = canvas.getContext("2d");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let raf = 0;
  let visible = true;
  let rotX = 0.34, rotY = 0.55;
  let velY = 0.009;
  let dragging = false, lastX = 0, lastY = 0;

  const verts = [
    [0, -1.62, 0],
    [0, 1.62, 0],
    [0.86, -0.32, 0],
    [0, -0.32, 0.86],
    [-0.86, -0.32, 0],
    [0, -0.32, -0.86],
    [0.62, 0.42, 0.62],
    [-0.62, 0.42, 0.62],
    [-0.62, 0.42, -0.62],
    [0.62, 0.42, -0.62],
  ];

  const faces = [
    [0, 2, 3], [0, 3, 4], [0, 4, 5], [0, 5, 2],
    [2, 6, 3], [3, 7, 4], [4, 8, 5], [5, 9, 2],
    [2, 9, 6], [3, 6, 7], [4, 7, 8], [5, 8, 9],
    [1, 3, 6], [1, 4, 7], [1, 5, 8], [1, 2, 9],
    [1, 6, 7], [1, 7, 8], [1, 8, 9], [1, 9, 6],
  ];

  const io = new IntersectionObserver(
    (entries) => {
      visible = entries[0]?.isIntersecting ?? true;
    },
    { threshold: 0.01 }
  );
  io.observe(canvas);

  function rotPoint(p, ax, ay) {
    let [x, y, z] = p;
    const cy = Math.cos(ay), sy = Math.sin(ay);
    let nx = x * cy + z * sy;
    let nz = -x * sy + z * cy;
    x = nx; z = nz;
    const cx = Math.cos(ax), sx = Math.sin(ax);
    const ny = y * cx - z * sx;
    nz = y * sx + z * cx;
    return [x, ny, nz];
  }

  function project(p, cx, cy, scale) {
    const f = 5.2 / (5.2 - p[2]);
    return { x: cx + p[0] * scale * f, y: cy + p[1] * scale * f };
  }

  const onDown = (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    velY = dx * 0.01;
    rotY += velY;
    rotX = Math.max(-1.1, Math.min(1.1, rotX + dy * 0.008));
    lastX = e.clientX;
    lastY = e.clientY;
  };
  const onUp = () => { dragging = false; };

  canvas.addEventListener("pointerdown", onDown);
  window.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("pointerup", onUp);

  let W = 380, H = 380;
  function resize() {
    const r = canvas.getBoundingClientRect();
    W = Math.max(240, Math.round(r.width || 380));
    H = Math.max(240, Math.round(r.height || 380));
    canvas.width = W;
    canvas.height = H;
  }
  resize();
  window.addEventListener("resize", resize);

  let tick = 0;
  function draw() {
    raf = requestAnimationFrame(draw);
    if (!visible) return;

    tick += reduced ? 0.004 : 0.016;
    if (!dragging) {
      velY += (0.0085 - velY) * 0.05;
      rotY += reduced ? 0.002 : velY;
      rotX += (0.30 - rotX) * 0.03;
    }

    ctx.clearRect(0, 0, W, H);
    const cx = W * 0.5;
    const cy = H * 0.5 + Math.sin(tick * 1.3) * 5;
    const scale = Math.min(W, H) * 0.23;

    // Soft studio glow behind crystal
    const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, scale * 1.9);
    glow.addColorStop(0, "rgba(255, 255, 255, 0.16)");
    glow.addColorStop(0.45, "rgba(255, 255, 255, 0.035)");
    glow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, scale * 1.9, 0, Math.PI * 2);
    ctx.fill();

    // Two crisp lightweight orbital rings
    const rings = [
      { r: 1.72, ax: 1.1, ay: tick * 0.45, op: 0.24 },
      { r: 2.02, ax: -0.75, ay: -tick * 0.3, op: 0.12 },
    ];
    ctx.lineWidth = 1;
    for (const rg of rings) {
      ctx.beginPath();
      for (let i = 0; i <= 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        const p3 = rotPoint([Math.cos(a) * rg.r, Math.sin(a) * rg.r, 0], rg.ax + rotX * 0.25, rg.ay + rotY * 0.25);
        const pr = project(p3, cx, cy, scale);
        if (i === 0) ctx.moveTo(pr.x, pr.y);
        else ctx.lineTo(pr.x, pr.y);
      }
      ctx.strokeStyle = `rgba(255,255,255,${rg.op})`;
      ctx.stroke();
    }

    // Crystal facets
    const tVerts = verts.map((v) => rotPoint(v, rotX, rotY));
    const pVerts = tVerts.map((v) => project(v, cx, cy, scale));
    const sorted = faces
      .map((f) => {
        const a = tVerts[f[0]], b = tVerts[f[1]], c = tVerts[f[2]];
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz) || 1;
        const dot = Math.abs((-0.42 * nx - 0.62 * ny + 0.66 * nz) / len);
        return { f, avgZ: (a[2] + b[2] + c[2]) / 3, dot };
      })
      .sort((a, b) => a.avgZ - b.avgZ);

    for (const item of sorted) {
      const p0 = pVerts[item.f[0]], p1 = pVerts[item.f[1]], p2 = pVerts[item.f[2]];
      const spec = item.dot * item.dot * item.dot;
      const shade = Math.round(14 + item.dot * 42 + spec * 155);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.closePath();
      ctx.fillStyle = `rgb(${shade},${shade + 2},${Math.min(255, shade + 7)})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(255,255,255,${(0.16 + spec * 0.55).toFixed(2)})`;
      ctx.lineWidth = 0.85;
      ctx.stroke();
    }
  }
  raf = requestAnimationFrame(draw);

  return () => {
    cancelAnimationFrame(raf);
    io.disconnect();
    canvas.removeEventListener("pointerdown", onDown);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("resize", resize);
  };
}
