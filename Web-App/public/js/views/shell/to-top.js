// "Back to top" at the bottom right, next to the scroll bar: long lists (catalog, sets, finances)
// otherwise need a long way back to search and filter. It shows only after one screen height.
import { rollKind } from '../../generic/dom.js';
import { registerActions } from '../../core/registry.js';

/** Up, and the focus to the start of the content: otherwise the next Tab would continue down below. */
function toTop() {
  scrollTo({ top: 0, behavior: rollKind() });
  document.getElementById('content')?.focus({ preventScroll: true });
}

const button = document.getElementById('to-top');
if (button) {
  const update = () => {
    button.hidden = window.scrollY < window.innerHeight;
    // Above the add button only where it floats: at low height or large text it stands at the title.
    const add = document.querySelector('.tab.active .button-floating');
    button.classList.toggle('to-top-high', !!add && getComputedStyle(add).position === 'fixed');
  };
  window.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', update, { passive: true });
  update();
}

registerActions({ toTop });
