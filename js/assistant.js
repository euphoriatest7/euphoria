/* EuphorIA — assistant vocal de l'agent réseaux sociaux (V3)
   ------------------------------------------------------------------
   L'agence dit (ou écrit) ce qu'elle veut publier ; l'IA en retire une « demande » (type, avant / après, bien, description…)
   et le site avance tout seul dans les parcours existants : il répond aux questions déjà réglées et pose les autres.

   Le site envoie : { action: 'assistant', audio?: { base64, type }, texte?, demande, historique, contexte }
   n8n répond     : { transcription, reponse, commande, demande, consigne, programmeLe, reseaux }
     commande = 'aucune' | 'envoyer' | 'modifier' | 'publier' | 'programmer' | 'rejeter' | 'recommencer' | 'arreter'

   Publier, programmer et rejeter demandent toujours un clic : une phrase mal comprise ne doit rien publier. */
import { microPossible, raisonMicro, preparer, ecouter, arreterEcoute, dire, seTaire } from './voix.js';

const TYPES = ['presentation', 'photos', 'sondage', 'video', 'avis', 'evenement'];
const BANNIERES = ['Nouveau', 'Nouveau (sans prix)', 'Vendu', 'Sans bannière'];
const COMMANDES = ['envoyer', 'modifier', 'publier', 'programmer', 'rejeter', 'recommencer', 'arreter'];

/* Réponse à une question à boutons : on la reconnaît d'après les mots prononcés, dans l'ordre (le premier motif trouvé gagne).
   Sans mot reconnu, on redemande : mieux vaut reposer la question que deviner (« Le 7 septembre » n'est pas « laisser tel quel »). */
