// Consignes données aux IA. Les règles d'objectivité sont partagées par la génération et la relecture.

export const RULES = `RÈGLES D'OBJECTIVITÉ (obligatoires) :
1. Contenu factuel, sans prisme politique. Sépare clairement faits établis, interprétations et débats.
2. Sujets controversés (géopolitique, économie, société) : présente la position de chaque acteur avec ses propres arguments, sans trancher, sans adjectifs qui jugent. Ces sujets utilisent obligatoirement le format "faits-positions-debats".
3. Chaque carte cite au moins une source réelle et vérifiable (institution, publication scientifique, encyclopédie, organisme officiel). N'invente JAMAIS d'URL : ne cite qu'une adresse dont tu es certain qu'elle existe (page d'accueil d'une institution, article Wikipédia au titre exact, page officielle stable). En cas de doute, préfère une page plus générale mais certaine.
4. Pas d'actualité brûlante : uniquement des sujets stables ou des mécanismes durables.
5. Astrologie : présentée comme une tradition culturelle et historique, en précisant qu'elle n'est pas validée scientifiquement.
6. Chiffres : toujours avec leur source et leur date, et la mention « estimation » quand c'en est une.
7. N'écris une date précise (jour, mois) ou un chiffre précis que si tu en es certain ; sinon reste plus général (« en 2021 », « environ »).
8. Si un résultat scientifique est discuté par d'autres chercheurs, dis-le clairement : ne le présente pas comme un fait établi.`;

export const STYLE = `STYLE :
- Public : un adulte curieux, sans connaissances particulières. Une seule idée principale par carte, facile à retenir.
- Français clair, phrases courtes, sans jargon (ou jargon expliqué avec des mots simples). Tutoiement, comme dans les exemples.
- Niveau "debutant" le plus souvent ; "intermediaire" de temps en temps ; "avance" jamais. Pas de formule ni de calcul compliqué.
- Une carte se lit en 2 à 3 minutes.
- Le quiz : 1 à 3 questions, une seule bonne réponse sans ambiguïté, des mauvaises réponses plausibles, une explication courte.`;

const FORMAT_HELP = {
  'lecon': 'Leçon : hook, core (3 à 5 phrases), ex, deep.',
  'vrai-faux': 'Vrai ou faux : le titre est une affirmation ; verdict "VRAI" ou "FAUX" ; hook, core, ex, deep.',
  'comparaison': 'Comparaison de 2 (ou 3) notions souvent confondues : cmp = [["Notion", "définition"], …], plus hook, core, ex, deep.',
  'serie': 'Épisode d\'une série : series = { id, name, ep, total } ; hook, core, ex, deep.',
  'chiffre': 'Chiffre du jour : big = le chiffre court (ex. "≈ 8,7 millions"), guess = une question « à deviner » posée AVANT la lecture, avec 3 ou 4 ordres de grandeur nettement différents dont le bon ; le titre ne doit pas donner la réponse ; hook avec la source et la date, core, ex, deep.',
  'faits-positions-debats': 'Faits · positions · débats : facts (faits établis), who = [["Acteur", "sa position et ses arguments"], …], debate (points de désaccord), hook. core est facultatif.',
  'enigme': 'Énigme : hook (une phrase de mise en situation), riddle (énoncé complet, sans ambiguïté), hint (un indice qui met sur la voie sans donner la réponse), quiz = UNE seule question avec 3 ou 4 réponses possibles (dont l\'erreur la plus tentante), core (la solution expliquée pas à pas, 2 à 5 phrases), deep (l\'idée ou le piège de raisonnement à retenir). Pas de champ ex.'
};

export const SCHEMA = `SCHÉMA JSON d'une carte :
{
  "id": "slug-unique-en-minuscules",
  "cat": "<identifiant de catégorie>",
  "fmt": "lecon | vrai-faux | comparaison | serie | chiffre | faits-positions-debats | enigme",
  "title": "Titre accrocheur",
  "min": 2,
  "level": "debutant | intermediaire | avance",
  "keywords": ["3 à 6 mots-clés"],
  "hook": "Accroche : une question ou un fait surprenant.",
  "core": ["3 à 5 phrases simples, sans jargon."],
  "ex": "Un exemple concret.",
  "deep": "Une nuance ou un détail pour aller plus loin.",
  "verdict": "VRAI | FAUX (vrai-faux uniquement)",
  "cmp": [["Notion A", "Définition"], ["Notion B", "Définition"]],
  "big": "le chiffre (chiffre uniquement)",
  "guess": { "q": "Question à deviner ?", "o": ["petit", "moyen", "grand"], "a": 1 },
  "riddle": "Énoncé (enigme uniquement)",
  "hint": "Indice (enigme uniquement)",
  "facts": ["faits établis (faits-positions-debats)"],
  "who": [["Acteur", "Sa position et ses arguments"]],
  "debate": ["Points de désaccord"],
  "series": { "id": "slug-serie", "name": "Nom de la série", "ep": 1, "total": 5 },
  "quiz": [{ "q": "Question ?", "o": ["A", "B", "C"], "a": 1, "w": "Explication." }],
  "src": [["Titre de la source", "https://…"]]
}
Les champs propres à un format sont absents des autres formats. "a" est l'index (à partir de 0) de la bonne réponse dans "o".
FORMATS :
${Object.values(FORMAT_HELP).map(s => '- ' + s).join('\n')}`;

