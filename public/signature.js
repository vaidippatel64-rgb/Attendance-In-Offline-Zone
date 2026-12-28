(function (global) {
  function createSignaturePad(canvas) {
    const ctx = canvas.getContext('2d');
    let drawing = false;
    let hasInk = false;
    let lastPoint = null;

    function resize() {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const ratio = Math.max(window.devicePixelRatio || 1, 1);

      let snapshot = null;
      if (hasInk && canvas.width > 0 && canvas.height > 0) {
        snapshot = canvas.toDataURL('image/png');
      }

      canvas.width = Math.floor(rect.width * ratio);
      canvas.height = Math.floor(rect.height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = '#0f172a';

      if (snapshot) {
        const img = new Image();
        img.onload = () => ctx.drawImage(img, 0, 0, rect.width, rect.height);
        img.src = snapshot;
      }
    }

    function getPoint(e) {
      const rect = canvas.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top
      };
    }

    canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      drawing = true;
      lastPoint = getPoint(e);
      ctx.beginPath();
      ctx.arc(lastPoint.x, lastPoint.y, 1.3, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      hasInk = true;
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!drawing) return;
      e.preventDefault();
      const pt = getPoint(e);
      ctx.beginPath();
      ctx.moveTo(lastPoint.x, lastPoint.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
      lastPoint = pt;
      hasInk = true;
    });

    function endDraw(e) {
      if (!drawing) return;
      drawing = false;
      lastPoint = null;
      if (e && e.pointerId !== undefined) {
        try {
          canvas.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
    }

    canvas.addEventListener('pointerup', endDraw);
    canvas.addEventListener('pointercancel', endDraw);

    window.addEventListener('resize', resize);
    requestAnimationFrame(resize);

    return {
      clear() {
        const rect = canvas.getBoundingClientRect();
        ctx.clearRect(0, 0, rect.width || canvas.width, rect.height || canvas.height);
        hasInk = false;
      },
      isEmpty() {
        return !hasInk;
      },
      toDataURL() {
        return canvas.toDataURL('image/png');
      },
      resize
    };
  }

  global.createSignaturePad = createSignaturePad;
})(window);