const NON = /\b(non|sans|aucune?|rien|pas de|pas d'|tel(le)?s? quel(le)?s?|laiss\w*|comme (ca|elles?|il|c'est)|vides?)\b/;
const MOTS = {
    photos_format: [[false, NON], [false, /\b(seule|retouch\w*|juste la photo|normale?)\b/], [true, /avant\W{0,4}apres|montage|compar\w*/]],
    video_source: [['photo', /\b(photos?|images?)\b/], ['raccourcir', /raccourc\w*|\bcouper\b|\bcourte?\b|montage|existante|\bvideos?\b/]],
    video_duree: [[15, /\b15\b|quinze/], [30, /\b30\b|trente|demi/], [60, /\b60\b|soixante|\b(une|1) minute/]],
    video_effet: [[false, NON], [true, /avant\W{0,4}apres|\boui\b|\beffet\b|\bavec\b/]],
    presentation_banniere: [['Nouveau (sans prix)', /(sans|pas de|aucun) (le )?(prix|montant)/], ['Sans bannière', /(sans|pas de|aucune) (de )?banniere|\baucune\b|\brien\b/],
        ['Vendu', /\bvendue?s?\b/], ['Nouveau', /\bnouv(eau|elle|elles|eaux)\b|\ba vendre\b/]],
    presentation_meubles: [[false, /pas de meubles?|sans meubles?/], [false, NON], [true, /meubl\w*|staging|\bajout\w*|\boui\b|amenag\w*/]]
};
const sansAccents = t => ' ' + String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’`]/g, '\'') + ' ';
/** Valeur reconnue pour l'étape, ou null. */
function reponseDite(etape, texte) {
    const t = sansAccents(texte);
    const trouve = (MOTS[etape] || []).find(([, re]) => re.test(t));
    return trouve ? trouve[0] : null;
}
/** Étapes dont la réponse peut venir de la demande : information utilisée, et texte attendu par n8n pour chaque valeur. */
const ETAPES = {
    photos_format: { info: 'avantApres', reponses: [[true, 'Avant / Après'], [false, 'Laisser tel quel']], question: 'Voulez-vous un montage avant après, ou la photo telle quelle ?' },
    video_source: { info: 'sourceVideo', reponses: [['raccourcir', 'Raccourcir'], ['photo', 'Photo']], question: 'Voulez-vous raccourcir une vidéo, ou en créer une à partir d\'une photo ?' },
    video_duree: { info: 'duree', reponses: [[15, '15'], [30, '30'], [60, '60']], question: 'Quelle durée : 15, 30 ou 60 secondes ?' },
    video_effet: { info: 'avantApres', reponses: [[true, 'Avant / Après'], [false, 'Sans']], question: 'Voulez-vous un effet avant après ?' },
    presentation_banniere: { info: 'banniere', reponses: BANNIERES.map(b => [b, b]), question: 'Quelle bannière : nouveau, nouveau sans prix, vendu, ou sans bannière ?' },
    presentation_meubles: { info: 'meubles', reponses: [[true, 'Ajouter des meubles'], [false, 'Laisser tel quel']], question: 'Faut-il ajouter des meubles sur les photos, ou les laisser telles quelles ?' }
};
/** Étapes où il faut un fichier : ce qu'on demande avec. */
const DESCRIPTIONS = {
    presentation_photos: 'Décrivez le bien : le type, la commune, la surface, les chambres, le PEB, le prix…',
    sondage_photo: 'Quel est le prix du bien ? Vous pouvez ajouter la commune et la surface.',
    avis_photo: 'Donnez-moi le nom des clients et leur commune.',
    video_lien: 'Avez-vous des instructions pour le montage ? Sinon, dites « envoie ».',
    defaut: 'Que voulez-vous que je fasse avec cette photo ? Sinon, dites « envoie ».'
};

const un = (liste, v) => liste.includes(v) ? v : null;
const vraiFaux = v => v === true || v === false ? v : null;
const phrase = (v, max) => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
/** Classe énergétique : la reconnaissance vocale écrit souvent « PEBA », « P.E.B. b », « PEB-C », « PEB A plus »…
    → toujours « PEB A », « PEB B », « PEB A+ » (lettre de A à G, en majuscule, après une espace). */
const RE_PEB = /\b(?:p\s?\.?\s?e\s?\.?\s?b\s?\.?|p[eé]b[eé])\s*[:\-–]?\s*(?:classe\s+)?([a-g])\s*(\+{1,2}|plus(?:\s?plus)?)?(?![\p{L}\d])/giu;
export function corrigerPeb(t) {
    if (typeof t !== 'string') return t;
    return t.replace(RE_PEB, (m, l, plus, i, tout) => {
        // « le PEB a été refait » : ici « a » est le verbe avoir, pas la classe A
        if (l === 'a' && !plus && /^\s+(été|ete|eu|un|une|des|du|le|la|les|bien|déjà|deja|toujours|jamais|pas|besoin|lieu|fait)(?![\p{L}])/iu.test(tout.slice(i + m.length))) return m;
        return 'PEB ' + l.toUpperCase() + (plus ? (/plus\s?plus|\+\+/i.test(plus) ? '++' : '+') : '');
    });
}

/** Noms de marque mal écrits par la reconnaissance vocale : « Centurie », « Sentury », « Centuries vingt et un »… → « Century 21 ». */
const RE_CENTURY = /\b[cs][eaé]n[tc]u?r(?:y|ys|ie|ies|i|is)(?:\s*(?:21|vingt[\s-]+et[\s-]+un))?(?![\p{L}\d])/giu;
export function corrigerNoms(t) {
    return typeof t === 'string' ? t.replace(RE_CENTURY, 'Century 21') : t;
}
/** Toutes les corrections de ce qui a été entendu. */
const corriger = t => corrigerPeb(corrigerNoms(t));

/** Ne garde de la réponse de l'IA que des valeurs connues. */
function assainir(d, clesEvenements) {
    d = d && typeof d === 'object' ? d : {};
    return {
        type: un(TYPES, d.type), avantApres: vraiFaux(d.avantApres), sourceVideo: un(['raccourcir', 'photo'], d.sourceVideo),
        duree: un([15, 30, 60], Number(d.duree)), banniere: un(BANNIERES, d.banniere), meubles: vraiFaux(d.meubles),
        evenement: un(clesEvenements, d.evenement), format: un(['photo', 'video'], d.format), description: phrase(d.description, 5000)
    };
}
/* Type de publication : on se fie d'abord aux mots prononcés. L'IA a tendance à garder le type précédent. */
const CHIFFRES = ['zero', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf'];
/** Minuscules, sans accents, sans ce qui est nié (« pas une photo »), chiffres dictés un par un remis en chiffres. */
function simplifier(texte) {
    return String(texte || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’`]/g, '\'')
        .replace(/\bpas (?:de |d'|une? |la |le |les |ma |mon )*[a-z]+/g, ' ')
        .replace(new RegExp('\\b(p|pe|bien|numero|' + CHIFFRES.join('|') + ')((?:[\\s.-]+(?:' + CHIFFRES.join('|') + '|\\d)\\b)+)', 'g'),
            (_, debut, suite) => (CHIFFRES.includes(debut) ? CHIFFRES.indexOf(debut) : debut) + suite.replace(/[a-z]+/g, m => CHIFFRES.indexOf(m)));
}
/** Corrige le type renvoyé par l'IA d'après la phrase. enCours = parcours déjà lancé (ou null). Renvoie null s'il n'y a rien à corriger. */
function typeDit(s, enCours) {
    if (/\b(sondage|quiz)\b|devine\w* le prix/.test(s)) return 'sondage';
    if (/felicitation|temoignage|\bavis\b/.test(s) && !/\b(mon|votre|ton|d') ?avis\b|changer? d'avis/.test(s)) return 'avis';
    const video = s.search(/\b(videos?|reels?|clip)\b/), pres = s.search(/\bpresentations?\b/);
    if (pres >= 0 && (video < 0 || pres < video)) return 'presentation';
    if (video >= 0) return 'video';
    // « photo » revient souvent dans les descriptions : le mot ne compte que pour commencer.
    if (!enCours && /\b(photos?|images?)\b|avant\W{0,4}apres/.test(s)) return 'photos';
    return null;
}
/** Événement cité dans la phrase (« pour Noël », « le nouvel an »…) : sa clé, ou null. Le nom le plus long gagne (« marché de Noël » avant « Noël »). */
const motsSimples = t => ' ' + String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
function evenementDit(s, evenements) {
    const phrase = motsSimples(s);
    let trouve = null, long = 0;
    for (const e of evenements) {
        const noms = [e.nom, String(e.cle || '').replace(/-\d{4}-\d{2}-\d{2}$/, '')].map(motsSimples).filter(n => n.trim().length >= 3);
        for (const n of noms) if (phrase.includes(n) && n.length > long) { trouve = e.cle; long = n.length; }
    }
    return trouve;
}
const NOMS = { presentation: 'la présentation', photos: 'votre photo', video: 'votre vidéo', sondage: 'votre sondage', avis: 'votre avis client' };
/** Complète la demande : une information absente (null) n'efface pas ce qu'on savait déjà. */
function completer(avant, apres) {
    const r = { ...avant };
    Object.entries(apres).forEach(([k, v]) => { if (v !== null) r[k] = v; });
    return r;
}

/** p : fonctions de la page de l'agent (voir js/agent.js). */
export function initAssistant(p) {
    const { $, conv } = p;
    const a = { actif: false, vocal: false, occupe: false, demande: {}, passes: {}, historique: [], piece: null, question: '', tour: 0, rates: 0 };
    let son = true;
    try { son = localStorage.getItem('euphoria-voix') !== '0'; } catch { /* rien */ }

    /* ---------- Affichage ---------- */
    let etatBarre = 'repos';
    function afficherEtat(etat) {
        etatBarre = etat;
        $('vocal-barre').hidden = etat === 'repos';
        $('vocal-barre').dataset.etat = etat;
        $('vocal-texte').textContent = { ecoute: 'J\'écoute… parlez', reflechit: 'Je réfléchis…', parle: 'Euphoria parle…' }[etat] || '';
        $('vocal-fini').hidden = etat !== 'ecoute';
        $('conv-micro').classList.toggle('actif', etat === 'ecoute');
        $('conv-micro').setAttribute('aria-label', etat === 'ecoute' ? 'J\'ai fini de parler' : 'Parler à Euphoria');
        $('conv-micro').title = $('conv-micro').getAttribute('aria-label');
    }
    function afficherSon() {
        $('chat-voix').textContent = son ? '🔊' : '🔇';
        $('chat-voix').setAttribute('aria-pressed', String(son));
        $('chat-voix').title = son ? 'Couper la voix d\'Euphoria' : 'Activer la voix d\'Euphoria';
        $('chat-voix').setAttribute('aria-label', $('chat-voix').title);
    }

    /* ---------- Tour de parole ----------
       « tour » change à chaque nouvelle action : ce qui était en route (écoute, lecture, réponse attendue) est alors abandonné. */
    function interrompre() {
        a.tour++;
        arreterEcoute(false);
        seTaire();
        afficherEtat('repos');
    }
    function quitterVoix() { interrompre(); a.vocal = false; }

    async function parler(texte, { ecoute = true } = {}) {
        const t = ++a.tour;
        a.question = texte;
        if (!a.vocal) { afficherEtat('repos'); return; }
        if (son) { afficherEtat('parle'); await dire(texte); }
        if (t !== a.tour) return;
        if (ecoute) ecouterPuisRepondre(); else afficherEtat('repos');
    }
    /** Bulle + voix. */
    function repondre(texte, options) {
        p.bulle('agent', texte);
        return parler(texte, options);
    }

    async function ecouterPuisRepondre() {
        if (conv.occupe || a.occupe || p.bloque()) return;
        if (document.hidden) return afficherEtat('repos');
        a.actif = a.vocal = true;
        seTaire();
        const t = ++a.tour;
        if (!microPossible()) { a.vocal = false; p.bulle('agent', raisonMicro(), 'err'); p.ouvrirSaisie(); return; }
        afficherEtat('ecoute');
        let enreg = null;
        try {
            enreg = await ecouter({ surNiveau: n => $('vocal-barre').style.setProperty('--niveau', n.toFixed(2)) });
        } catch (e) {
            if (t !== a.tour) return;
            quitterVoix();
            p.bulle('agent', raisonMicro(e), 'err');
            p.log('Micro indisponible : ' + (e.name || e.message) + '.');
            p.ouvrirSaisie();
            return;
        }
        if (t !== a.tour) return;
        if (!enreg) { afficherEtat('repos'); p.toast('Je n\'ai rien entendu : appuyez sur 🎙️ pour reparler.'); return; }
        await demander({ audio: enreg });
    }

    async function demander({ audio, texte }) {
        a.actif = true;
        const t = ++a.tour;
        a.occupe = true;
        // Ce que l'agence a pu corriger à la main dans la description fait foi.
        if (conv.fichierAttendu && !$('conv-input').disabled) a.demande.description = phrase($('conv-input').value, 5000);
        if (texte) p.bulle('moi', texte);
        afficherEtat('reflechit');
        const attente = p.bulle('agent', '', 'typing');
        attente.innerHTML = '<i></i><i></i><i></i>';
        let rep;
        try {
            rep = await p.appeler({ audio: audio ? { base64: audio.base64, type: audio.type } : null, texte: texte || '', demande: a.demande, historique: a.historique.slice(-10), contexte: decrire() });
        } catch (e) {
            if (t !== a.tour) return;
            quitterVoix();
            const injoignable = e instanceof TypeError;   // « Failed to fetch » : aucune réponse lisible du serveur (arrêté, erreur, ou réponse refusée par le navigateur)
            p.bulle('agent', e.code === 'acces-refuse' ? '🔒 ' + e.message + '. Déconnectez-vous puis reconnectez-vous.'
                : injoignable ? 'Je n\'arrive pas à joindre le serveur de l\'agent. Réessayez dans un instant, ou utilisez les boutons.'
                : 'Désolée, je n\'arrive pas à répondre pour le moment. Réessayez, ou utilisez les boutons.', 'err');
            p.log('Assistant : ' + (injoignable ? 'le serveur n8n n\'a pas répondu (' + e.message + ') : workflow non publié, ou erreur dans un nœud « 🎙️ ASSISTANT » (voir Executions dans n8n)' : e.message) + '.', 'err');
            return;
        } finally {
            a.occupe = false;
            attente.remove();
        }
        if (t !== a.tour || conv.occupe) return;         // l'agence a cliqué ailleurs entre-temps
        if (!rep || typeof rep.reponse !== 'string') {
            quitterVoix();
            p.bulle('agent', 'L\'assistant n\'est pas encore activé. Utilisez les boutons en attendant.', 'err');
            p.log('Assistant : n8n n\'a pas renvoyé de réponse (branche « assistant » absente du workflow ?).', 'err');
            return;
        }
        if (rep.erreur) {
            quitterVoix();
            p.bulle('agent', rep.message || 'Je n\'arrive pas à comprendre la voix pour le moment. Écrivez votre demande, ou utilisez les boutons.', 'err');
            p.log('Assistant : ' + rep.erreur + '.', rep.message ? '' : 'err');
            p.ouvrirSaisie();
            return;
        }
        // PEB : « PEBA » → « PEB A » dans ce qui a été entendu et dans ce que l'IA en a tiré
        rep.transcription = corriger(rep.transcription);
        rep.consigne = corriger(rep.consigne);
        rep.reponse = corrigerNoms(rep.reponse);
        if (rep.demande && typeof rep.demande === 'object') ['description', 'consigne', 'precisions'].forEach(k => { rep.demande[k] = corriger(rep.demande[k]); });
        const entendu = corriger(audio ? phrase(rep.transcription, 1500) : texte);
        if (!entendu) {
            if (++a.rates >= 2) { a.rates = 0; return repondre('Je n\'entends pas bien. Appuyez sur le micro quand vous voulez réessayer, ou écrivez votre demande.', { ecoute: false }); }
            return repondre('Je n\'ai pas bien entendu. Pouvez-vous répéter ?');
        }
        a.rates = 0;
        if (audio) p.bulle('moi', '🎙️ ' + entendu);
        p.log('Assistant : « ' + entendu.slice(0, 200) + ' ».');
        a.historique.push({ role: 'user', texte: entendu.slice(0, 600) }, { role: 'assistant', texte: rep.reponse.slice(0, 400) });
        await appliquer(rep, entendu);
    }

    /** Ce que l'IA doit savoir pour comprendre la réponse. */
    function decrire() {
        const ap = conv.etat === 'validation' ? p.apercu() : null;
        return {
            agence: p.agence ? String(p.agence()).slice(0, 80) : '',
            etat: conv.etat || '', question: a.question.slice(0, 400), choix: [...$('conv-choix').querySelectorAll('.chip')].map(b => b.textContent).slice(0, 12),
            fichierAttendu: conv.fichierAttendu || '', fichierJoint: !!conv.piece,
            apercu: ap ? { type: conv.type || '', titre: String(ap.titre || '').slice(0, 200), texte: String(ap.texte || '').slice(0, 1200) } : null,
            evenements: p.evenements().slice(0, 60).map(e => ({ cle: e.cle, nom: e.nom, date: p.dateIso(e.date) }))
        };
    }

    /* ---------- Comprendre la réponse de l'IA ---------- */
    async function appliquer(rep, entendu) {
        let reponse = phrase(rep.reponse, 500) || 'D\'accord.';
        let commande = un(COMMANDES, rep.commande);
        const nouvelle = assainir(rep.demande, p.evenements().map(e => e.cle));
        // Étape avec fichier (photos du bien…) : l'IA ne reprend pas toujours la description dictée
        // (« Villa PEB B, à Tournai, 598 000 €, Century 21 ») → la phrase dite en tient lieu, quel que soit le chemin suivi ensuite.
        // Pas pour « oui », « envoie »… (moins de 4 mots, ou phrase qui commence par un mot d'envoi). Une description déjà là est complétée.
        if (conv.fichierAttendu && !nouvelle.description && String(entendu).trim().split(/\s+/).length >= 4
            && !/^\W*(oui|ok|d'accord|envoie|envoyer|vas-y|c'est bon|non)\b/i.test(entendu)) {
            const dite = String(entendu).trim().replace(/^(et alors|alors|euh|bon|donc)\W+/i, '');
            nouvelle.description = phrase((a.demande.description ? a.demande.description + ' ' : '') + dite, 5000);
        }

        // Les mots prononcés passent avant le type renvoyé par l'IA (un événement reste un événement : « une vidéo pour Noël »).
        const s = simplifier(entendu), enCours = conv.etat ? conv.parcours : null;
        const dit = typeDit(s, enCours), typeIA = nouvelle.type;
        // L'événement cité dans la phrase passe avant ce que l'IA a compris (elle peut renvoyer « photos » pour « une photo pour Noël »).
        const evtDit = evenementDit(entendu, p.evenements());
        if (evtDit) nouvelle.evenement = evtDit;
        // Réponse à « Pour quel événement ? » ou « Une photo ou une vidéo ? » : « photo » / « vidéo » est le format, pas un nouveau type.
        const questionEvenement = !enCours && a.demande.type === 'evenement' && /^(Pour quel événement|Une photo ou une vidéo)/.test(a.question);
        const evenement = dit !== 'presentation' && dit !== 'sondage' && dit !== 'avis'
            && (enCours === 'evenement' || questionEvenement || !!evtDit || (!dit && !enCours && /\bevenements?\b/.test(s)) || (typeIA === 'evenement' && a.demande.type !== 'evenement' && !!nouvelle.evenement));
        if (evenement) {
            nouvelle.type = 'evenement';
            if (dit === 'video') nouvelle.format = 'video';
            else if (dit === 'photos') nouvelle.format = 'photo';
        } else if (dit) nouvelle.type = dit;
        const avant = enCours || a.demande.type;
        if (nouvelle.type && nouvelle.type !== avant) {
            // Nouveau type : les réponses données pour l'ancien ne comptent plus, sauf si elles viennent d'être redites.
            if (avant) {
                if (!/avant\W{0,4}apres/.test(s)) nouvelle.avantApres = null;
                if (nouvelle.description === a.demande.description) nouvelle.description = null;
                ['avantApres', 'description'].forEach(k => { delete a.demande[k]; });
            }
            if (nouvelle.type === 'video' && !nouvelle.sourceVideo && /\b(photos?|images?)\b/.test(s)) nouvelle.sourceVideo = 'photo';
            if (nouvelle.type !== typeIA && NOMS[nouvelle.type]) reponse = 'D\'accord, je prépare ' + NOMS[nouvelle.type] + '.';
        }
        p.log('Compris : ' + (nouvelle.type || 'type inconnu') + (typeIA !== nouvelle.type ? ' (l\'IA proposait : ' + (typeIA || 'rien') + ')' : '') + '.');
        // Devant un aperçu, demander clairement autre chose revient à recommencer.
        if (conv.etat === 'validation' && commande !== 'modifier' && dit && dit !== enCours && !evenement) commande = 'recommencer';

        if (commande === 'arreter') { quitterVoix(); p.bulle('agent', reponse); return; }
        if (commande === 'recommencer') {
            a.demande = nouvelle;
            a.piece = conv.piece;
            return lancer(reponse);
        }
        if (conv.etat === 'validation' && p.apercu()) return surApercu(commande, rep, reponse);
        if (!conv.etat) {
            a.demande = completer(a.demande, nouvelle);
            return lancer(reponse);
        }

        // Un parcours est en cours : l'agence change d'avis sur un point déjà réglé → on repart avec la demande corrigée.
        // Une réponse déjà donnée ne change que si l'agence le dit vraiment (l'IA peut deviner une bannière d'après un prix dicté).
        const change = (nouvelle.type && nouvelle.type !== conv.parcours)
            || Object.entries(a.passes).some(([etape, valeur]) => { const v = nouvelle[ETAPES[etape].info]; return v !== null && v !== valeur && reponseDite(etape, entendu) === v; })
            || (conv.parcours === 'evenement' && ((nouvelle.evenement && nouvelle.evenement !== conv.donnees.evenement) || (nouvelle.format && nouvelle.format !== conv.donnees.format)));
        a.demande = completer({ ...a.demande, type: a.demande.type || conv.parcours }, nouvelle);
        if (change) { a.piece = conv.piece; return lancer(reponse); }

        if (conv.fichierAttendu) {
            p.remplirSaisie(a.demande.description || '');
            if (commande === 'envoyer' && conv.piece) return envoyerFichier();
            return demanderFichier();
        }
        // Dernière question d'une présentation : la phrase dite est la précision (ou « non merci »).
        if (conv.etat === 'presentation_precisions') return p.envoyer(NON.test(sansAccents(entendu)) && String(entendu).trim().split(/\s+/).length <= 4 ? 'Non merci' : String(entendu).trim().slice(0, 5000));
        const e = ETAPES[conv.etat];
        if (e) {
            // La réponse à la question posée vient des mots prononcés, pas d'une supposition de l'IA.
            const v = reponseDite(conv.etat, entendu);
            a.demande[e.info] = v;
            if (connue(v)) return apresEtape();
            p.log('Réponse non reconnue à l\'étape « ' + conv.etat + ' » : « ' + String(entendu).slice(0, 120) + ' » (l\'IA proposait : ' + JSON.stringify(nouvelle[e.info]) + ').');
            return repondre('Je n\'ai pas bien compris. ' + e.question);
        }
        return repondre(reponse);
    }
    const connue = v => v !== null && v !== undefined;

    function surApercu(commande, rep, reponse) {
        const consigne = phrase(rep.consigne, 5000);
        if (commande === 'modifier' && consigne) {
            conv.prog = false;
            conv.modif = true;
            return p.envoyer(consigne);
        }
        if (commande === 'programmer') {
            p.choisirCibles(Array.isArray(rep.reseaux) ? rep.reseaux : []);
            const d = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(rep.programmeLe || '') ? new Date(rep.programmeLe.slice(0, 16)) : null;
            if (!d || isNaN(d)) { p.demanderDate(); return parler('Quel jour et à quelle heure faut-il publier ?'); }
            if (d < new Date(Date.now() + 15 * 60000)) { p.demanderDate(); return repondre('Cette date est passée ou trop proche. Quel jour et à quelle heure faut-il publier ?'); }
            conv.prog = false;
            p.saisie(false);
            const quand = p.dateLisible(d.toISOString()), ou = p.ciblesLisibles();
            p.afficherChoix([
                { label: '🕒 Programmer : ' + quand, action: () => { p.bulle('moi', '🕒 ' + quand); p.programmerPour(d); } },
                { label: '📅 Autre date', action: () => { p.demanderDate(); parler('Quel jour et à quelle heure faut-il publier ?'); } },
                { label: '↩️ Retour', action: p.retourApercu }
            ]);
            return repondre('Je programme la publication pour le ' + quand + (ou ? ', sur ' + ou : '') + '. Cliquez sur le bouton pour confirmer.', { ecoute: false });
        }
        if (commande === 'publier' || commande === 'rejeter') {
            if (commande === 'publier') p.choisirCibles(Array.isArray(rep.reseaux) ? rep.reseaux : []);
            conv.modif = conv.prog = false;
            p.saisie(false);
            p.choixApercu();
            const ou = p.ciblesLisibles();
            return repondre(commande === 'publier'
                ? 'Tout est prêt' + (ou ? ' pour ' + ou : '') + '. Cliquez sur « Publier maintenant » pour confirmer.'
                : 'Cliquez sur « Rejeter » pour confirmer.', { ecoute: false });
        }
        return repondre(reponse);
    }

    /* ---------- Avancer dans les parcours ---------- */
    async function lancer(reponse) {
        const d = a.demande;
        a.passes = {};
        if (conv.etat) p.quitterParcours();
        if (!d.type) return repondre(reponse || 'Que voulez-vous publier ?');
        if (d.type === 'evenement') {
            if (!d.evenement) {
                p.afficherChoix(p.evenements().slice(0, 4).map(e => ({ label: e.icone + ' ' + e.nom, action: () => { d.evenement = e.cle; p.bulle('moi', e.icone + ' ' + e.nom); lancer(); } })));
                return repondre('Pour quel événement ?');
            }
            if (!d.format) {
                p.afficherChoix([['photo', '📸 Photo'], ['video', '🎬 Vidéo']].map(([f, label]) => ({ label, action: () => { d.format = f; p.bulle('moi', label); lancer(); } })));
                return repondre('Une photo ou une vidéo ?');
            }
        }
        const action = d.type === 'evenement' ? p.actionEvenement(d.evenement, d.format) : p.actionParcours(d.type);
        if (!action) { a.demande = {}; return repondre('Je ne peux pas encore faire ce type de publication. Que voulez-vous publier ?'); }
        if (reponse) p.bulle('agent', reponse);
        afficherEtat('repos');
        return p.lancerAction(action, true);
    }

    /** Réponse donnée à une étape, par un clic ou par l'assistant : on la retient. */
    function noter(etape, texte) {
        const e = ETAPES[etape];
        if (!a.actif || !e) return;
        const trouve = e.reponses.find(r => r[1] === texte);
        if (trouve) a.demande[e.info] = a.passes[etape] = trouve[0];
    }

    /** Appelée quand l'agent a répondu : on enchaîne si on connaît déjà la suite, sinon on pose la question.
        longue = une création vient de se terminer : on ne rouvre pas le micro sans que l'agence le demande. */
    async function apresEtape(longue, messages) {
        if (!a.actif) return;
        if (!conv.etat) {
            a.demande = {}; a.passes = {}; a.piece = null;
            return parler((messages || []).at(-1) || 'C\'est fait.', { ecoute: false });
        }
        if (conv.etat === 'presentation_precisions')
            return parler('Une précision pour l\'intelligence artificielle ? Le ton du texte, ce qu\'il faut mettre en avant… Sinon, dites « non merci ».');
        const e = ETAPES[conv.etat];
        if (e) {
            const v = a.demande[e.info];
            if (connue(v) && !(conv.etat in a.passes)) {
                const r = e.reponses.find(x => x[0] === v);
                if (r) return p.envoyer(r[1], e.info === 'duree' ? v + ' secondes' : undefined);
            }
            // Réponse refusée : on l'oublie et on redemande.
            const refusee = conv.etat in a.passes;
            if (refusee) { delete a.passes[conv.etat]; a.demande[e.info] = null; }
            return parler(refusee && (messages || []).length ? messages.at(-1) : e.question);
        }
        if (conv.fichierAttendu) {
            if (a.piece && (conv.fichierAttendu === 'media' || !!a.piece.video === (conv.fichierAttendu === 'video'))) p.remettrePiece(a.piece);
            a.piece = null;
            p.remplirSaisie(a.demande.description || '');
            return demanderFichier();
        }
        if (conv.etat === 'validation') {
            return longue
                ? parler('Votre publication est prête. Vérifiez-la. Pour la modifier ou la programmer, appuyez sur le micro et dites-le-moi.', { ecoute: false })
                : parler('Votre publication est prête. Vérifiez-la, puis dites-moi si vous voulez la modifier, la programmer ou la publier.');
        }
        return parler((messages || []).at(-1) || 'Je vous écoute.');
    }

    function demanderFichier() {
        const video = conv.fichierAttendu === 'video', bien = conv.fichierAttendu === 'images', media = conv.fichierAttendu === 'media';
        const d = a.demande.description;
        const n = conv.piece && conv.piece.photos ? conv.piece.photos.length : 0;
        if (!conv.piece || (bien && n < 4)) {
            p.ajouterChoix({ label: video ? '📎 Choisir la vidéo' : media ? '📎 Choisir la photo ou la vidéo' : bien ? '📎 Choisir les photos' : '📎 Choisir la photo', action: p.choisirFichier });
            return repondre((d ? 'C\'est noté : « ' + d + ' ». ' : '')
                + (bien ? (n ? 'Il me faut au moins 4 photos, vous en avez ' + n + '. Ajoutez-en' : 'Ajoutez de 4 à 10 photos du bien') : 'Ajoutez ' + (video ? 'votre vidéo' : media ? 'votre photo ou votre vidéo' : 'votre photo')) + ' avec le bouton 📎.', { ecoute: false });
        }
        if (!d) return repondre(DESCRIPTIONS[conv.etat] || DESCRIPTIONS.defaut);
        p.ajouterChoix({ label: '✓ Envoyer', action: envoyerFichier });
        return repondre('J\'ai noté : « ' + d + ' ». Je l\'envoie ? Dites oui, ou corrigez-moi.');
    }
    function envoyerFichier() {
        // Le champ peut être resté vide (désactivé pendant la réponse) : la description retenue par l'assistant sert alors de texte.
        const texte = $('conv-input').value.trim() || a.demande.description || '';
        p.viderSaisie();
        return p.envoyer(texte);
    }

    /* ---------- Boutons ---------- */
    function commencer() {
        if (conv.occupe || p.bloque()) return;
        preparer();
        p.ouvrirChat();
        if (conv.etat || a.historique.length) return ecouterPuisRepondre();
        a.actif = a.vocal = true;
        repondre('Bonjour ! Que voulez-vous publier ? Une présentation de bien, une photo, une vidéo, un sondage ou un avis client ?');
    }
    $('vocal-lancer').hidden = false;
    $('conv-micro').hidden = false;
    $('chat-voix').hidden = false;
    afficherSon();
    $('vocal-lancer').addEventListener('click', commencer);
    $('conv-micro').addEventListener('click', () => {
        if (etatBarre === 'ecoute') return arreterEcoute(true);
        if (conv.occupe || a.occupe) return p.toast('Un instant, je termine.');
        commencer();
    });
    $('vocal-fini').addEventListener('click', () => arreterEcoute(true));
    $('vocal-stop').addEventListener('click', quitterVoix);
    $('chat-voix').addEventListener('click', () => {
        son = !son;
        try { localStorage.setItem('euphoria-voix', son ? '1' : '0'); } catch { /* rien */ }
        afficherSon();
        if (!son) seTaire();
    });
    // Page cachée ou quittée : le micro ne reste jamais ouvert. (Sur mobile, choisir une photo cache la page : on reprend ensuite.)
    document.addEventListener('visibilitychange', () => { if (document.hidden && etatBarre !== 'reflechit') interrompre(); });
    window.addEventListener('pagehide', quitterVoix);

    return {
        ecrire: texte => demander({ texte }),
        interrompre, quitterVoix, noter, apresEtape,
        enAttente: () => a.occupe,
        apresFichier: () => { if (a.actif && conv.piece) { a.demande.description = phrase($('conv-input').value, 5000); demanderFichier(); } },
        echec: () => { if (a.actif) quitterVoix(); },
        oublier: () => { interrompre(); Object.assign(a, { actif: false, vocal: false, demande: {}, passes: {}, historique: [], piece: null, question: '', rates: 0 }); }
    };
}