const sys = content => ({ role: 'system', content });
const user = content => ({ role: 'user', content });

/** Choix des sujets pour une catégorie. */
export function topicsPrompt({ cat, count, existingTitles, openSeries, forceFmt }) {
  return [
    sys(`Tu es rédacteur en chef d'une app française de micro-leçons de culture générale. Tu proposes des sujets nouveaux, variés, intéressants pour un adulte curieux sans connaissances particulières.
Les sujets doivent rester ABORDABLES : faciles à comprendre en 2 minutes, liés si possible à la vie de tous les jours ou à une question que tout le monde se pose. Évite les sujets pointus, techniques ou réservés aux spécialistes.\n\n${RULES}`),
    user(`Catégorie : ${cat.name} (identifiant "${cat.id}").
Propose ${count} sujet(s) NOUVEAU(X), différents de tous les titres déjà publiés ci-dessous (ni le même sujet, ni un angle trop proche).
Varie les formats : ${forceFmt ? `ici, le format est obligatoirement "${forceFmt}" (sauf pour continuer une série existante).` : 'lecon, vrai-faux, comparaison, chiffre, serie (série en plusieurs épisodes sur un même thème), faits-positions-debats (obligatoire si le sujet est controversé).'}
${forceFmt === 'enigme' ? "Une énigme est un problème de logique ou de raisonnement CLASSIQUE et documenté (avec une page de référence), à solution unique et vérifiable, faisable de tête en une ou deux minutes. Jamais de devinette à jeu de mots, jamais de calcul long, jamais une énigme dont tu n'es pas certain de la solution. Donne un titre qui ne révèle pas la solution.\n" : ''}${openSeries.length ? `Séries en cours dans cette catégorie (tu peux proposer l'épisode suivant) :\n${openSeries.map(s => `- id "${s.id}", "${s.name}", prochain épisode ${s.next}/${s.total} ; déjà publiés : ${s.titles.join(' ; ')}`).join('\n')}\n` : ''}
Titres déjà publiés dans cette catégorie :
${existingTitles.length ? existingTitles.map(t => '- ' + t).join('\n') : '(aucun)'}

Réponds uniquement en JSON : { "topics": [ { "title": "…", "fmt": "…", "angle": "ce que la carte doit expliquer, en une phrase", "keywords": ["…"], "series": { "id": "…", "name": "…", "ep": 1, "total": 4 } } ] }
("series" seulement pour le format serie.)`)
  ];
}

/** Plan d'une mini-série commandée depuis une carte (« Creuser ce sujet »). */
export function digPrompt({ card, cat }) {
  const { title, hook, core, facts, deep, riddle } = card;
  return [
    sys(`Tu es rédacteur en chef d'une app française de micro-leçons. Le lecteur a aimé une carte et veut creuser son sujet. Tu réponds uniquement en JSON.\n\n${RULES}`),
    user(`Catégorie : ${cat.name}. Carte de départ :
${JSON.stringify({ title, hook, riddle, core, facts, deep }, null, 1)}

Prépare une mini-série de 5 épisodes qui va PLUS LOIN que cette carte, sans la répéter :
- une vraie progression : chaque épisode s'appuie sur le précédent ;
- chaque épisode porte sur une seule idée, vérifiable dans une source de référence, compréhensible par un adulte curieux ;
- varie les angles : mécanisme, histoire, cas concret, limites ou débats, ce que ça change dans la vie ou dans la façon de raisonner ;
- pas d'actualité brûlante.
Propose aussi 4 livres grand public sur ce sujet, qui existent vraiment, en français ou en espagnol de préférence. N'invente ni titre ni auteur.

Réponds uniquement en JSON : { "name": "nom court de la mini-série (40 caractères maximum)", "episodes": [ { "title": "…", "angle": "ce que l'épisode doit expliquer, en une phrase" } ], "books": [ { "title": "…", "author": "Prénom Nom" } ] }`)
  ];
}

/** Génération d'une carte. examples : cartes existantes servant de modèle. */
export function cardPrompt({ topic, cat, today, examples, feedback, previous }) {
  const msgs = [
    sys(`Tu rédiges des cartes de micro-leçons en français pour une app d'apprentissage. Tu réponds uniquement avec un objet JSON valide.\n\n${RULES}\n\n${STYLE}\n\n${SCHEMA}`),
    user(`Exemples de cartes réussies (ton, longueur, niveau de détail) :\n${examples.map(e => JSON.stringify(e)).join('\n\n')}`),
    user(`Rédige la carte suivante.
Catégorie : "${cat.id}" (${cat.name})
Format : "${topic.fmt}"
Sujet : ${topic.title}
Angle : ${topic.angle || '—'}
${topic.series ? `Série : ${JSON.stringify(topic.series)}` : ''}
${topic.context ? topic.context + '\n' : ''}Date du jour (champ "created") : ${today}
Réponds uniquement avec l'objet JSON de la carte.`)
  ];
  if (feedback) {
    msgs.push({ role: 'assistant', content: JSON.stringify(previous) });
    msgs.push(user(`Un relecteur a demandé des corrections. Corrige la carte en tenant compte de TOUS ces points, puis renvoie la carte complète en JSON :\n${feedback}`));
  }
  return msgs;
}

/** Relecture par un second modèle d'un autre fournisseur. */
export function reviewPrompt({ card, cat, sourcesInfo }) {
  // Les champs techniques (identifiants, codes de niveau, date) ne sont pas montrés : ce n'est pas du texte lu par l'utilisateur.
  const { id, cat: _c, level, created, ...shown } = card;
  card = shown;
  return [
    sys(`Tu es relecteur pour une app française de micro-leçons grand public. Tu vérifies une carte rédigée par une autre IA. Tu réponds uniquement en JSON.\n\n${RULES}\n\n${STYLE}`),
    user(`Catégorie : ${cat.name}. Carte à relire :
${JSON.stringify(card, null, 1)}

Vérification automatique des sources (titre réel de chaque page) :
${sourcesInfo}

Vérifie :
1. Exactitude : chaque fait, date et chiffre est-il correct ? Vérifie particulièrement les dates précises (jour, mois, année) et les noms. Signale toute erreur ou affirmation douteuse, et tout résultat scientifique débattu présenté comme établi.
2. Neutralité : aucun parti pris, aucun adjectif qui juge ; sujet controversé => format faits-positions-debats avec chaque position et ses arguments.
3. Format et simplicité : la carte respecte le format "${card.fmt}" ; un débutant la comprend sans effort.
4. Quiz : une seule bonne réponse, l'index "a" pointe bien sur la bonne réponse, aucune ambiguïté, explication juste.
5. Sources : semblent-elles réelles et en rapport avec le sujet (vu leur titre réel) ? Chiffres datés et sourcés, « estimation » si besoin.
${card.fmt === 'enigme' ? "Énigme : résous-la toi-même entièrement AVANT de regarder la solution proposée. Si ton résultat diffère, si plusieurs réponses sont défendables ou si l'énoncé oublie une condition, le verdict est \"rejeter\".\n" : ''}${card.fmt === 'chiffre' ? 'Question à deviner (guess) : la bonne réponse correspond bien au chiffre "big" et les autres sont nettement fausses.\n' : ''}6. Actualité brûlante interdite ; astrologie présentée comme tradition non validée scientifiquement.

Ne bloque une carte que pour un vrai problème. Les petites imprécisions sont acceptables :
- Une source de référence générale (article Wikipédia, site d'une institution) qui couvre le sujet de la carte suffit. Ne demande pas une source par phrase ni pour chaque chiffre courant et bien établi.
- Un épisode de série qui explique le fonctionnement d'une institution de façon neutre n'a pas besoin du format faits-positions-debats.
- Ne signale pas les questions de style mineures, ni ce qui relève de la mise en forme technique.
- Une simplification volontaire pour rester compréhensible n'est pas une erreur. Un détail approximatif (arrondi, date à quelques mois près, nuance absente) ne justifie pas "corriger".
- Une carte trop compliquée ou trop technique pour un débutant mérite "corriger" (demande de simplifier).

Verdict :
- "ok" : publiable telle quelle. Utilise "ok" s'il ne reste que des détails mineurs.
- "corriger" : un problème réel qui tromperait le lecteur (erreur factuelle nette, jugement de valeur, parti pris, quiz faux ou ambigu, source sans rapport, carte trop compliquée) ; liste précisément quoi changer.
- "rejeter" : seulement si la carte est fausse dans son ensemble, partiale, ou hors sujet.
Dans "problems", ne mets que les problèmes réels qui justifient ton verdict.

Réponds uniquement en JSON : { "verdict": "ok | corriger | rejeter", "problems": ["…"], "fixes": "instructions de correction précises (si corriger)" }`)
  ];
}
