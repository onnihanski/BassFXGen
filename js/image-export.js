// "Save as image" (#68): draws the recipe on a canvas (js/recipe-image.js)
// and saves it as a PNG. On a phone it opens the share sheet instead, so the
// picture can go straight to Instagram or Reddit.

import { IMAGE_WIDTH, IMAGE_HEIGHT, layoutRecipeImage, drawRecipeImage, imageTitle, imageFileName, illustrationColour } from './recipe-image.js';
import { illustrationSvg } from './pedal-art.js';
import { layoutCueSheet, drawCueSheet, cueFileName } from './cue-sheet.js';

// Twice the size Instagram shows, so text stays sharp on Reddit and when zoomed.
const PIXEL_RATIO = 2;

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null); // the pedal is drawn without its drawing
    img.src = src;
  });
}

// The signature drawings the recipe's pedals use, as images for the canvas.
async function loadIllustrations(looks) {
  const map = new Map();
  for (const look of looks) {
    if (!look.illustration || map.has(look.illustration)) continue;
    const svg = illustrationSvg(look.illustration, illustrationColour(look));
    if (!svg) continue;
    const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
    if (img) map.set(look.illustration, img);
  }
  return map;
}

// The recipe as a PNG blob. lookFor(effectId) gives each pedal's look.
export async function recipeImageBlob({ recipe, pedal, effectsById, lookFor, link, typedName }) {
  const canvas = document.createElement('canvas');
  canvas.width = IMAGE_WIDTH * PIXEL_RATIO;
  canvas.height = IMAGE_HEIGHT * PIXEL_RATIO;
  const ctx = canvas.getContext('2d');
  const measure = (text, font) => {
    ctx.font = font;
    return ctx.measureText(text).width;
  };
  const layout = layoutRecipeImage({ recipe, pedal, effectsById, lookFor, link, typedName, measure });
  const illustrations = await loadIllustrations(recipe.slots.map((s) => lookFor(s.effectId)));
  drawRecipeImage(ctx, layout, { illustrations, pixelRatio: PIXEL_RATIO });
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('the browser could not make a PNG'))), 'image/png');
  });
}

// Makes the image and saves it (or shares it on a phone). Returns a status
// line for the recipe card.
export async function saveRecipeImage(options) {
  const blob = await recipeImageBlob(options);
  const name = imageFileName(imageTitle(options.recipe, options.pedal, options.typedName), options.pedal);
  const result = await savePng(blob, name, imageTitle(options.recipe, options.pedal, options.typedName));
  return result ?? `Image saved as ${name}. It shows the pedals, every knob and the share link.`;
}

// A setlist's cue sheet (#127) as a PNG. Returns a status line.
export async function saveCueSheetImage({ setlist, pedal }) {
  const probe = document.createElement('canvas').getContext('2d');
  const measure = (text, font) => {
    probe.font = font;
    return probe.measureText(text).width;
  };
  const layout = layoutCueSheet(setlist, pedal, measure);
  // Browsers refuse very tall canvases (about 16,000 px), so a long set is drawn at 1x.
  const ratio = layout.height * PIXEL_RATIO <= 16000 ? PIXEL_RATIO : Math.max(0.5, Math.min(1, 16000 / layout.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(layout.width * ratio);
  canvas.height = Math.round(layout.height * ratio);
  drawCueSheet(canvas.getContext('2d'), layout, ratio);
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('the browser could not make a PNG'))), 'image/png');
  });
  const name = cueFileName(setlist, pedal);
  return (await savePng(blob, name, `${setlist.name}: cue sheet`)) ?? `Cue sheet saved as ${name}.`;
}

// Shares the PNG on a phone, else downloads it. Returns a status line when
// it was shared or cancelled, null when it was downloaded.
async function savePng(blob, name, title) {
  const file = typeof File === 'function' ? new File([blob], name, { type: 'image/png' }) : null;
  const phone = window.matchMedia('(pointer: coarse)').matches;
  if (phone && file && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return 'Image shared.';
    } catch (error) {
      if (error?.name === 'AbortError') return 'Sharing cancelled.';
      // Otherwise fall back to a download.
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return null;
}
