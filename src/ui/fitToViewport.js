// Keeps every dialog fully on screen: if one is taller or wider than the
// viewport it is scaled down, so the player never has to scroll to reach a button.

const SELECTOR = '.popup-content, .modal-content, .setup-container';
const MARGIN = 16;

export function initFitToViewport() {
  let frame = 0;

  const fit = () => {
    frame = 0;
    document.querySelectorAll(SELECTOR).forEach(el => {
      // offsetWidth/Height are layout sizes, unaffected by the current scale
      const { offsetWidth: width, offsetHeight: height } = el;
      if (!width || !height) return; // hidden

      const scale = Math.min(
        1,
        (window.innerWidth - MARGIN) / width,
        (window.innerHeight - MARGIN) / height
      );
      el.style.scale = scale < 1 ? scale.toFixed(3) : '';
    });
  };

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(fit);
  };

  // Dialogs are shown by toggling classes and filled by replacing children.
  // 'style' is deliberately not observed, since fit() writes it.
  new MutationObserver(schedule).observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['class']
  });
  window.addEventListener('resize', schedule);
  schedule();
}
