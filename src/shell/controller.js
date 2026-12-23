import { collapseTimerPanel } from './capsule-collapse.js';
import { bindAutoCollapse } from './auto-collapse.js';
import { bindHoverExpand } from './hover-expand.js';
import { createBubble } from './bubble.js';
import { createPreview } from './preview.js';
import { bindDrag } from './drag.js';
import { createGhostLayout } from './ghost-layout.js';
import { collapsedGeometry, collapsedSurface } from './geometry.js';
import { createMinimizeControls } from './minimize-controls.js';
import { createSavedFeedback } from './saved-feedback.js';
import { createCapsuleActions } from './capsule-actions.js';

const POSITION_KEY = 'todoball.ball.position';
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/**
 * Own the ball/card lifecycle and serialize transitions, including rapid toggles.
 * @param {{isPinned: () => boolean, isHoverEnabled?: () => boolean, isInteractionLocked?: () => boolean, matchesShortcut?: Function, matchesCaptureShortcut?: Function, onExpanded: () => void, onCapture?: () => void, capturePending?: () => boolean, onTimerOpen?: Function, onStopPointExtend?:()=>void, onStopPointEnd?:()=>void}} options Local preferences, shortcut matchers, focus callbacks and stopwatch stop-point actions. A pending capture save blocks dismissing its surface.
 * @returns {{ready: Function, collapse: Function, minimize: Function, captureActive: Function, closeCapture: Function, updateCount: Function, updateTimer: Function}} Serialized ball/card/capture controls; existing page drafts and timers stay intact.
 */
