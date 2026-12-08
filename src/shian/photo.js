// 照片预览与框选。坐标在画布像素与原图像素之间换算；拖动时按帧重绘，避免卡顿。

const MAX_WIDTH = 760;
const MAX_HEIGHT = 560;

export function createPhotoPreview({ canvas, status, toggle, reset }) {
  const context = canvas.getContext("2d");
  let image = null;
  let crop = null;
  let cropMode = false;
  let dragStart = null;
  let frame = 0;
  let queuedRegion = null;
  let ratio = 1;

  function draw(region = crop) {
    if (!image) return;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (!region) return;
    const scaleX = image.naturalWidth / canvas.width;
    const scaleY = image.naturalHeight / canvas.height;
    context.fillStyle = "rgba(31, 36, 33, 0.55)";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(
      image,
      region.x * scaleX, region.y * scaleY, region.width * scaleX, region.height * scaleY,
      region.x, region.y, region.width, region.height
    );
    context.strokeStyle = "#ffffff";
    context.lineWidth = 2 * ratio;
    context.strokeRect(region.x, region.y, region.width, region.height);
  }

  function drawSoon(region) {
    queuedRegion = region;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      draw(queuedRegion);
    });
  }

  function describe(text) {
    status.textContent = text;
  }

  function setCropMode(enabled) {
    cropMode = enabled;
    toggle.setAttribute("aria-pressed", String(enabled));
    toggle.textContent = enabled ? "完成框选" : "框选区域";
    canvas.classList.toggle("crop-mode", enabled);
    describe(enabled ? "在照片上拖动，框住配料表或营养成分表。" : crop ? "将识别框选区域。" : "将识别整张照片。");
  }

  function pointFrom(event) {
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) * canvas.width) / rect.width;
    const y = ((event.clientY - rect.top) * canvas.height) / rect.height;
    return {
      x: Math.min(canvas.width, Math.max(0, x)),
      y: Math.min(canvas.height, Math.max(0, y)),
    };
  }

  function regionTo(event) {
    const point = pointFrom(event);
    return {
      x: Math.min(dragStart.x, point.x),
      y: Math.min(dragStart.y, point.y),
      width: Math.abs(point.x - dragStart.x),
      height: Math.abs(point.y - dragStart.y),
    };
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (!cropMode || toggle.disabled || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    dragStart = pointFrom(event);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!dragStart || !event.isPrimary) return;
    const region = regionTo(event);
    if (region.width >= 2 && region.height >= 2) drawSoon(region);
  });
  canvas.addEventListener("pointerup", (event) => {
    if (!dragStart || !event.isPrimary) return;
    const region = regionTo(event);
    dragStart = null;
    if (region.width >= 8 * ratio && region.height >= 8 * ratio) crop = region;
    cancelAnimationFrame(frame);
    frame = 0;
    reset.hidden = !crop;
    setCropMode(false);
    draw();
  });
  canvas.addEventListener("pointercancel", () => {
    dragStart = null;
    draw();
  });
  toggle.addEventListener("click", () => setCropMode(!cropMode));
  reset.addEventListener("click", () => {
    crop = null;
    reset.hidden = true;
    setCropMode(false);
    draw();
  });

  return {
    get image() {
      return image;
    },
    show(nextImage) {
      image = nextImage;
      crop = null;
      ratio = Math.min(2, window.devicePixelRatio || 1);
      const scale = Math.min(1, (MAX_WIDTH * ratio) / image.naturalWidth, (MAX_HEIGHT * ratio) / image.naturalHeight);
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.style.width = `${canvas.width / ratio}px`;
      reset.hidden = true;
      setCropMode(false);
      draw();
    },
    clear() {
      image = null;
      crop = null;
      dragStart = null;
      canvas.width = 1;
      canvas.height = 1;
      canvas.style.width = "";
      reset.hidden = true;
      setCropMode(false);
    },
    setEnabled(enabled) {
      toggle.disabled = !enabled;
      reset.disabled = !enabled;
      if (!enabled) setCropMode(false);
    },
    describe,
    // 返回原图像素坐标下的框选区域；未框选时返回 null。
    region() {
      if (!image || !crop) return null;
      const scaleX = image.naturalWidth / canvas.width;
      const scaleY = image.naturalHeight / canvas.height;
      return { x: crop.x * scaleX, y: crop.y * scaleY, width: crop.width * scaleX, height: crop.height * scaleY };
    },
  };
}
