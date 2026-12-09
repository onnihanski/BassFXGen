// "Patch of the day" section of the page (js/daily.js makes the recipe).
// Shows today's patch for the selected pedal, opens it on the recipe card and
// copies a share link to it. The patch follows the user's calendar date, so a
// page left open over midnight shows the new one when it is looked at again.

import { dayKey, patchOfTheDay } from './daily.js';
import { encodeRecipe } from './share-link.js';

// options: getPedal(), getData() -> { effects, effectsById, styles },
// openRecipe(recipe) puts a copy on the recipe card,
// copy(text) -> Promise<boolean> copies to the clipboard.
export function initDaily({ getPedal, getData, openRecipe, copy }) {
  const $ = (id) => document.getElementById(id);
  const els = {
    date: $('daily-date'),
    style: $('daily-style'),
    chain: $('daily-chain'),
    open: $('daily-open'),
    share: $('daily-share'),
    status: $('daily-status'),
  };
  let recipe = null;

  function refresh() {
    const { effects, styles } = getData();
    const day = dayKey();
    if (recipe?.daily === day && recipe.pedal === getPedal().id) return;
    recipe = patchOfTheDay(effects, styles, getPedal(), day);
    els.date.textContent = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    els.style.textContent = recipe.style?.label ?? 'Random chain';
    els.chain.replaceChildren(...recipe.slots.map((slot) => {
      const li = document.createElement('li');
      li.textContent = slot.name;
      li.title = slot.category;
      return li;
    }));
    els.status.textContent = '';
  }

  function shareUrl() {
    const { effectsById } = getData();
    return `${location.origin}${location.pathname}${location.search}#${encodeRecipe(recipe, effectsById, getPedal())}`;
  }

  els.open.addEventListener('click', () => {
    refresh();
    openRecipe(structuredClone(recipe));
    els.status.textContent = '';
  });
  els.share.addEventListener('click', async () => {
    refresh();
    els.status.textContent = await copy(shareUrl())
      ? "Link copied. It opens today's patch for anyone, any day."
      : 'Copy failed. The browser did not allow clipboard access.';
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh();
  });

  refresh();
  return { pedalChanged: refresh };
}
