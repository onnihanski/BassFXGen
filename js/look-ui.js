// Look switch (#66): moves the page parts into the columns of the chosen look
// (js/look.js) and remembers the choice. Moving keeps every element and its
// listeners, so the rest of the app does not notice.

import { LOOKS, normaliseLook, placement } from './look.js';

const LOOK_KEY = 'bassfxgen.look';

function savedLook() {
  try {
    return normaliseLook(localStorage.getItem(LOOK_KEY));
  } catch {
    return normaliseLook(null);
  }
}

function applyLook(look) {
  look = normaliseLook(look);
  for (const [column, pieces] of placement(look)) {
    const target = document.querySelector(`[data-col="${column}"]`);
    for (const piece of pieces) {
      const node = document.querySelector(`[data-piece="${piece}"]`);
      if (target && node) target.append(node);
    }
  }
  for (const id of Object.keys(LOOKS)) document.body.classList.toggle(`look-${id}`, id === look);
  for (const button of document.querySelectorAll('[data-look]')) {
    button.setAttribute('aria-pressed', String(button.dataset.look === look));
  }
  return look;
}

applyLook(savedLook());

for (const button of document.querySelectorAll('[data-look]')) {
  button.addEventListener('click', () => {
    const look = applyLook(button.dataset.look);
    try {
      localStorage.setItem(LOOK_KEY, look);
    } catch {
      // Private mode or storage full: the look still changes for this visit.
    }
  });
}
