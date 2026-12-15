// Vérification des liens de sources : la page doit répondre 200 (redirections suivies) et ne pas être une page « introuvable ».
// Le vérificateur se présente honnêtement comme un robot (exigé par Wikipédia, entre autres).
const BOT_UA = 'SavoirLinkChecker/1.0 (application educative personnelle; verification de sources)';
// Pages de contrôle anti-robot : le lien ne peut pas être vérifié, il ne compte pas comme source valide.
const CHALLENGE = /client challenge|just a moment|attention required|are you a robot|access denied|captcha/i;
const SOFT_404 = /(^|\b)(404|page not found|not found|page introuvable|introuvable|n'existe pas|page non trouvée|does not exist)(\b|$)/i;
const cache = new Map();

function decode(s) {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/\s+/g, ' ').trim();
}

/** Renvoie { ok, status, url, title, reason }. */
export async function checkUrl(url, opts = {}) {
  if (cache.has(url)) return cache.get(url);
  let r = await checkOnce(url, BOT_UA, opts);
  // Limite de débit ou coupure passagère : un second essai poli après une courte pause.
  if (r.status === 429 || r.status === 0 || r.status >= 500) { await new Promise(res => setTimeout(res, 3000)); r = await checkOnce(url, BOT_UA, opts); }
  cache.set(url, r);
  return r;
}

async function checkOnce(url, UA, { fetchImpl = fetch, timeoutMs = 20000 } = {}) {
  let r;
  try {
    if (!/^https:\/\//.test(url)) throw Object.assign(new Error('adresse non https'), { status: 0 });
    const res = await fetchImpl(url, {
      redirect: 'follow',
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8', 'Accept-Language': 'fr,en;q=0.8' },
      signal: AbortSignal.timeout(timeoutMs)
    });
    let title = '';
    const type = res.headers.get('content-type') || '';
    if (res.status === 200 && /html/i.test(type)) {
      // On ne lit que le début de la page, assez pour trouver le <title>.
      const reader = res.body.getReader(); let html = ''; const dec = new TextDecoder();
      while (html.length < 200000) { const { done, value } = await reader.read(); if (done) break; html += dec.decode(value, { stream: true }); if (/<\/title>/i.test(html)) break; }
      reader.cancel().catch(() => {});
      const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      title = m ? decode(m[1]).slice(0, 200) : '';
    } else { res.body?.cancel().catch(() => {}); if (/pdf/i.test(type)) title = '(document PDF)'; }
    const soft = title && SOFT_404.test(title);
    const challenge = !!title && CHALLENGE.test(title);
    r = { ok: res.status === 200 && !soft && !challenge, challenge, status: res.status, url: res.url || url, title, reason: res.status !== 200 ? `HTTP ${res.status}` : soft ? 'page « introuvable »' : challenge ? 'page anti-robot, lien non vérifiable' : '' };
  } catch (e) {
    r = { ok: false, status: 0, url, title: '', reason: e.name === 'TimeoutError' ? 'délai dépassé' : (e.message || 'erreur réseau').slice(0, 100) };
  }
  return r;
}

/** Vérifie toutes les sources d'une carte. Renvoie { valid: [[titre,url]…], report: [...] }. */
export async function checkSources(src, opts) {
  const report = await Promise.all(src.map(async ([t, u]) => ({ t, u, ...(await checkUrl(u, opts)) })));
  return { valid: report.filter(x => x.ok).map(x => [x.t, x.u]), report };
}
