import { Recipe } from './recipe';

const esc = (s: string | undefined) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** De-duplicated labels for a recipe: the chosen labels plus the source name. */
export function allLabels(labels: string[], source: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of [...labels, source]) {
    const t = l.trim();
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      out.push(t);
    }
  }
  return out;
}

/**
 * The line under the title, also used as the Drive file description so Drive search finds labels:
 * "Type: Cakes · Labels: Christmas, Grandma · Source: Mom's recipe box".
 */
export function infoLine(types: string[], labels: string[], source: string): string {
  const parts = [`Type: ${types.join(', ')}`];
  if (labels.length) parts.push(`Labels: ${labels.join(', ')}`);
  if (source) parts.push(`Source: ${source}`);
  return parts.join(' · ');
}

/** Ingredients or steps as HTML lists, with "[Header]" lines turned into sub-headings. */
function listHtml(items: string[], tag: 'ul' | 'ol'): string {
  let html = '';
  let open = false;
  for (const item of items) {
    const header = item.trim().match(/^\[(.*)\]$/);
    if (header) {
      if (open) html += `</${tag}>`;
      open = false;
      html += `<h3>${esc(header[1])}</h3>`;
    } else if (item.trim()) {
      if (!open) html += `<${tag}>`;
      open = true;
      html += `<li>${esc(item.trim())}</li>`;
    }
  }
  return open ? html + `</${tag}>` : html;
}

/**
 * The recipe as an HTML document that Drive converts into an editable Google Doc.
 * Order follows the plan: title, info line, yield and times, ingredients, instructions, notes,
 * then the card photos at the end. Photos are data URIs so the upload is a single request.
 */
export function recipeDocHtml(recipe: Recipe, info: string, photoDataUris: string[] = []): string {
  const facts = (
    [
      ['Yield', recipe.yield],
      ['Prep', recipe.prepTime],
      ['Cook', recipe.cookTime],
      ['Total', recipe.totalTime],
      ['Oven', recipe.ovenTemperature],
    ] as const
  )
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${esc(v)}`)
    .join(' · ');

  const photos = photoDataUris.map((u) => `<p><img src="${u}" style="max-width:100%"></p>`).join('');

  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<title>${esc(recipe.title)}</title></head><body>`,
    `<h1>${esc(recipe.title || 'Untitled recipe')}</h1>`,
    `<p><i>${esc(info)}</i></p>`,
    facts ? `<p>${facts}</p>` : '',
    recipe.ingredients.length ? `<h2>Ingredients</h2>${listHtml(recipe.ingredients, 'ul')}` : '',
    recipe.instructions.length ? `<h2>Instructions</h2>${listHtml(recipe.instructions, 'ol')}` : '',
    recipe.notes ? `<h2>Notes</h2><p>${esc(recipe.notes).replace(/\n/g, '<br>')}</p>` : '',
    photos ? `<h2>Original</h2>${photos}` : '',
    '</body></html>',
  ].join('');
}

/** A file name that Drive and every OS accept. */
export function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Untitled recipe';
}
