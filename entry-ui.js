/* 入口页交互：一次只展示一张唱片。
   切换方式：滚轮 / 触控板 / 拖动（或手机上下滑）/ 方向键 / 数字键 / 底部页码 / 箭头按钮。 */
(function () {
  'use strict';

  const slides = Array.from(document.querySelectorAll('.disc-link'));
  if (!slides.length) return;

  const total = slides.length;
  const stage = document.getElementById('stage');
  const pager = Array.from(document.querySelectorAll('.pager-item'));
  const prevBtn = document.querySelector('.nav-arrow.nav-prev');
  const nextBtn = document.querySelector('.nav-arrow.nav-next');
  const loading = document.getElementById('record-loading');
  const loadingText = loading ? loading.querySelector('.loader-text') : null;
  const status = document.getElementById('sr-status');

  let active = 0;
  for (let i = 0; i < slides.length; i++) {
    if (slides[i].classList.contains('is-active')) { active = i; break; }
  }

  function titleOf(i) {
    const el = slides[i].querySelector('.disc-title');
    return el ? el.textContent.trim() : '';
  }

  function syncLoading() {
    if (!loading) return;
    const state = slides[active].getAttribute('data-record-state');
    const pending = state !== 'ready' && state !== 'error';
    loading.classList.toggle('is-hidden', !pending);
    loading.setAttribute('aria-hidden', pending ? 'false' : 'true');
  }

  function sync() {
    document.body.dataset.slide = String(active);
    slides.forEach(function (slide, i) {
      const on = i === active;
      slide.classList.toggle('is-active', on);
      slide.classList.toggle('is-before', i < active);
      slide.classList.toggle('is-after', i > active);
      if (on) {
        slide.removeAttribute('aria-hidden');
        slide.removeAttribute('tabindex');
      } else {
        slide.setAttribute('aria-hidden', 'true');
        slide.setAttribute('tabindex', '-1');
      }
      slide.inert = !on;
      if (!on) slide.style.removeProperty('--drag');
    });

    pager.forEach(function (btn, i) {
      const on = i === active;
      btn.classList.toggle('is-active', on);
      if (on) btn.setAttribute('aria-current', 'true');
      else btn.removeAttribute('aria-current');
    });

    if (prevBtn) prevBtn.disabled = active <= 0;
    if (nextBtn) nextBtn.disabled = active >= total - 1;
    syncLoading();
  }

  function goTo(index, opts) {
    index = Math.max(0, Math.min(total - 1, index));
    if (index === active) return false;

    opts = opts || {};
    const from = active;
    const oldEl = slides[from];
    const oldFocused = document.activeElement === oldEl;

    oldEl.style.removeProperty('--drag');
    active = index;
    sync();

    if (status) {
      status.textContent = '第 ' + (active + 1) + ' 张，共 ' + total + ' 张：' + titleOf(active);
    }
    if (oldFocused && opts.moveFocus !== false) {
      slides[active].focus({ preventScroll: true });
    }

    try {
      window.dispatchEvent(new CustomEvent('records:show', { detail: { index: active, from: from } }));
    } catch (e) { /* 老浏览器没有 CustomEvent 构造器时忽略：只是少一次静止画面的重绘 */ }
    return true;
  }

  /* ---------- 底部页码 / 前后箭头 ---------- */
  pager.forEach(function (btn) {
    btn.addEventListener('click', function () {
      goTo(Number(btn.getAttribute('data-go')));
    });
  });
  if (prevBtn) prevBtn.addEventListener('click', function () { goTo(active - 1); });
  if (nextBtn) nextBtn.addEventListener('click', function () { goTo(active + 1); });

  /* ---------- 滚轮 / 触控板：一次手势只切一张，惯性滚动不连跳 ---------- */
  let wheelAcc = 0;
  let wheelAt = 0;
  let wheelLockedUntil = 0;

  window.addEventListener('wheel', function (e) {
    if (e.ctrlKey) return;             // 保留浏览器缩放
    e.preventDefault();

    let d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (e.deltaMode === 1) d *= 18;
    else if (e.deltaMode === 2) d *= window.innerHeight;
    if (!d) return;

    const now = performance.now();
    if (now < wheelLockedUntil) {
      // 触控板的动量还在继续：延长锁定，直到真正停下来
      wheelLockedUntil = Math.max(wheelLockedUntil, now + 140);
      wheelAcc = 0;
      return;
    }
    if (now - wheelAt > 180) wheelAcc = 0;
    wheelAt = now;
    wheelAcc += d;
    if (Math.abs(wheelAcc) < 40) return;

    const dir = wheelAcc > 0 ? 1 : -1;
    wheelAcc = 0;
    wheelLockedUntil = now + (goTo(active + dir) ? 680 : 360);
  }, { passive: false });

  /* ---------- 键盘：↑↓ / ←→ / PageUp PageDown / Home End / 1-3 / Enter ---------- */
  window.addEventListener('keydown', function (e) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;

    const target = e.target;
    const tag = (target && target.tagName ? target.tagName : '').toLowerCase();
    const interactive = tag === 'button' || tag === 'a' || tag === 'input' ||
      tag === 'textarea' || tag === 'select' || (target && target.isContentEditable);

    let handled = true;
    let moved = false;

    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowRight':
      case 'PageDown':
        moved = goTo(active + 1);
        break;
      case 'ArrowUp':
      case 'ArrowLeft':
      case 'PageUp':
        moved = goTo(active - 1);
        break;
      case 'Home':
        moved = goTo(0);
        break;
      case 'End':
        moved = goTo(total - 1);
        break;
      case ' ':
        if (interactive) { handled = false; break; }
        moved = goTo(active + 1);
        break;
      case 'Enter': {
        if (interactive) { handled = false; break; }
        const href = slides[active].getAttribute('href');
        if (href) window.location.href = href;
        break;
      }
      default:
        if (e.key.length === 1 && e.key >= '1' && e.key <= '9') {
          const n = Number(e.key) - 1;
          if (n < total) moved = goTo(n);
          else handled = false;
        } else {
          handled = false;
        }
    }

    if (handled) e.preventDefault();
    if (moved && target && target.classList && target.classList.contains('pager-item')) {
      const current = pager[active];
      if (current) current.focus({ preventScroll: true });
    }
  });

  /* ---------- 拖动 / 触控滑动 ---------- */
  let drag = null;
  let suppressClickUntil = 0;

  function clearDrag() {
    if (!drag) return;
    const id = drag.pointerId;
    drag = null;
    document.body.classList.remove('is-dragging');
    if (slides[active]) slides[active].style.removeProperty('--drag');
    try {
      if (stage && stage.hasPointerCapture && stage.hasPointerCapture(id)) stage.releasePointerCapture(id);
    } catch (e) { /* 已释放 */ }
  }

  if (stage) {
    stage.addEventListener('pointerdown', function (e) {
      if (drag) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (!e.target || !e.target.closest || !e.target.closest('.disc-link')) return;
      drag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), moved: false, axis: null, captured: false };
    });
  }

  window.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;

    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 10) return;
      drag.moved = true;
      drag.axis = Math.abs(dy) >= Math.abs(dx) ? 'y' : 'x';
      document.body.classList.add('is-dragging');
      try {
        if (stage && stage.setPointerCapture) { stage.setPointerCapture(e.pointerId); drag.captured = true; }
      } catch (err) { /* 没有捕获也能用 */ }
    }

    if (e.cancelable) e.preventDefault();
    const p = drag.axis === 'y' ? dy : dx;
    const dir = p < 0 ? 1 : -1;
    let offset = Math.sign(p) * Math.min(84, Math.abs(p) * 0.42);
    if (active + dir < 0 || active + dir >= total) offset *= 0.18;   // 到头了：只留一点回弹感
    slides[active].style.setProperty('--drag', offset.toFixed(1) + 'px');
  }, { passive: false });

  window.addEventListener('pointerup', function (e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const g = drag;
    drag = null;
    document.body.classList.remove('is-dragging');
    slides[active].style.removeProperty('--drag');
    try {
      if (g.captured && stage && stage.hasPointerCapture && stage.hasPointerCapture(e.pointerId)) {
        stage.releasePointerCapture(e.pointerId);
      }
    } catch (err) { /* 已释放 */ }

    if (!g.moved) return;             // 没动：交给链接的普通点击
    suppressClickUntil = performance.now() + 380;

    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    const primary = g.axis === 'y' ? dy : dx;
    const dt = Math.max(1, performance.now() - g.t);
    const dist = Math.abs(primary);
    const fast = dist / dt;

    if (dist >= 56 || (dist >= 24 && fast > 0.6)) {
      goTo(active + (primary < 0 ? 1 : -1));
    }
  });

  window.addEventListener('pointercancel', function (e) {
    if (drag && e.pointerId === drag.pointerId) clearDrag();
  });
  window.addEventListener('blur', clearDrag);

  // 拖动结束后的那一次 click 不应该被当成“进入风景”
  window.addEventListener('click', function (e) {
    if (performance.now() < suppressClickUntil) {
      const t = e.target;
      const link = t && t.closest ? t.closest('.disc-link') : null;
      if (link) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
  }, true);

  /* ---------- 唱片 3D 状态（由 entry-records.js 派发） ---------- */
  window.addEventListener('records:state', function (e) {
    const d = e && e.detail;
    if (!d) return;
    if (d.index === active) syncLoading();
    if (d.done >= d.total && slowTimer) clearTimeout(slowTimer);
  });

  const slowTimer = window.setTimeout(function () {
    if (!loading) return;
    loading.classList.add('is-slow');
    if (loadingText) loadingText.textContent = '唱片准备得有点久，也可以直接点按进入';
  }, 8000);

  sync();
})();
