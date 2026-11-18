const frame = () => new Promise(resolve => requestAnimationFrame(resolve));

async function fade(host, from, to, duration) {
  const animation = host.animate([{ opacity: from }, { opacity: to }], { duration, easing: 'ease-in-out', fill: 'both' });
  try {
    await animation.finished;
    host.style.opacity = String(to);
  } finally { animation.cancel(); }
}

function waitForViewport(width, height) {
  // WebView2 can deliver resize before or after finish_shell resolves. Allow
  // fractional display scaling and bound the wait if the work area changes.
  const fits = () => Math.abs(window.innerWidth - width) <= 1 && Math.abs(window.innerHeight - height) <= 1;
  if (fits()) return;
  return new Promise(resolve => {
    function done() {
      clearTimeout(timeout);
      window.removeEventListener('resize', resized);
      resolve();
    }
    function resized() { if (fits()) done(); }
    const timeout = setTimeout(done, 250);
    window.addEventListener('resize', resized);
  });
}

/**
 * Close the timer panel with its native bounds change hidden between fades.
 * @param {object} options Shell elements, planned bounds and native lifecycle callbacks.
 * @returns {Promise<void>} Resolves after the complete capsule has faded in.
 */
export async function collapseTimerPanel({ host, card, bubble, ball, geometry, box, begin, finish, native }) {
  const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 140;
  card.inert = true;
  bubble.disabled = true;
  await begin();
  await fade(host, 1, 0, duration);
  try {
    Object.assign(host.style, ball, { width: `${geometry.width - 12}px`, height: `${geometry.height - 12}px` });
    host.dataset.mode = 'collapsed';
    card.style.visibility = 'hidden';
    card.style.opacity = '0';
    bubble.style.visibility = 'visible';
    bubble.style.opacity = '1';
    await finish();
    if (native && /Windows/i.test(window.navigator?.userAgent)) {
      await waitForViewport(Math.min(box.width, geometry.width), Math.min(box.height, geometry.height));
    }
    await frame();
    await frame();
    await fade(host, 0, 1, duration);
  } finally { host.style.opacity = ''; }
}
