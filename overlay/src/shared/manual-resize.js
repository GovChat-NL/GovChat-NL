// Explicit viewport geometry: dragging one edge never moves its opposite edge.
export function resizeGeometry(box, direction, dx, dy, viewport) {
  const gap = 24, right = viewport.width - gap, bottom = viewport.height - gap;
  const minWidth = Math.min(360, Math.max(1, viewport.width - gap * 2));
  const minHeight = Math.min(320, Math.max(1, viewport.height - gap * 2));
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  let x = box.left, y = box.top, r = x + box.width, b = y + box.height;
  if (direction.includes('w')) x = clamp(x + dx, gap, r - minWidth);
  if (direction.includes('e')) r = clamp(r + dx, x + minWidth, right);
  if (direction.includes('n')) y = clamp(y + dy, gap, b - minHeight);
  if (direction.includes('s')) b = clamp(b + dy, y + minHeight, bottom);
  return { left: x, top: y, width: r - x, height: b - y };
}

export function installManualResize(modal, backdrop, win = window) {
  const doc = modal.ownerDocument || document;
  const directions = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
  const labels = ['bovenrand', 'rechterbovenhoek', 'rechterrand', 'rechteronderhoek', 'onderrand', 'linkeronderhoek', 'linkerrand', 'linkerbovenhoek'];
  let box = null, drag = null, manuallySized = false;
  const viewport = () => ({ width: win.innerWidth, height: win.innerHeight });
  const fullscreen = () => win.innerWidth <= 760 || modal.classList.contains('gc-manual-full');
  const handles = directions.map((direction, index) => {
    const handle = doc.createElement('div');
    handle.className = `gc-manual-resize gc-manual-resize-${direction}`;
    handle.setAttribute('role', 'button'); handle.setAttribute('tabindex', '0');
    handle.setAttribute('aria-label', `Venster aanpassen: ${labels[index]}. Gebruik de pijltjestoetsen.`);
    handle.setAttribute('data-resize-direction', direction);
    backdrop.append(handle);
    return handle;
  });
  const cancel = () => {
    const previous = drag; drag = null;
    if (previous?.handle.hasPointerCapture?.(previous.id)) previous.handle.releasePointerCapture(previous.id);
    backdrop.classList.remove('gc-manual-resizing');
  };
  const apply = () => {
    // Default CSS proportions are preserved until the user explicitly resizes.
    if (manuallySized) {
      modal.classList.add('gc-manual-user-sized');
      Object.assign(modal.style, { position: 'fixed', left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    }
    handles.forEach((handle, index) => {
      const d = directions[index], corner = d.length === 2, size = corner ? 20 : 10;
      const x = d.includes('w') ? box.left : d.includes('e') ? box.left + box.width : box.left + box.width / 2;
      const y = d.includes('n') ? box.top : d.includes('s') ? box.top + box.height : box.top + box.height / 2;
      Object.assign(handle.style, { left: `${x - (corner || d === 'e' || d === 'w' ? size / 2 : box.width / 2 - 10)}px`,
        top: `${y - (corner || d === 'n' || d === 's' ? size / 2 : box.height / 2 - 10)}px`,
        width: `${corner || d === 'e' || d === 'w' ? size : Math.max(1, box.width - 20)}px`,
        height: `${corner || d === 'n' || d === 's' ? size : Math.max(1, box.height - 20)}px` });
    });
  };
  const sync = () => {
    cancel();
    const full = fullscreen();
    handles.forEach(handle => { handle.hidden = full; });
    if (full) return;
    const rect = manuallySized && box ? box : modal.getBoundingClientRect(), v = viewport();
    const width = Math.max(1, Math.min(rect.width, v.width - 48));
    const height = Math.max(1, Math.min(rect.height, v.height - 48));
    box = { width, height, left: Math.max(24, Math.min(rect.left, v.width - 24 - width)), top: Math.max(24, Math.min(rect.top, v.height - 24 - height)) };
    apply();
  };
  handles.forEach((handle, index) => {
    const direction = directions[index];
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || fullscreen() || drag) return;
      event.preventDefault(); handle.setPointerCapture(event.pointerId);
      drag = { handle, id: event.pointerId, x: event.clientX, y: event.clientY, box: { ...box } };
      backdrop.classList.add('gc-manual-resizing');
    });
    handle.addEventListener('pointermove', event => {
      if (!drag || drag.handle !== handle || drag.id !== event.pointerId) return;
      manuallySized = true;
      box = resizeGeometry(drag.box, direction, event.clientX - drag.x, event.clientY - drag.y, viewport()); apply();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(type, cancel);
    handle.addEventListener('keydown', event => {
      const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!delta || fullscreen()) return;
      event.preventDefault(); const step = event.shiftKey ? 40 : 10;
      manuallySized = true;
      box = resizeGeometry(box, direction, delta[0] * step, delta[1] * step, viewport()); apply();
    });
  });
  win.addEventListener('resize', sync); sync();
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (!drag) sync(); }) : null;
  observer?.observe(modal);
  return { sync, cancel, destroy() { cancel(); observer?.disconnect(); win.removeEventListener('resize', sync); handles.forEach(handle => handle.remove()); } };
}
