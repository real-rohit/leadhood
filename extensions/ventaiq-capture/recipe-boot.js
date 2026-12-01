// Runs before content.js on a site that has a recipe: asks the background worker for the recipe of
// this host and sets window.VentaiqSite from it. content.js waits for window.__viqRecipeBoot().

window.__viqRecipeBoot = async () => {
  const res = await new Promise((resolve) =>
    chrome.runtime.sendMessage({ type: 'recipeFor', host: location.hostname }, (r) => resolve(r || { ok: false })),
  );
  if (res.ok && res.data && window.__viqMakeSite) window.VentaiqSite = window.__viqMakeSite(res.data);
};
