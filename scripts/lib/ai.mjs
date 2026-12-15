// Client IA : appelle des fournisseurs compatibles OpenAI (Gemini, Groq, OpenRouter),
// respecte une pause entre appels et bascule automatiquement sur le suivant en cas de quota (429) ou de panne.
import { sleep, parseJSONLoose } from './util.mjs';

export class NoProviderError extends Error {}

export class AI {
  /**
   * @param cfg   section "ai" de config.json
   * @param opts  { env, fetch, log, fake } — fake : fonction (role, messages, entry) => texte, pour les tests
   */
  constructor(cfg, { env = process.env, fetchImpl = fetch, log = () => {}, fake = null } = {}) {
    this.cfg = cfg; this.env = env; this.fetch = fetchImpl; this.log = log; this.fake = fake;
    this.last = {};        // dernier appel par fournisseur (pour les pauses)
    this.dead = new Set(); // "fournisseur" ou "fournisseur:modèle" hors service pour la nuit
    this.calls = [];       // historique pour le journal
  }
  hasKey(p) { return !!this.fake || !!this.env[this.cfg.providers[p]?.key]; }
  /** Candidats utilisables pour un rôle, en excluant éventuellement une famille de modèles. */
  candidates(role, { excludeFamily } = {}) {
    return (this.cfg[role] || []).filter(m => this.hasKey(m.provider) && !this.dead.has(m.provider) && !this.dead.has(m.provider + ':' + m.model) && m.family !== excludeFamily);
  }
  async pace(p) {
    const wait = (this.last[p] || 0) + (this.fake ? 0 : (this.cfg.providers[p].pauseMs || 0)) - Date.now();
    if (wait > 0) await sleep(wait);
    this.last[p] = Date.now();
  }
  async raw(entry, messages, { json = true, maxTokens = 4000 } = {}) {
    if (this.fake) return this.fake(entry, messages);
    const prov = this.cfg.providers[entry.provider];
    const body = { model: entry.model, messages, temperature: 0.4, max_tokens: maxTokens };
    if (json && !entry.noJsonMode) body.response_format = { type: 'json_object' };
    const res = await this.fetch(prov.base.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + this.env[prov.key], 'HTTP-Referer': 'https://github.com/savoir-app', 'X-Title': 'Savoir' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90000)
    });
    const text = await res.text();
    if (!res.ok) {
      // Certains modèles gratuits refusent le mode JSON : on réessaie sans.
      if (res.status === 400 && body.response_format && /response_format|json/i.test(text)) { entry.noJsonMode = true; return this.raw(entry, messages, { json, maxTokens }); }
      const err = new Error(`HTTP ${res.status} : ${text.slice(0, 300)}`);
      err.status = res.status; err.retryAfter = +res.headers.get('retry-after') || 0;
      throw err;
    }
    const data = JSON.parse(text);
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw Object.assign(new Error('Réponse vide'), { status: 0 });
    return content;
  }
  /**
   * Appelle le premier modèle disponible du rôle et renvoie { data, entry }.
   * Erreurs de quota/panne : on passe au suivant. Si plus aucun : NoProviderError.
   */
  async ask(role, messages, { excludeFamily, maxTokens } = {}) {
    for (;;) {
      const list = this.candidates(role, { excludeFamily });
      if (!list.length) throw new NoProviderError(`Plus aucune IA disponible pour « ${role} »${excludeFamily ? ` (hors famille ${excludeFamily})` : ''}.`);
      const entry = list[0], id = entry.provider + ':' + entry.model;
      let tries = 0;
      for (;;) {
        tries++;
        await this.pace(entry.provider);
        const t0 = Date.now();
        try {
          const text = await this.raw(entry, messages, { maxTokens });
          const data = parseJSONLoose(text);
          this.calls.push({ role, model: id, ok: true, ms: Date.now() - t0 });
          return { data, entry };
        } catch (err) {
          this.calls.push({ role, model: id, ok: false, ms: Date.now() - t0, error: String(err.message).slice(0, 200) });
          const s = err.status;
          if (s === 401 || s === 403 || s === 402) { this.log(`${entry.provider} : clé refusée ou crédit requis (${s}), fournisseur ignoré cette nuit.`); this.dead.add(entry.provider); break; }
          if (s === 404 || (s === 400 && /model/i.test(err.message))) { this.log(`${id} : modèle introuvable, ignoré.`); this.dead.add(id); break; }
          if (s === 429) {
            if (tries === 1 && err.retryAfter && err.retryAfter <= 60) { this.log(`${id} : limite atteinte, nouvel essai dans ${err.retryAfter} s.`); await sleep(err.retryAfter * 1000); continue; }
            this.log(`${id} : quota épuisé, passage au suivant.`); this.dead.add(id); break;
          }
          // Modèle surchargé (503) : c'est passager, on patiente davantage avant de passer au suivant.
          if (s === 503 && tries < 3) { this.log(`${id} : surchargé, nouvel essai dans ${20 * tries} s.`); await sleep(this.fake ? 0 : 20000 * tries); continue; }
          // Panne, délai dépassé ou réponse illisible : un second essai, puis on passe au suivant.
          if (tries < 2) { this.log(`${id} : ${err.message.slice(0, 120)} — nouvel essai.`); await sleep(this.fake ? 0 : 5000); continue; }
          this.log(`${id} : échec répété, passage au suivant.`); this.dead.add(id); break;
        }
      }
    }
  }
}