export function createShell({ isPinned, isHoverEnabled = () => false, isInteractionLocked = () => false, matchesShortcut = () => false, matchesCaptureShortcut = () => false, onExpanded, onCapture = () => {}, capturePending = () => false, onTimerOpen = () => {}, onStopPointExtend = () => {}, onStopPointEnd = () => {} }) {
  const host = document.getElementById('shell');
  const card = document.getElementById('card');
  const bubble = document.getElementById('bubble');
  const captureView = document.getElementById('quick-capture');
  const T = window.__TAURI__;
  const win = T?.window.getCurrentWindow();
  const preview = !T && createPreview(host, { onRestore: () => request(true) });
  const invoke = (command, args) => T.core.invoke(command, args);
  const adapter = preview || {
    async ready(geometry) {
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(POSITION_KEY)); } catch {}
      await invoke('shell_ready', { saved, geometry });
    },
    prepare: (expanded, geometry, capture = false) => invoke('plan_shell', { expanded, geometry, capture }),
    begin: (expanded) => invoke('prepare_shell', { expanded }),
    fitGhost: (height) => invoke('fit_ghost', { height }),
    setMinimized: minimized => invoke('set_minimized', { minimized }),
    finishCapture: (restore, generation) => invoke('finish_capture', { restore, ...(Number.isInteger(generation) ? { generation } : {}) }),
    async finish(expanded, geometry, capture = false) {
      const position = await invoke('finish_shell', { expanded, geometry, capture });
      if (!expanded && !loginOffer) localStorage.setItem(POSITION_KEY, JSON.stringify(position));
    },
  };
  const bubbleView = createBubble(bubble, host);
  const savedFeedback = createSavedFeedback(host);
  let savedFeedbackPending = false;
  let expanded = false;
  let desired = false;
  let capture = false, desiredCapture = false, returnCaptureFocus = null, captureGeneration = null;
  let minimized = false;
  let wantsMinimized = false;
  let running = false;
  let dragging = false;
  let ready = false;
  let animations = [];
  let timer = { display: null };
  const canUseCapsule = () => ready && !expanded && !desired && !capture && !desiredCapture && !running && !minimized && !wantsMinimized && !dragging;
  const capsuleActions = createCapsuleActions({ host,
    onExtend: () => actOnStopPoint(onStopPointExtend),
    onEnd: () => actOnStopPoint(onStopPointEnd),
  });
  function refreshCapsuleActions() { capsuleActions.update(timer.display, canUseCapsule()); }
  function actOnStopPoint(action) {
    if (!canUseCapsule() || timer.display?.kind !== 'stopwatch' || !timer.display.stopPointReached) return;
    hoverExpand.pause();
    action();
    bubble.focus({ preventScroll: true });
  }
  let appliedGeometry = collapsedGeometry(null);
  let loginOffer = false;
  const desiredGeometry = () => loginOffer && !timer.display
    ? { ...collapsedGeometry(null), width: 276 } : collapsedGeometry(timer.display);
  const shapeChanged = () => appliedGeometry.width !== desiredGeometry().width;
  const needsTransition = () => minimized !== wantsMinimized || (!minimized && (expanded !== desired || (expanded && capture !== desiredCapture) || (!expanded && shapeChanged())));
  const minimizeControls = createMinimizeControls({ button: document.getElementById('minimize'), card, minimize });
  Object.assign(host.style, collapsedSurface(appliedGeometry));
  const ghostLayout = createGhostLayout({
    card, host,
    canResize: () => ready && expanded && !capture && !desiredCapture && !running && !minimized && !wantsMinimized,
    fit: height => adapter.fitGhost(height),
    apply(box) {
      host.style.width = `${box.width - 16}px`;
      host.style.height = `${box.height - 16}px`;
      card.style.width = `${box.width - 18}px`;
      card.style.height = `${box.height - 18}px`;
    },
  });

  async function drain() {
    if (running || !ready) return;
    running = true;
    host.dataset.busy = 'true';
    refreshCapsuleActions();
    try {
      while (needsTransition()) {
        if (minimized !== wantsMinimized) {
          const target = wantsMinimized;
          try {
            await adapter.setMinimized(target);
            minimized = target;
            if (minimized) host.dataset.minimized = 'true';
            else delete host.dataset.minimized;
          } catch (error) {
            wantsMinimized = minimized;
            console.error('Window visibility change failed', error);
            minimizeControls.fail();
          }
          continue;
        }
        if (!expanded && expanded === desired) {
          const geometry = desiredGeometry();
          await adapter.finish(false, geometry);
          appliedGeometry = geometry;
          Object.assign(host.style, collapsedSurface(geometry));
          host.style.backgroundColor = timer.display ? getComputedStyle(bubble).backgroundColor : '';
          continue;
        }
        // Different expanded surfaces share one native window and the same ball anchor.
        const target = desired && !(expanded && capture !== desiredCapture);
        const targetCapture = target && desiredCapture;
        const captureTransition = target ? targetCapture : capture;
        const surface = captureTransition ? captureView : card;
        // Keep the opening origin at the current shape even if opening acknowledges completion.
        const closingTimerPanel = !target && !captureTransition && !desiredCapture && !!timer.display;
        const geometry = target ? appliedGeometry : desiredGeometry();
        if (target && !targetCapture && timer.display) onTimerOpen(timer.display.kind);
        if ((!target || targetCapture) && document.body.classList.contains('ghost')) {
          if (T) await invoke('set_ghost', { ghost: false });
          document.body.classList.remove('ghost');
        }
        await ghostLayout.restore();
        const box = await adapter.prepare(target, geometry, captureTransition);
        const ball = collapsedSurface(geometry, box);
        if (closingTimerPanel) {
          await collapseTimerPanel({
            host, card, bubble, ball, geometry, box, native: !!T,
            begin: () => adapter.begin(false),
            finish: () => adapter.finish(false, geometry),
          });
          appliedGeometry = geometry;
          expanded = false;
          bubble.disabled = false;
          bubble.setAttribute('aria-expanded', 'false');
          continue;
        }
        const panel = { left: '8px', top: '8px', width: `${box.width - 16}px`, height: `${box.height - 16}px`, borderRadius: captureTransition ? '22px' : '24px' };
        const from = target ? ball : panel;
        const to = target ? panel : ball;
        // The still-opaque capsule covers this reset; the expanding card must
        // reveal the selected theme instead of a retained dark timer base.
        if (target) host.style.backgroundColor = '';
        if (!target && timer.display) {
          // The ring is pinned to the top while text is centered. Give both
          // their final box before fading in, rather than relaying out visible
          // text as the last part of the panel shrinks around them.
          bubble.style.width = `${Math.min(geometry.width, box.width) - 14}px`;
          bubble.style.height = `${Math.min(geometry.height, box.height) - 14}px`;
          // Keep one opaque base across WAAPI cancellation and native resizing.
          // Animating this from the theme color exposed a pale intermediate
          // surface behind the dark focus page and added a paint-layer handoff.
          host.style.backgroundColor = getComputedStyle(bubble).backgroundColor;
        }
        if (!captureTransition) { card.style.width = `${box.width - 18}px`; card.style.height = `${box.height - 18}px`; }
        card.inert = true;
        captureView.inert = true;
        bubble.disabled = true;
        surface.style.visibility = 'visible';
        bubble.style.visibility = 'visible';
        Object.assign(host.style, from);
        await nextFrame();
        await adapter.begin(target);
        await nextFrame();
        const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : captureTransition || desiredCapture ? 180 : 420;
        const timing = { duration, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'both' };
        animations = [
          host.animate([from, to], timing),
          surface.animate(target ? [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'translateY(0)' }] : [{ opacity: 1 }, { opacity: 0 }], { ...timing, duration: duration * .65, delay: target ? duration * .25 : 0 }),
          bubble.animate(target ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1 }], { ...timing, duration: duration * .4, delay: target ? 0 : duration * .6 }),
        ];
        await Promise.all(animations.map((animation) => animation.finished));
        Object.assign(host.style, to);
        surface.style.opacity = target ? '1' : '0';
        bubble.style.opacity = target ? '0' : '1';
        animations.forEach((animation) => animation.cancel());
        await adapter.finish(target, geometry, targetCapture);
        appliedGeometry = geometry;
        // Mac can acknowledge finish before its queued native resize/move runs.
        // Keep `to`'s viewport-relative anchor: it preserves the screen position
        // in the old viewport and naturally becomes the 6px inset in the new one.
        // CSS max-width/height fits small work areas, while nominal dimensions
        // let a capsule regain its width if that work area subsequently grows.
        if (!target) {
          host.style.width = `${geometry.width - 12}px`;
          host.style.height = `${geometry.height - 12}px`;
        }
        expanded = target;
        capture = targetCapture;
        host.dataset.mode = target ? capture ? 'capture' : 'expanded' : 'collapsed';
        card.style.visibility = target && !capture ? 'visible' : 'hidden';
        captureView.style.visibility = capture ? 'visible' : 'hidden';
        bubble.style.visibility = target ? 'hidden' : 'visible';
        card.inert = !target || capture;
        captureView.inert = !capture;
        bubble.disabled = target;
        bubble.setAttribute('aria-expanded', String(target));
        bubble.style.width = '';
        bubble.style.height = '';
        if (target || !timer.display) host.style.backgroundColor = '';
      }
      if (returnCaptureFocus !== null && !capture && !desiredCapture) {
        const handoff = returnCaptureFocus; returnCaptureFocus = null;
        try { await adapter.finishCapture(handoff.restore, handoff.generation); } catch (error) { console.error('Could not return capture focus', error); }
      }
      if (!minimized) {
        if (capture) onCapture();
        else if (expanded) onExpanded();
        else bubble.focus({ preventScroll: true });
      }
    } catch (error) {
      savedFeedbackPending = false; savedFeedback.cancel();
      animations.forEach((animation) => animation.cancel());
      console.error('Window transition failed; restoring the ball', error);
      appliedGeometry = desiredGeometry();
      try { await adapter.ready(appliedGeometry); } catch (recoveryError) { console.error('Window recovery failed', recoveryError); }
      document.body.classList.remove('ghost');
      expanded = desired = false;
      capture = desiredCapture = false;
      captureView.inert = true; captureView.style.visibility = 'hidden'; captureView.style.opacity = '0';
      try { await adapter.finishCapture(false, captureGeneration); } catch {}
      Object.assign(host.style, collapsedSurface(appliedGeometry));
      host.dataset.mode = 'collapsed';
      host.style.backgroundColor = '';
      bubble.style.width = '';
      bubble.style.height = '';
      card.inert = true;
      card.style.visibility = 'hidden';
      card.style.opacity = '0';
      bubble.disabled = false;
      bubble.style.visibility = 'visible';
      bubble.style.opacity = '1';
      bubble.setAttribute('aria-expanded', 'false');
    } finally {
      running = false;
      delete host.dataset.busy;
      refreshCapsuleActions();
      hoverExpand.settled();
      autoCollapse.refresh();
      ghostLayout.refresh();
      // The native focus handoff above can itself receive another saved event.
      // Consume it only after every await and the final requested shape settle.
      if (savedFeedbackPending && !needsTransition()) {
        savedFeedbackPending = false;
        if (!expanded && !minimized) savedFeedback.play();
      }
      // Requests arriving during the asynchronous native focus handoff still win.
      if (needsTransition()) void drain();
    }
  }
  function request(open) {
    if (isInteractionLocked()) return;
    if ((capture || desiredCapture) && capturePending()) return;
    hoverExpand.pause();
    if (open) { wantsMinimized = false; minimizeControls.clear(); savedFeedbackPending = false; savedFeedback.cancel(); }
    if (capture || desiredCapture) returnCaptureFocus = { restore: false, generation: captureGeneration };
    desiredCapture = false; desired = open; void drain();
  }
  function requestCapture(event) {
    // Native input-only windows report state through the same event; they must
    // never morph or focus the ordinary ball/card window into a fullscreen Space.
    if (event?.payload?.surface === 'detached') return;
    if (isInteractionLocked()) {
      if (Number.isInteger(event?.payload)) {
        void adapter.finishCapture(false, event.payload).catch(error => console.error('Could not release rejected capture', error));
      }
      return;
    }
    savedFeedbackPending = false; savedFeedback.cancel();
    if (Number.isInteger(event?.payload)) captureGeneration = event.payload;
    hoverExpand.pause(); wantsMinimized = false; minimizeControls.clear();
    desiredCapture = true; desired = true; returnCaptureFocus = null; void drain();
  }
  function closeCapture({ saved = false } = {}) {
    if (!(capture || desiredCapture) || capturePending()) return;
    savedFeedbackPending = saved;
    hoverExpand.pause(); desired = false; desiredCapture = false; returnCaptureFocus = { restore: true, generation: captureGeneration }; void drain();
  }
  function minimize() {
    if (isInteractionLocked()) return;
    savedFeedbackPending = false; savedFeedback.cancel();
    hoverExpand.pause(); minimizeControls.clear(); wantsMinimized = true; void drain();
  }
  const collapse = () => request(false);
  function drag(dx, dy) {
    if (running || minimized || wantsMinimized) return;
    if (preview) preview.drag(dx, dy);
    else if (!dragging) {
      dragging = true;
      win.startDragging().catch(console.error).finally(() => { dragging = false; autoCollapse.release(); });
    }
  }
  const autoCollapse = bindAutoCollapse({
    host, document, collapse,
    canCollapse: () => expanded && !capture && !desiredCapture && !running && !minimized && !wantsMinimized && !dragging && !isPinned() && document.body.dataset?.shortcutRecording !== 'true' && !document.body.classList.contains('ghost'),
  });
  const hoverExpand = bindHoverExpand({
    bubble,
    canExpand: () => ready && !loginOffer && isHoverEnabled() && !expanded && !running && !minimized && !wantsMinimized && !dragging,
    expand: () => request(true),
  });
  bindDrag(bubble, drag, () => request(!desired));
  bindDrag(document.querySelector('header'), drag);
  const focusHeading = document.querySelector('#timer-overlay .overlay-heading');
  if (focusHeading) bindDrag(focusHeading, drag);
  document.getElementById('collapse').addEventListener('click', collapse);
  // The native drag handler is replaced by the shared pointer gesture handler.
  document.querySelectorAll('[data-tauri-drag-region]').forEach((el) => el.removeAttribute('data-tauri-drag-region'));
  document.addEventListener('keydown', (event) => {
    if (preview && !event.defaultPrevented && matchesCaptureShortcut(event)) {
      event.preventDefault(); requestCapture(); return;
    }
    if (preview && !event.defaultPrevented && matchesShortcut(event)) {
      event.preventDefault();
      if (document.body.classList.contains('ghost')) document.body.classList.remove('ghost');
      else request(minimized || wantsMinimized || capture || desiredCapture ? true : !desired);
    }
  });
  if (preview) {
    document.addEventListener('pointerdown', (event) => {
      if (expanded && !running && !minimized && !wantsMinimized && (capture || !isPinned()) && !host.contains(event.target) && !document.body.classList.contains('ghost')) collapse();
    });
    window.addEventListener('blur', () => { if (capture) request(false); });
    window.addEventListener('resize', () => { if (!running) preview.resize(); });
  }
  const listeners = T ? Promise.all([
    T.event.listen('shell-request', ({ payload }) => request(payload)),
    T.event.listen('capture-request', requestCapture),
    win.onMoved(({ payload }) => {
      // AppKit can report its initial centered frame before shell_ready restores
      // our bounds. That frame must never become the user's saved ball position.
      if (ready && !expanded && !running && !loginOffer) localStorage.setItem(POSITION_KEY, JSON.stringify(payload));
    }),
  ]) : Promise.resolve();
  return {
    async ready() {
      await listeners;
      appliedGeometry = desiredGeometry();
      await adapter.ready(appliedGeometry);
      Object.assign(host.style, collapsedSurface(appliedGeometry));
      ready = true;
      refreshCapsuleActions();
      if (desired || shapeChanged()) void drain();
    },
    collapse,
    closeCapture,
    playCaptureSaved() {
      if (desired || desiredCapture || minimized || wantsMinimized) return;
      if (running) savedFeedbackPending = true;
      else if (!expanded) savedFeedback.play();
    },
    captureActive: () => capture || desiredCapture,
    minimize,
    setLoginOffer(next) {
      if (loginOffer === next) return;
      loginOffer = next;
      if (next) host.dataset.login = 'true';
      else delete host.dataset.login;
      if (!expanded && shapeChanged()) void drain();
    },
    updateTimer(state) {
      timer = state;
      bubbleView.updateTimer(state);
      refreshCapsuleActions();
      if (!expanded && shapeChanged()) void drain();
    },
    updateCount: bubbleView.updateCount,
  };
}
