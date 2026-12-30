/* EuphorIA — page d'un agent : étapes animées, journal et bouton « Test » (V3) */
import { exigerCompte, deconnecter, jetonId, accesAgent, APERCU, bandeauVue, listerComptes, listerHistorique, ecouterHistorique, enregistrerHistorique, supprimerHistorique as effacerHistorique } from './auth.js';
import { AGENTS } from './agents-config.js';
import { initReseaux, nomReseau } from './reseaux.js';
import { initTraces, tracer } from './traces.js';
import { installerCloche } from './cloche.js';
import { signalerErreur } from './services.js';
import { initAssistant } from './assistant.js';
import { questionLocale, PHOTOS_MIN, PHOTOS_MAX, TEXTE_IMAGE } from './questions.js';

const $ = id => document.getElementById(id);
const wait = ms => new Promise(r => setTimeout(r, ms));
const PAS = 900;          // durée d'affichage de chaque étape (ms)
const DELAI_MAX = 60000;  // abandon si n8n ne répond pas (ms)

const cle = new URLSearchParams(location.search).get('agent');
const agent = AGENTS[cle];
let session = null;
/** Vue admin (lecture seule) : on bloque tout ce qui modifie ou publie pour l'agence. */
function bloque() {
    if (!session || !session.vue) return false;
    toast('Vue admin : lecture seule, rien n\'est envoyé ni modifié.');
    return true;
}
let reseaux = null;          // bloc « Comptes connectés » (agent réseaux sociaux)
let apercuCourant = null;    // aperçu en attente de validation
let enCours = false;
let assistant = null;        // assistant vocal « Parler à Euphoria » (agent.assistantVocal)

/* ---------- Affichage ---------- */
function toast(texte, type) {
    const t = $('toast');
    t.textContent = texte;
    t.className = 'toast show' + (type ? ' ' + type : '');
    clearTimeout(toast.minuteur);
    toast.minuteur = setTimeout(() => t.classList.remove('show'), 3200);
}
function heure() {
    return new Date().toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
function log(texte, type) {
    const aide = $('journal').querySelector('li.muted');
    if (aide) aide.remove();
    const li = document.createElement('li');
    if (type) li.className = type;
    const t = document.createElement('time');
    t.textContent = heure();
    li.append(t, document.createTextNode(texte));
    $('journal').appendChild(li);
    $('journal').scrollTop = $('journal').scrollHeight;
    tracer('Agent : ' + texte, type === 'err' ? 'err' : type === 'ok' ? 'ok' : '');
    // Erreur technique : transmise à l'admin (pas les simples validations refusées)
    if (type === 'err' && !/^Validation bloquée/.test(texte) && session && !session.vue)
        signalerErreur({ agent: cle, etape: conv.parcours || conv.type || '', message: texte, agence: session.compte.agence || '' });
}
function statut(texte, type) {
    const s = $('agent-status');
    s.textContent = texte;
    s.className = 'agent-status' + (type ? ' ' + type : '');
}
function etape(i, etat) {
    const li = $('pipeline').children[i];
    if (li) li.className = 'step ' + etat;
}
function construire() {
    $('pipeline').innerHTML = '';
    agent.etapes.forEach((e, i) => {
        const li = document.createElement('li');
        li.className = 'step';
        li.innerHTML = '<span class="step-icon" aria-hidden="true"></span><span class="step-num"></span><strong></strong><small></small>';
        li.querySelector('.step-icon').textContent = e.icone;
        li.querySelector('.step-num').textContent = 'Étape ' + (i + 1);
        li.querySelector('strong').textContent = e.titre;
        li.querySelector('small').textContent = e.detail;
        $('pipeline').appendChild(li);
    });
}
function reinitialiser() {
    construire();
    $('journal').innerHTML = '';
    $('resultat').hidden = true;
}

/* ---------- Appel de l'agent n8n ---------- */
async function appelerN8n() {
    const simulation = APERCU || !agent.webhookUrl;
    if (simulation) {
        await wait(PAS * (agent.etapes.length - 1));
        return { ok: true, journal: agent.simulation, resultat: agent.resultatSimulation, simulation: true };
    }
    const ctrl = new AbortController();
    const minuteur = setTimeout(() => ctrl.abort(), DELAI_MAX);
    const debut = performance.now();
    log('Message envoyé à l\'agent n8n…');
    try {
        const r = await fetch(agent.webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action: 'test',
                agent: cle,
                agence: session.compte.agence || '',
                email: session.user.email,
                idToken: await jetonId(),
                source: 'espace-euphoria',
                date: new Date().toISOString()
            }),
            signal: ctrl.signal
        });
        if (!r.ok) throw await erreurN8n(r);
        const rep = await r.json();
        log('Réponse reçue de n8n en ' + ((performance.now() - debut) / 1000).toFixed(1).replace('.', ',') + ' s.', 'ok');
        return rep;
    } catch (e) {
        throw new Error(e.name === 'AbortError' ? 'n8n n\'a pas répondu à temps' : e.message);
    } finally {
        clearTimeout(minuteur);
    }
}

async function lancerTest() {
    if (enCours) return;
    enCours = true;
    $('btn-test').disabled = true;
    reinitialiser();
    statut('En cours…', 'run');
    const n = agent.etapes.length;
    log('Test lancé par ' + session.user.email + '.');
    etape(0, 'running');
    await wait(PAS * .6);
    etape(0, 'done');

    // Les étapes avancent pendant que n8n travaille, sans dépasser l'avant-dernière.
    let i = 1;
    let fini = false;
    const appel = appelerN8n().finally(() => { fini = true; });
    while (!fini && i < n - 1) {
        etape(i, 'running');
        await wait(PAS);
        if (fini) break;
        etape(i, 'done');
        i++;
    }
    if (!fini) etape(i, 'running');

    try {
        const rep = await appel;
        if (rep.ok === false) throw new Error(rep.message || 'L\'agent a signalé une erreur');
        for (; i < n; i++) {
            etape(i, 'running');
            await wait(PAS * .5);
            etape(i, 'done');
        }
        (rep.etapes || []).forEach(e => {
            const j = agent.etapes.findIndex(x => x.cle === e.cle);
            log((j >= 0 ? agent.etapes[j].titre + ' : ' : '') + e.message);
        });
        (rep.journal || []).forEach(l => log(l));
        if (rep.resultat) {
            $('resultat').textContent = rep.resultat;
            $('resultat').hidden = false;
        }
        log(rep.simulation ? 'Fin du test (simulation : agent n8n non connecté).' : 'Fin du test.', 'ok');
        statut('Terminé', 'ok');
    } catch (e) {
        etape(Math.min(i, n - 1), 'error');
        log('Erreur : ' + e.message + '.', 'err');
        statut('Échec', 'err');
    }
    $('btn-test').disabled = false;
    enCours = false;
}


/* ---------- Mode conversation (remplace le bot Telegram) ----------
   Le site envoie : { action: 'message', agent, parcours, texte, etat, donnees, sessionId, agence, email, idToken }
   parcours = 'presentation' | 'photos' | 'sondage' | 'video' | 'evenement' (fixé par le bouton cliqué, envoyé à chaque message).
   n8n répond     : { messages: ['…'], choix: ['…' | { label, valeur }], saisie: 'texte d\'aide',
                      etat: 'étape suivante', donnees: { … }, journal: ['…'], fin: true|false }
   « etat » est renvoyé tel quel au message suivant : c'est lui qui dit à n8n où on en est.
   « donnees » est la mémoire de la demande (ex. { bienId: 'p001', banniere: 'Vendu' }) :
   n8n y ajoute ce qu'il veut retenir, le site la lui renvoie à chaque message. */
const conv = { session: null, etat: null, donnees: {}, occupe: false, type: null, parcours: null, modif: false, prog: false, piece: null, fichierAttendu: null, version: 0, depuis: 0 };

function nouvelleSession() {
    return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
}
/* Conversation collée en bas : à chaque message, et aussi quand les boutons apparaissent sous la conversation
   (elle rétrécit d'un coup), quand une image finit de charger ou quand un message d'attente change.
   Si l'agence remonte lire les anciens messages, on la laisse tranquille jusqu'au prochain message. */
let colleEnBas = true;
function basConv() {
    const c = $('conv');
    c.scrollTop = c.scrollHeight;
    colleEnBas = true;
}
function suivreBasConv() {
    const c = $('conv');
    if (!c || suivreBasConv.fait) return;
    suivreBasConv.fait = true;
    c.addEventListener('scroll', () => { colleEnBas = c.scrollHeight - c.scrollTop - c.clientHeight < 60; }, { passive: true });
    const garder = () => { if (colleEnBas) c.scrollTop = c.scrollHeight; };
    if (window.ResizeObserver) new ResizeObserver(garder).observe(c);
    new MutationObserver(garder).observe(c, { childList: true, subtree: true, characterData: true });
    c.addEventListener('load', garder, true);   // images de l'aperçu : leur hauteur arrive après coup
}
/* Bulle Euphoria : ouverture, réduction, messages non lus */
let nonLus = 0;
function ouvrirChat() {
    $('conv-panel').hidden = false;
    $('chat-launcher').setAttribute('aria-expanded', 'true');
    nonLus = 0;
    $('chat-badge').hidden = true;
    basConv();
    if (!$('conv-input').disabled) $('conv-input').focus({ preventScroll: true });
}
/** Montre le bloc « Comptes connectés » : il est derrière la conversation quand elle est agrandie. */
function montrerReseaux() { agrandirChat(false); reseaux.signaler(); }
/** Grande ou petite conversation. En grand, un clic à côté, Échap ou le même bouton la remettent en petit. */
function agrandirChat(grand) {
    const panneau = $('conv-panel'), b = $('chat-agrandir');
    if (panneau.classList.contains('grand') === grand) return;
    panneau.classList.toggle('grand', grand);
    $('chat-fond').hidden = !grand;
    b.setAttribute('aria-pressed', String(grand));
    b.title = grand ? 'Rétrécir' : 'Agrandir';
    b.setAttribute('aria-label', b.title + ' la conversation');
    ajusterSaisie();
    basConv();
}
function reduireChat() {
    agrandirChat(false);
    if (assistant) assistant.quitterVoix();   // conversation fermée : le micro aussi
    $('conv-panel').hidden = true;
    $('chat-launcher').setAttribute('aria-expanded', 'false');
}

/* Fil de la discussion de chaque demande (clé = session), gardé avec l'élément de l'historique (7 jours, comme lui).
   Texte seulement (pas d'images), limité en taille. */
const FIL_MAX = 80, FIL_TEXTE_MAX = 800;
const fils = new Map();
function noterFil(qui, texte, cle = conv.session) {
    texte = String(texte || '').trim();
    if (!cle || !texte) return;
    const fil = fils.get(cle) || [];
    fil.push({ de: qui === 'moi' ? 'moi' : 'agent', texte: texte.slice(0, FIL_TEXTE_MAX), t: new Date().toISOString() });
    fils.set(cle, fil.slice(-FIL_MAX));
    // Brouillon déjà enregistré : on y ajoute les derniers messages (regroupés, une écriture au plus toutes les 2 s).
    clearTimeout(noterFil.minuterie);
    noterFil.minuterie = setTimeout(() => {
        const h = historique.find(x => x.cle === cle);
        if (h && h.statut === 'brouillon' && conv.session === cle && !(session && session.vue)
            && (h.conversation || []).length !== fils.get(cle).length) sauverHistorique({ ...h });
    }, 2000);
}
/** Messages déjà affichés dans la discussion (ex. échangés avec l'assistant avant de lancer la demande). */
function filAffiche() {
    return [...$('conv').querySelectorAll('li.bulle:not(.typing)')].map(li => ({
        de: li.classList.contains('moi') ? 'moi' : 'agent',
        texte: (li.classList.contains('apercu-mini') ? '🖼️ ' : '') + li.innerText.trim().slice(0, FIL_TEXTE_MAX), t: new Date().toISOString()
    })).filter(m => m.texte).slice(-FIL_MAX);
}

function bulle(qui, texte, extra) {
    if (extra !== 'typing' && extra !== 'apercu-mini') noterFil(qui, texte);
    const vide = $('conv').querySelector('.conv-vide');
    if (vide) vide.remove();
    if (qui === 'agent' && extra !== 'typing' && $('conv-panel').hidden) {
        nonLus++;
        $('chat-badge').textContent = nonLus;
        $('chat-badge').hidden = false;
    }
    const li = document.createElement('li');
    li.className = 'bulle ' + qui + (extra ? ' ' + extra : '');
    li.textContent = texte;
    if (qui === 'agent') bulle.dernier = texte;
    $('conv').appendChild(li);
    basConv();
    return li;
}
function saisie(active, aide) {
    $('conv-input').disabled = !active;
    $('conv-form').querySelector('.conv-send').disabled = !active;
    $('conv-joindre').disabled = !active;
    $('conv-input').placeholder = aide || 'Votre réponse…';
    if (active) $('conv-input').focus({ preventScroll: true });
}
function remplirSaisie(texte) {
    const z = $('conv-input');
    if (z.disabled) return;
    z.value = texte;
    ajusterSaisie();
    z.focus({ preventScroll: true });
    z.setSelectionRange(texte.length, texte.length);
}
/** Aucun parcours en cours : on peut écrire directement sa demande à l'assistant. */
function saisieLibre() {
    if (!assistant) return saisie(false);
    $('conv-input').disabled = false;
    $('conv-form').querySelector('.conv-send').disabled = false;
    $('conv-input').placeholder = 'Écrivez ou parlez…';
}
/** La zone de texte grandit avec son contenu (jusqu'à environ 5 lignes). */
function ajusterSaisie() {
    const z = $('conv-input');
    z.style.height = 'auto';
    z.style.height = Math.min(z.scrollHeight + 2, 130) + 'px';
}
function afficherChoix(liste) {
    const box = $('conv-choix');
    box.innerHTML = '';
    (liste || []).forEach(c => {
        const label = typeof c === 'string' ? c : c.label;
        const valeur = typeof c === 'string' ? c : (c.valeur ?? c.label);
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip';
        b.textContent = label;
        b.dataset.valeur = valeur;
        // « remplir » : le bouton préremplit la zone de texte (exemple de description) au lieu d'envoyer.
        b.addEventListener('click', () => c.action ? c.action() : c.remplir ? remplirSaisie(c.remplir) : envoyer(valeur, label));
        box.appendChild(b);
    });
    if (liste && liste.length) basConv();   // nouveaux boutons : on montre le bas de la conversation (dernier message + boutons)
}

async function repondreSimulation(texte, fichier) {
    await wait(500);
    const sc = agent.conversationSimulee || {};
    const f = conv.etat && typeof sc[conv.etat] === 'function' ? sc[conv.etat] : sc[texte];
    const r = typeof f === 'function' ? f(texte, conv.donnees, fichier) : f;
    return r || { messages: ['(Simulation) Cette étape n\'est pas encore prête.'], choix: ['Recommencer'] };
}

async function interrogerN8n(texte, fichier) {
    if (APERCU || !agent.webhookUrl) return repondreSimulation(texte, fichier);
    const ctrl = new AbortController();
    const minuteur = setTimeout(() => ctrl.abort(), DELAI_MAX);
    const debut = performance.now();
    try {
        const r = await fetch(agent.webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action: 'message', agent: cle, parcours: conv.parcours, texte, etat: conv.etat, donnees: conv.donnees, sessionId: conv.session,
                agence: session.compte.agence || '', email: session.user.email,
                idToken: await jetonId(true), source: 'espace-euphoria', date: new Date().toISOString(),
                // Présentation : photos du bien (compressées en JPEG) dans « fichiers ».
                ...(fichier && fichier.photos ? { fichiers: fichier.photos.map(p => ({ nom: p.nom, type: p.type, base64: p.base64, largeur: p.largeur, hauteur: p.hauteur })) }
                // Photo jointe (une seule, compressée en JPEG) : { nom, type, base64 } — absente sinon.
                : fichier ? { fichier: { nom: fichier.nom, type: fichier.type, base64: fichier.base64, ...(fichier.duree ? { duree: Math.round(fichier.duree) } : {}), ...(fichier.largeur ? { largeur: fichier.largeur, hauteur: fichier.hauteur } : {}) } } : {})
            }),
            signal: ctrl.signal
        });
        if (!r.ok) throw await erreurN8n(r);
        const rep = await r.json();
        log('Réponse reçue de n8n en ' + ((performance.now() - debut) / 1000).toFixed(1).replace('.', ',') + ' s.', 'ok');
        return rep;
    } catch (e) {
        throw new Error(e.name === 'AbortError' ? 'n8n n\'a pas répondu à temps' : e.message);
    } finally {
        clearTimeout(minuteur);
    }
}

/** Affiche une réponse de l'agent (réponse directe ou message récupéré par le suivi). */
function traiterReponse(rep, texte) {
    // Tolérance : clé « aperçu » avec cédille, ou aperçu envoyé sous forme de texte JSON.
    let ap = rep.apercu ?? rep['aperçu'];
    if (typeof ap === 'string') { try { ap = JSON.parse(ap); } catch { ap = { texte: ap }; } }
    // Nouvelle version sans « images » / « sondage » / « contenu » (ex. seul le texte a été réécrit) :
    // on garde ceux de la version précédente.
    if (ap && typeof ap === 'object' && apercuCourant) {
        ap = { ...ap };
        ['images', 'video', 'sondage', 'contenu'].forEach(k => { if (ap[k] === undefined && apercuCourant[k] !== undefined) ap[k] = apercuCourant[k]; });
    }
    if (ap && typeof ap === 'object') afficherApercu(ap);
    else if (!rep.attente && !$('apercu-panel').hidden && ['Valider', 'Programmer', 'Annuler'].includes(texte)) {
        if (texte === 'Valider') { statutApercu('Publié ✓', 'ok'); majStatutHistorique('publie'); }
        else if (texte === 'Programmer') { statutApercu('Programmé · ' + dateLisible(conv.donnees.programmeLe), 'ok'); majStatutHistorique('programme'); }
        else { statutApercu('Rejeté', 'err'); majStatutHistorique('rejete'); }
    }
    const msgs = rep.messages || (rep.message ? [rep.message] : []);
    msgs.forEach(m => bulle('agent', m));
    if (ap && typeof ap === 'object') bulleApercu(ap);
    (rep.journal || []).forEach(l => log(l));
    conv.etat = rep.etat ?? null;
    attendreFichier(rep.fichier || null);
    if (rep.donnees && typeof rep.donnees === 'object') conv.donnees = { ...conv.donnees, ...rep.donnees };
    const garderActions = !rep.attente && texte === 'Modifier' && apercuCourant && !(rep.choix && rep.choix.length);
    afficherChoix((ap && typeof ap === 'object') || garderActions ? ACTIONS_APERCU : rep.choix);
    if (rep.attente) {
        statut('L\'agent travaille…', 'run');
        saisie(false);
    } else if (rep.fin) {
        statut('Terminé', 'ok');
        log('Fin de la conversation.', 'ok');
        afficherChoix(['Recommencer']);
        saisieLibre();
    } else {
        statut('En attente de votre réponse', 'run');
        if (garderActions) saisie(false);
        else saisie(!!rep.saisie || !(rep.choix && rep.choix.length), typeof rep.saisie === 'string' ? rep.saisie : '');
    }
}

/* ---------- Une demande = un envoi + une réception ----------
   Le site pose lui-même les questions (questions.js), puis envoie la demande complète à n8n. n8n répond
   tout de suite « reçu » (attente: true) et continue seul : le résultat arrive dans l'historique
   (Firestore, écrit par n8n avec le jeton de l'utilisateur). Le site n'interroge plus n8n en boucle. */
/* ---------- Relancer l'envoi ----------
   Chaque demande complète envoyée à n8n est gardée en mémoire (avec ses photos / sa vidéo) le temps de la visite.
   Si l'agent échoue (serveur injoignable, crédit IA épuisé, erreur…), « Relancer l'envoi » renvoie exactement
   la même demande, sans reposer les questions. La demande est aussi gardée 2 jours dans ce navigateur (IndexedDB) :
   on peut la relancer après avoir fermé la page, et dès qu'elle est « En attente » (si elle plante ou traîne). */
const derniersEnvois = new Map();
const ENVOIS_DUREE = 2 * 864e5;
const RELANCE_DELAI = 3 * 60000;                 // durée de la barre de chargement sur « Relancer » (une création prend souvent quelques minutes)
/** Barre de chargement sur un bouton « Relancer » : se remplit pendant RELANCE_DELAI depuis l'envoi. Le bouton reste cliquable. */
function barreRelance(btn, h) {
    if (!btn) return;
    btn.classList.remove('relance-charge', 'relance-prete');
    if (!h || h.statut !== 'attente') return;
    const ecoule = Date.now() - new Date(h.cree || h.maj).getTime();
    if (ecoule >= RELANCE_DELAI) { btn.classList.add('relance-prete'); return; }
    btn.style.setProperty('--relance-duree', RELANCE_DELAI + 'ms');
    btn.style.setProperty('--relance-ecoule', -ecoule + 'ms');
    void btn.offsetWidth;                        // relance l'animation si le bouton est réutilisé
    btn.classList.add('relance-charge');
    btn.title = 'Une création prend souvent quelques minutes : la barre indique le temps habituel. Vous pouvez relancer avant si besoin.';
    btn.addEventListener('animationend', () => { btn.classList.remove('relance-charge'); btn.classList.add('relance-prete'); }, { once: true });
}
const RELANCEES = 'euphoria-relancees';          // anciennes demandes remplacées par une relance (au cas où elles aboutiraient quand même)
let baseEnvois = null;
function ouvrirEnvois() {
    if (!baseEnvois) baseEnvois = new Promise((ok, ko) => {
        if (!window.indexedDB) return ko(new Error('IndexedDB indisponible'));
        const r = indexedDB.open('euphoria-envois', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('envois');
        r.onsuccess = () => ok(r.result);
        r.onerror = () => ko(r.error);
    });
    return baseEnvois;
}
async function magasinEnvois(mode, action) {
    const db = await ouvrirEnvois();
    return new Promise((ok, ko) => {
        const t = db.transaction('envois', mode);
        const r = action(t.objectStore('envois'));
        t.oncomplete = () => ok(r && r.result);
        t.onerror = t.onabort = () => ko(t.error);
    });
}
const cleEnvoi = cle => String(session.user.email || '').toLowerCase() + '|' + cle;
function garderEnvoi(cle, e) {
    derniersEnvois.set(cle, e);
    if (session.vue) return;
    magasinEnvois('readwrite', st => st.put({ ...e, cle, t: Date.now() }, cleEnvoi(cle)))
        .catch(err => log('Demande non gardée pour une relance après fermeture : ' + (err && err.message) + '.'));
}
function oublierEnvoi(cle) {
    derniersEnvois.delete(cle);
    magasinEnvois('readwrite', st => st.delete(cleEnvoi(cle))).catch(() => { /* rien */ });
}
/** Au chargement : demandes gardées dans ce navigateur, encore en attente ou en erreur. */
async function chargerEnvois() {
    if (session.vue) return;
    try {
        const prefixe = cleEnvoi('');
        const tous = await magasinEnvois('readonly', st => st.getAll(IDBKeyRange.bound(prefixe, prefixe + '\uffff')));
        for (const e of tous || []) {
            const h = historique.find(x => x.cle === e.cle);
            if (Date.now() - e.t > ENVOIS_DUREE || !h || !['attente', 'erreur'].includes(h.statut)) oublierEnvoi(e.cle);
            else if (!derniersEnvois.has(e.cle)) { const { t, cle, ...envoi } = e; derniersEnvois.set(cle, envoi); }
        }
    } catch (err) { log('Demandes gardées illisibles : ' + (err && err.message) + '.'); }
}
const lireRelancees = () => { try { return JSON.parse(localStorage.getItem(RELANCEES)) || {}; } catch { return {}; } };
function noterRelancee(cle, h) {
    const l = lireRelancees();
    Object.keys(l).forEach(k => { if (Date.now() - l[k].t > ENVOIS_DUREE) delete l[k]; });
    l[cle] = { t: Date.now(), titre: h.titre || '', parcours: h.parcours || '', type: h.type || '', cree: h.cree || '', demande: h.demande || '', donnees: h.donnees || {} };
    try { localStorage.setItem(RELANCEES, JSON.stringify(l)); } catch { /* rien */ }
}
/** Une demande remplacée par une relance a finalement abouti : n8n n'écrit que le résultat, on remet le titre. */
function completerRelancee(h) {
    const l = lireRelancees(), r = l[h.cle];
    if (!r || h.titre) return false;
    delete l[h.cle];
    try { localStorage.setItem(RELANCEES, JSON.stringify(l)); } catch { /* rien */ }
    const { t, ...meta } = r;
    sauverHistorique({ ...meta, ...h, cree: meta.cree || h.maj });
    if (h.statut === 'brouillon') toast('📝 La première demande « ' + (meta.titre || 'publication') + ' » a finalement abouti : vous avez une version de plus dans « Brouillons ».', 'ok');
    return true;
}
const depuisLisible = iso => { const m = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 60 ? m + ' min' : Math.round(m / 60) + ' h'; };
const DEMANDE_BLOQUEE = 10 * 60000;      // « En attente » depuis plus de 10 min : l'agent a sans doute échoué sans prévenir
let essaiEnCours = 1;                    // 2 = la demande envoyée est déjà une relance
const dejaRelancee = cle => (derniersEnvois.get(cle) || {}).essais >= 2;
/** Après un échec : on invite d'abord à relancer ; si la relance échoue aussi, on oriente vers EuphorIA. */
const conseilApresEchec = cle => !derniersEnvois.has(cle) ? ' Réessayez dans un instant.'
    : dejaRelancee(cle) ? '\n\nLe problème persiste malgré la relance : contactez l\'équipe EuphorIA, nous regardons ça au plus vite.'
    : '\n\n👉 Cliquez sur « 🔁 Relancer la demande » : votre demande repart telle quelle, sans refaire les étapes. Cela suffit le plus souvent.';
const choixApresEchec = cle => [
    ...(!derniersEnvois.has(cle) ? []
        : dejaRelancee(cle) ? [{ label: '✉️ Contacter EuphorIA', action: () => contacterEuphoria(cle) }]
        : [{ label: '🔁 Relancer la demande', action: () => relancerEnvoi(cle) }]),
    { label: '↺ Recommencer', valeur: 'Recommencer' }
];
/** Page « Demandes » avec un signalement de problème pré-rempli. */
function contacterEuphoria(cle) {
    const e = derniersEnvois.get(cle) || {}, h = historique.find(x => x.cle === cle) || {};
    const message = 'Bonjour,\n\nMa demande « ' + (e.titre || h.titre || 'publication') + ' » '
        + (h.statut === 'attente' ? 'est en attente depuis ' + depuisLisible(h.maj || h.cree) + ' sans résultat' + (dejaRelancee(cle) ? ', même après l\'avoir relancée.' : '.') : 'a échoué deux fois, même après l\'avoir relancée.')
        + (h.message ? '\nMessage affiché : ' + String(h.message).split('\n')[0] : '')
        + '\nDate : ' + new Date().toLocaleString('fr-BE') + '\n\nMerci de regarder ce qui bloque.';
    location.href = 'demandes.html?' + new URLSearchParams({ type: 'probleme', sujet: 'Échec de l\'agent : ' + (e.titre || h.titre || 'publication'), message });
}
async function relancerEnvoi(cle) {
    const e = derniersEnvois.get(cle);
    if (!e || conv.occupe || bloque()) return;
    const enCours = historique.find(h => h.cle === cle && h.statut === 'attente');
    if (enCours) {
        demanderSuppression([], 'Cette demande est en cours depuis ' + depuisLisible(enCours.maj || enCours.cree) + '.\n\n'
            + 'La relancer ? Elle repart telle quelle (photos comprises), sans refaire les étapes.'
            + (Date.now() - new Date(enCours.maj || enCours.cree).getTime() < 3 * 60000 ? '\n\nAttention : une création prend souvent quelques minutes, elle est peut-être encore en préparation.' : '')
            + '\n\nSi la première tentative aboutit quand même, vous aurez une version de plus dans « Brouillons ».'
            + (conv.etat ? '\n\nLa conversation en cours sera abandonnée.' : '')
            + '\n\nÊtes-vous sûr de vouloir relancer ?',
            { titre: '🔁 Relancer la demande', oui: 'Oui', non: 'Non', danger: false, ok: () => relancerMaintenant(cle) });
        return;
    }
    relancerMaintenant(cle);
}
async function relancerMaintenant(cle) {
    const e = derniersEnvois.get(cle);
    if (!e || conv.occupe || bloque()) return;
    if ($('dlg-publication').open) $('dlg-publication').close();
    if (assistant) assistant.oublier();
    if (conv.etat || conv.session) quitterParcours();
    // Nouvelle session : l'ancienne ligne (échec ou attente bloquée) est retirée de l'historique.
    const ancien = historique.find(h => h.cle === cle);
    if (ancien && ['erreur', 'attente'].includes(ancien.statut)) {
        if (ancien.statut === 'attente') noterRelancee(cle, ancien);
        historique = historique.filter(h => h.cle !== cle);
        afficherHistorique();
        effacerHistorique([cle]).catch(err => log('Ancienne demande non supprimée : ' + err.message + '.', 'err'));
    }
    oublierEnvoi(cle);
    essaiEnCours = (e.essais || 1) + 1;
    Object.assign(conv, { session: nouvelleSession(), parcours: e.parcours, type: e.type, titre: e.titre, etat: e.etat, donnees: { ...e.donnees } });
    if (e.fichier) remettrePiece(e.fichier);
    $('chat-sub').textContent = e.titre || 'Votre agent IA';
    ouvrirChat();
    bulle('agent', '🔁 Je relance l\'envoi de votre demande.');
    log('Relance de la demande « ' + (e.titre || e.parcours || '') + ' ».');
    return envoyer(e.texte);
}

const DECISIONS = { Valider: 'publication', Programmer: 'programmation', Modifier: 'modification', Annuler: 'rejet' };
/** Demandes envoyées depuis cette discussion : leur résultat y sera réaffiché dès qu'il arrive (si l'agence n'a pas commencé autre chose). */
const attenduesDansChat = new Set();
function demandeRecue(rep, texte) {
    const cleDemande = conv.session;
    const decision = DECISIONS[texte] && conv.etat === 'validation' ? DECISIONS[texte] : null;
    const h = historique.find(x => x.cle === conv.session);
    if (decision !== 'rejet') attenduesDansChat.add(conv.session);
    if (decision) {
        if (decision === 'rejet') {
            statutApercu('Rejeté', 'err');
            bulle('agent', '❌ D\'accord, cette publication ne sera pas publiée.');
            if (h) majStatutHistorique('rejete');
        } else {
            statutApercu(decision === 'modification' ? 'Modification demandée' : decision === 'programmation' ? 'Programmation en cours' : 'Publication en cours', 'ok');
            bulle('agent', (decision === 'modification' ? '🔄 C\'est noté, je retravaille la publication.\n⏳ Une modification peut prendre de quelques secondes à quelques minutes.' : (rep.messages || []).filter(Boolean)[0] || '🚀 C\'est parti !')
                + '\n\n📥 Vous pouvez fermer cette page : le résultat s\'affichera dans l\'historique' + (decision === 'modification' ? ' (« Brouillons ») dès que la nouvelle version sera prête.' : '.'));
            if (h) sauverHistorique({ ...h, statut: 'attente', enCours: decision, message: '', reseaux: [...(cibles || [])], programme: decision === 'programmation' ? conv.donnees.programmeLe : '', maj: new Date().toISOString() });
        }
        log('Décision envoyée : ' + decision + '.', 'ok');
    } else {
        const delai = ((rep.messages || []).join(' ').match(/Comptez[^.,(]*/) || [''])[0].trim();
        const { consigne, apercuActuel, programmeLe, ...donnees } = conv.donnees || {};
        bulle('agent', '📥 C\'est envoyé ! Je prépare votre publication' + (delai ? ' (' + delai.charAt(0).toLowerCase() + delai.slice(1) + ')' : '') + '.');
        sauverHistorique({
            cle: conv.session, session: conv.session, parcours: conv.parcours || '', type: conv.type || '', titre: conv.titre || conv.type || 'Publication',
            statut: 'attente', apercu: {}, donnees, demande: [donnees.bienId && 'Bien ' + donnees.bienId, donnees.banniere && 'bannière ' + donnees.banniere, texte, donnees.precisions].filter(Boolean).join(' · ').slice(0, 500), message: '',
            cree: new Date().toISOString(), maj: new Date().toISOString()
        });
        log('Demande envoyée à l\'agent : le résultat arrivera dans l\'historique.', 'ok');
        basculerHistorique(true);
    }
    const message = bulle.dernier;
    quitterParcours();
    statut('Demande envoyée', 'ok');
    afficherChoix([
        ...(!decision && derniersEnvois.has(cleDemande) && !dejaRelancee(cleDemande) ? [{ label: '🔁 Relancer la demande', action: () => relancerEnvoi(cleDemande) }] : []),
        { label: '➕ Nouvelle publication', valeur: 'Recommencer' }
    ]);
    if (!decision) barreRelance([...$('conv-choix').children].find(b => b.textContent.startsWith('🔁')), historique.find(x => x.cle === cleDemande));
    return message;
}

async function envoyer(texte, affiche) {
    texte = String(texte || '').trim();
    if (conv.occupe || bloque()) return;
    // Vidéo avis : un lien Google Drive peut remplacer le fichier joint (pas pour le mode vidéo : fichier uniquement).
    const lienVideo = conv.etat === 'avis_video' && /https?:\/\/drive\.google\.com\/\S+/i.test(texte);
    if (conv.fichierAttendu && !conv.piece && !lienVideo && !['Recommencer'].includes(texte)) {
        bulle('agent', conv.etat === 'avis_video'
            ? 'Ajoutez votre vidéo avec le bouton 📎, ou collez son lien Google Drive.'
            : conv.fichierAttendu === 'video' ? 'Ajoutez d\'abord votre vidéo avec le bouton 📎.'
            : conv.fichierAttendu === 'media' ? 'Ajoutez d\'abord une photo ou une vidéo du bien avec le bouton 📎.'
            : conv.fichierAttendu === 'images' ? 'Ajoutez d\'abord les photos du bien (' + PHOTOS_MIN + ' minimum) avec le bouton 📎.' : 'Ajoutez d\'abord une photo du bien avec le bouton 📎.');
        return;
    }
    // Présentation : assez de photos, et une description du bien (l'IA n'invente rien).
    if (conv.fichierAttendu === 'images' && conv.piece && texte !== 'Recommencer') {
        const n = (conv.piece.photos || []).length;
        if (n < PHOTOS_MIN) { bulle('agent', 'Il faut au moins ' + PHOTOS_MIN + ' photos du bien (' + n + ' pour l\'instant) : ajoutez-en avec le bouton 📎.'); return; }
        if (texte.length < 10) { bulle('agent', 'Décrivez le bien dans le message : type, commune, surface, chambres, PEB, prix…'); return; }
    }
    if (!texte && !conv.piece) return;
    if (texte === 'Recommencer') return reinitialiserConv();
    if (assistant) assistant.interrompre();
    // Un clic sur Publier / Programmer / Rejeter annule une question en cours (consigne ou date).
    if (['Valider', 'Programmer', 'Annuler'].includes(texte)) { conv.modif = false; conv.prog = false; }
    // Réponse à « Quand publier ? » : la date tapée est lue ici, puis on envoie « Programmer ».
    if (conv.prog) {
        bulle('moi', texte);
        const lu = lireDate(texte);
        if (lu.erreur) { bulle('agent', lu.erreur, 'err'); return; }
        return programmerPour(lu.date);
    }
    // Réponse à « Modifier » : le message tapé devient la consigne envoyée à l'agent.
    if (conv.modif) {
        conv.modif = false;
        // La consigne + le texte actuel de la publication, pour que l'agent puisse le réécrire.
        conv.donnees = { ...conv.donnees, consigne: texte, apercuActuel: { titre: apercuCourant.titre || '', texte: apercuCourant.texte || '' } };
        affiche = '✏️ ' + texte;
        texte = 'Modifier';
    }
    if ((texte === 'Valider' || texte === 'Programmer') && apercuCourant && !(await verifierAvantPublication())) return;
    conv.occupe = true;
    if (assistant) assistant.noter(conv.etat, texte);
    const demandee = conv.session;
    let suite = null;            // réponse reçue : l'assistant pourra enchaîner
    // Réponse envoyée sans libellé (assistant vocal : « Laisser tel quel », « Photo »…) : on affiche celui du bouton correspondant.
    if (affiche === undefined || affiche === '') {
        const bouton = [...$('conv-choix').querySelectorAll('.chip')].find(b => b.dataset.valeur === texte);
        if (bouton) affiche = bouton.textContent;
    }
    afficherChoix([]);
    saisie(false);
    const fichier = conv.piece;
    if (texte === 'Programmer' && affiche === null) bulle('agent', '🕒 Programmation pour le ' + dateLisible(conv.donnees.programmeLe) + '…');
    if (affiche !== null) {
        const li = bulle('moi', (fichier && fichier.photos ? '📸 ' + fichier.photos.length + ' photos · ' : '') + (affiche || texte));
        if (fichier && fichier.photos) {
            // Présentation : toutes les photos, dans l'ordre envoyé (la 1re = couverture)
            const grille = document.createElement('div');
            grille.className = 'bulle-photos';
            fichier.photos.forEach((p, i) => {
                const im = document.createElement('img');
                im.src = p.dataUrl;
                im.alt = i === 0 ? 'Photo 1 (couverture)' : 'Photo ' + (i + 1);
                im.title = im.alt;
                im.addEventListener('click', () => zoomPhoto(p.dataUrl, im.alt));
                grille.appendChild(im);
            });
            li.prepend(grille);
        } else if (fichier) {
            const img = document.createElement(fichier.video ? 'video' : 'img');
            img.className = 'bulle-photo';
            img.src = fichier.dataUrl;
            if (fichier.video) { img.controls = true; img.playsInline = true; img.preload = 'metadata'; }
            else img.alt = 'Photo envoyée';
            li.prepend(img);
            if (!texte) li.classList.add('photo-seule');
        }
    }
    if (fichier) { retirerPiece(); log((fichier.video ? 'Vidéo jointe : ' : fichier.photos ? fichier.photos.length + ' photos jointes, dont ' : 'Photo jointe : ') + fichier.nom + ' (' + Math.round((fichier.taille || fichier.base64.length * 0.75) / 1024) + ' Ko' + (fichier.duree ? ', ' + dureeLisible(fichier.duree) : '') + ').'); }
    // Questions du parcours : posées par le site, sans appeler n8n.
    const locale = fichier ? null : questionLocale(conv, texte);
    if (locale && locale.rep) {
        if (APERCU || !agent.webhookUrl) await wait(250);
        traiterReponse(locale.rep, texte);
        suite = locale.rep;
        conv.occupe = false;
        if (assistant && conv.session === demandee) await assistant.apresEtape(false, suite.messages);
        return;
    }
    if (locale && locale.envoi) {               // demande complète : n8n reçoit tout en une fois
        conv.etat = locale.envoi.etat;
        conv.donnees = { ...conv.donnees, ...locale.envoi.donnees };
        texte = locale.envoi.texte;
    }
    log('Envoyé à l\'agent : « ' + texte + ' »' + (conv.etat ? ' (étape : ' + conv.etat + ')' : '') + '.');
    statut('Envoi à l\'agent…', 'run');
    const attente = bulle('agent', '', 'typing');
    attente.innerHTML = '<i></i><i></i><i></i>';
    let recue = null;            // « reçu » de n8n : la conversation est terminée, le résultat ira dans l'historique
    try {
        let envoi = fichier;
        // Vidéo : déposée d'abord sur Google Drive, puis seul son identifiant part avec le message.
        if (fichier && fichier.video && fichier.file && !(APERCU || !agent.webhookUrl)) {
            conv.donnees = { ...conv.donnees, videoDriveId: await deposerVideo(fichier, attente) };
            envoi = null;
            statut('L\'agent réfléchit…', 'run');
            attente.textContent = '';
            attente.classList.add('typing');
            attente.innerHTML = '<i></i><i></i><i></i>';
        }
        // Réponse à la question du sondage : elle réveille une exécution n8n en pause, impossible à rejouer.
        // On garde l'envoi de la photo : une relance repart de là (nouvelles questions proposées).
        if (conv.etat !== 'validation' && !(conv.etat === 'sondage_question' && derniersEnvois.has(conv.session))) garderEnvoi(conv.session, { parcours: conv.parcours, type: conv.type, titre: conv.titre, etat: conv.etat, texte, donnees: { ...conv.donnees }, fichier: envoi, essais: essaiEnCours });
        essaiEnCours = 1;
        const rep = await interrogerN8n(texte, envoi);
        attente.remove();
        if (texte === 'Modifier') { delete conv.donnees.consigne; delete conv.donnees.apercuActuel; }
        suite = rep;
        if (rep.attente && !APERCU && agent.webhookUrl) recue = demandeRecue(rep, texte);
        else traiterReponse(rep, texte);
    } catch (e) {
        attente.remove();
        // Vidéo non déposée : on la remet en pièce jointe pour pouvoir renvoyer sans la rechoisir.
        if (fichier && fichier.video && !conv.donnees.videoDriveId && /vidéo|Google Drive/.test(e.message)) {
            remettrePiece(fichier);
            if (texte && !$('conv-input').value) $('conv-input').value = texte;   // les instructions tapées ne sont pas perdues
            bulle('agent', 'Désolé, la vidéo n\'a pas pu être envoyée (' + e.message + '). Elle est toujours jointe : renvoyez quand vous voulez.', 'err');
            log('Erreur : ' + e.message + '.', 'err');
            statut('Échec', 'err');
            conv.occupe = false;
            saisie(true);
            return;
        }
        bulle('agent', e.code === 'acces-refuse' ? '🔒 Accès refusé par le serveur (' + e.message.replace(/^accès refusé : /, '') + '). Déconnectez-vous puis reconnectez-vous ; si cela continue, contactez EuphorIA.' : /vidéo|Google Drive/.test(e.message) ? 'Désolé, la vidéo n\'a pas pu être envoyée (' + e.message + '). Réessayez dans un instant.' : 'Désolé, l\'agent ne répond pas pour le moment.' + (conv.etat !== 'validation' ? conseilApresEchec(conv.session) : ' Réessayez dans un instant.'), 'err');
        log('Erreur : ' + e.message + '.', 'err');
        statut('Échec', 'err');
        afficherChoix(conv.etat !== 'validation' ? choixApresEchec(conv.session) : apercuCourant ? ACTIONS_APERCU : ['Recommencer']);
    }
    conv.occupe = false;
    if (assistant) {
        if (recue) await assistant.apresEtape(true, [recue]);
        else if (suite && conv.session === demandee) await assistant.apresEtape(!!suite.attente, suite.messages);
        else if (!suite) assistant.echec();
    }
}

/* ---------- Prévisualisation (ex. présentation d'un bien) ----------
   n8n peut renvoyer : apercu: { titre, texte, images: ['https://…'], reseaux: ['Facebook', …] }
   avec etat: 'validation' (étape commune Publier / Modifier / Programmer / Rejeter). */
function statutApercu(texte, type) {
    const s = $('apercu-statut');
    s.textContent = texte;
    s.className = 'apercu-statut' + (type ? ' ' + type : '');
    $('apercu-actions').hidden = !!type;
    if (type) $('conv-cibles').hidden = true;
}
/* Images de l'aperçu : 'https://…' / 'data:image/…', ou { url, legende } (ex. « Photo originale », « Après », « Avant / Après »). */
function imagesDe(a) {
    return (a.images || [])
        .map(i => typeof i === 'string' ? { url: i, legende: '' } : { url: i && (i.url || i.src), legende: (i && (i.legende || i.label)) || '' })
        .filter(i => /^(https:\/\/|data:image\/)/.test(i.url || ''))
        .slice(0, 20);
}
/* Vidéo de l'aperçu : 'https://…' / 'data:video/…', ou { url, legende, poster }. */
function videoDe(a) {
    const v = a && a.video;
    if (!v) return null;
    const o = typeof v === 'string' ? { url: v } : { url: v.url || v.src, legende: v.legende || '', poster: v.poster || '' };
    return /^(https:\/\/|data:video\/)/.test(o.url || '') ? o : null;
}
function elementVideo(v, classe) {
    const fig = document.createElement('figure');
    fig.className = classe;
    const el = document.createElement('video');
    el.src = v.url;
    el.controls = true;
    el.playsInline = true;
    el.preload = 'metadata';
    if (v.poster && /^(https:\/\/|data:image\/)/.test(v.poster)) el.poster = v.poster;
    fig.appendChild(el);
    if (v.legende) { const c = document.createElement('figcaption'); c.textContent = v.legende; fig.appendChild(c); }
    return fig;
}
/** Remplit un bloc de texte en mettant les #hashtags en couleur (sans innerHTML). */
function texteAvecHashtags(el, texte) {
    el.textContent = '';
    String(texte || '').split(/(#[\p{L}\p{N}_]+)/u).forEach((morceau, i) => {
        if (i % 2) { const s = document.createElement('span'); s.className = 'hashtag'; s.textContent = morceau; el.appendChild(s); }
        else if (morceau) el.appendChild(document.createTextNode(morceau));
    });
}
/** Grille de photos (1 grande + 2 petites pour 3 photos, comme sur Telegram).
    Au-delà de « max » vignettes, la dernière affiche « +N » ; la visionneuse fait défiler toutes les photos. */
function grillePhotos(conteneur, images, classe, max = 4) {
    const visibles = images.slice(0, max), reste = images.length - visibles.length;
    conteneur.className = classe + ' n' + visibles.length;
    visibles.forEach((im, i) => {
        const fig = document.createElement('figure');
        const img = document.createElement('img');
        img.src = im.url;
        img.alt = im.legende || 'Photo du bien';
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        fig.appendChild(img);
        if (im.legende) { const c = document.createElement('figcaption'); c.textContent = im.legende; fig.appendChild(c); }
        const plus = reste > 0 && i === visibles.length - 1;
        if (plus) { const p = document.createElement('span'); p.className = 'photos-plus'; p.textContent = '+' + reste; fig.appendChild(p); }
        fig.tabIndex = 0;
        fig.setAttribute('role', 'button');
        fig.setAttribute('aria-label', plus ? 'Voir les ' + images.length + ' photos' : 'Agrandir : ' + (im.legende || 'photo'));
        const ouvrir = () => agrandirPhoto(images, i);
        fig.addEventListener('click', ouvrir);
        fig.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ouvrir(); } });
        conteneur.appendChild(fig);
    });
}
/* Photo en grand : flèches ‹ › ou flèches du clavier pour passer d'une photo à l'autre, clic à côté pour fermer. */
const visionneuse = { images: [], i: 0 };
function agrandirPhoto(images, index = 0) {
    visionneuse.images = Array.isArray(images) ? images : [images];
    visionneuse.i = Math.max(0, index);
    afficherPhotoGrande();
    if (!$('dlg-image').open) $('dlg-image').showModal();
}
function afficherPhotoGrande() {
    const { images, i } = visionneuse, im = images[i] || {}, plusieurs = images.length > 1;
    $('dlg-image-img').src = im.url || '';
    $('dlg-image-img').alt = im.legende || 'Photo du bien';
    $('dlg-image-legende').textContent = im.legende || '';
    $('dlg-image-legende').hidden = !im.legende;
    $('dlg-image-compteur').textContent = plusieurs ? (i + 1) + ' / ' + images.length : '';
    $('dlg-image-compteur').hidden = !plusieurs;
    $('dlg-image-prec').hidden = $('dlg-image-suiv').hidden = !plusieurs;
}
function changerPhoto(pas) {
    const n = visionneuse.images.length;
    if (n < 2) return;
    visionneuse.i = (visionneuse.i + pas + n) % n;
    afficherPhotoGrande();
}
function initVisionneuse() {
    const dlg = $('dlg-image');
    $('dlg-image-prec').addEventListener('click', () => changerPhoto(-1));
    $('dlg-image-suiv').addEventListener('click', () => changerPhoto(1));
    dlg.addEventListener('keydown', e => {
        if (e.key === 'ArrowLeft') { e.preventDefault(); changerPhoto(-1); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); changerPhoto(1); }
    });
    // Clic en dehors du cadre (sur le fond assombri) : on ferme
    dlg.addEventListener('click', e => {
        const r = dlg.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
    });
    // Glisser le doigt sur mobile
    let x0 = null;
    dlg.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
    dlg.addEventListener('touchend', e => {
        if (x0 === null) return;
        const dx = e.changedTouches[0].clientX - x0; x0 = null;
        if (Math.abs(dx) > 50) changerPhoto(dx < 0 ? 1 : -1);
    });
}
/* ---------- Sondage (quiz en story, comme sur Telegram) ----------
   apercu.sondage = { question, detail?, options: ['€ 525.000', …] (2 à 4), bonne: index de la bonne réponse }
   apercu.contenu = ['2 stories (…)', '1 carrousel (…)'] : ce qui sera publié à la validation. */
const LETTRES = ['A', 'B', 'C', 'D'];
function sondageDe(a) {
    const s = a && a.sondage;
    if (!s || !Array.isArray(s.options) || s.options.length < 2) return null;
    return { question: s.question || '', detail: s.detail || '', options: s.options.slice(0, 4).map(String), bonne: Number.isInteger(s.bonne) ? s.bonne : -1 };
}
function bonneReponse(s) {
    return s.bonne >= 0 && s.options[s.bonne] ? LETTRES[s.bonne] + ') ' + s.options[s.bonne] : '';
}
/** Bloc sondage de l'aperçu, avec deux onglets : story 1 (question) et story 2 (réponse). */
function afficherSondage(s) {
    const box = $('post-sondage');
    box.innerHTML = '';
    box.hidden = !s;
    if (!s) return;
    const onglets = document.createElement('div');
    onglets.className = 'sondage-onglets';
    onglets.setAttribute('role', 'tablist');
    const corps = document.createElement('div');
    corps.className = 'sondage-corps';
    const montrer = revele => {
        onglets.querySelectorAll('button').forEach((b, i) => { b.setAttribute('aria-selected', String(i === (revele ? 1 : 0))); });
        corps.innerHTML = '';
        if (s.question) { const q = document.createElement('p'); q.className = 'sondage-question'; q.textContent = s.question; corps.appendChild(q); }
        if (s.detail) { const d = document.createElement('p'); d.className = 'sondage-detail'; d.textContent = s.detail; corps.appendChild(d); }
        const grille = document.createElement('div');
        grille.className = 'sondage-options';
        s.options.forEach((o, i) => {
            const b = document.createElement('span');
            b.className = 'sondage-option' + (revele ? (i === s.bonne ? ' bonne' : ' fausse') : '');
            b.textContent = LETTRES[i] + ')  ' + o;
            grille.appendChild(b);
        });
        corps.appendChild(grille);
        if (revele && bonneReponse(s)) { const r = document.createElement('p'); r.className = 'sondage-reponse'; r.textContent = '✅ Bonne réponse : ' + bonneReponse(s); corps.appendChild(r); }
    };
    [['📲 Story 1/2 · Question', false], ['📲 Story 2/2 · Réponse', true]].forEach(([t, revele]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.setAttribute('role', 'tab');
        b.textContent = t;
        b.addEventListener('click', () => montrer(revele));
        onglets.appendChild(b);
    });
    box.append(onglets, corps);
    montrer(false);
}
let dernierContenu = null;
function afficherContenu(liste) {
    dernierContenu = liste;
    // Story choisie : « 1 post (photo) » devient « 1 story (photo) »
    if (liste && diffusion() === 'story') liste = liste.map(x => String(x).replace(/\bposts?\b/gi, 'story').replace(/\bpublications?\b/gi, 'story'));
    const box = $('post-contenu');
    box.innerHTML = '';
    box.hidden = !(liste && liste.length);
    if (box.hidden) return;
    const t = document.createElement('p');
    t.textContent = 'À la validation, sera publié :';
    const ul = document.createElement('ul');
    liste.forEach(x => { const li = document.createElement('li'); li.textContent = x; ul.appendChild(li); });
    box.append(t, ul);
}

/** « Instagram et Facebook » : réseaux cochés, sinon ceux proposés par l'agent. */
function reseauxPrevus(a) {
    const choisis = cibles && cibles.size ? [...cibles].map(nomReseau) : (a.reseaux || []);
    return listeFr(choisis);
}

function afficherApercu(a) {
    conv.version = a.version || conv.version + 1;
    $('apercu-version').textContent = '🖼️ Version ' + conv.version;
    const agence = session.compte.agence || 'Votre agence';
    $('post-agence').textContent = agence;
    $('post-avatar').textContent = agence.trim().charAt(0).toUpperCase() || 'A';
    $('post-titre').textContent = a.titre || '';
    $('post-titre').hidden = !a.titre;
    texteAvecHashtags($('post-texte'), a.texte);
    const media = $('post-media');
    media.innerHTML = '';
    const images = imagesDe(a);
    const vid = videoDe(a);
    if (vid) {
        media.className = 'post-media n1 avec-video';
        media.appendChild(elementVideo(vid, 'post-video'));
    } else if (images.length) {
        grillePhotos(media, images, 'post-media');
    } else {
        media.className = 'post-media vide';
        media.textContent = '🏠';
    }
    // Bandeau sur la photo : « Nouveau » (avec ou sans prix), « Vendu », ou rien.
    const ban = String(a.banniere || '').toLowerCase();
    if (ban && !ban.startsWith('sans')) {
        const r = document.createElement('span');
        r.className = 'post-banniere' + (ban.startsWith('vendu') ? ' vendu' : '');
        r.textContent = ban.startsWith('vendu') ? 'VENDU' : 'NOUVEAU';
        media.appendChild(r);
    }
    afficherSondage(sondageDe(a));
    afficherInstagram(a, agence);
    afficherContenu(Array.isArray(a.contenu) ? a.contenu : null);
    $('post-reseaux').textContent = (a.reseaux || []).length ? 'Publication prévue sur : ' + a.reseaux.join(', ') : '';
    apercuCourant = a;
    cibles = null;
    ciblesModifiees = false;
    statutApercu('À valider');
    enregistrerBrouillon(a);
    $('apercu-panel').hidden = false;
    majValidation();
    log('Aperçu reçu : « ' + (a.titre || 'publication') + ' ».');
}
/* ---------- Aperçu Instagram (onglet à côté de Facebook) ---------- */
let igPhotos = [], igIndex = 0, vueApercu = 'facebook';
/** « Agence Dupont & Fils » → « agence.dupont.fils » (style nom de compte Instagram). */
function nomCompteInstagram(agence) {
    return String(agence || 'votre agence').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 30) || 'votre.agence';
}
function afficherInstagram(a, agence) {
    const compte = nomCompteInstagram(agence);
    $('ig-compte').textContent = $('ig-compte-legende').textContent = compte;
    $('ig-avatar').textContent = agence.trim().charAt(0).toUpperCase() || 'A';
    // Instagram n'a pas de titre : seulement la légende (texte + hashtags), repliée sur 2 lignes
    texteAvecHashtags($('ig-texte'), a.texte);
    $('ig-legende').classList.add('replie');
    const t = String(a.texte || '');
    $('ig-plus').hidden = t.length <= 90 && t.split('\n').length <= 2;
    const media = $('ig-media');
    media.innerHTML = '';
    media.className = 'ig-media';
    const vid = videoDe(a);
    igPhotos = vid ? [] : imagesDe(a);
    igIndex = 0;
    if (vid) {
        media.classList.add('avec-video');
        media.appendChild(elementVideo(vid, 'ig-video'));
    } else if (igPhotos.length) {
        const piste = document.createElement('div');
        piste.className = 'ig-piste';
        igPhotos.forEach((im, i) => {
            const img = document.createElement('img');
            img.src = im.url; img.alt = im.legende || 'Photo ' + (i + 1); img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
            img.addEventListener('click', () => agrandirPhoto(igPhotos, i));
            piste.appendChild(img);
        });
        media.appendChild(piste);
        if (igPhotos.length > 1) {
            const n = document.createElement('span'); n.className = 'ig-compteur'; n.id = 'ig-compteur'; media.appendChild(n);
            [['precedente', '‹', -1], ['suivante', '›', 1]].forEach(([c, t, pas]) => {
                const b = document.createElement('button');
                b.type = 'button'; b.className = 'ig-nav ' + c; b.textContent = t;
                b.setAttribute('aria-label', pas < 0 ? 'Photo précédente' : 'Photo suivante');
                b.addEventListener('click', () => allerPhotoInstagram(igIndex + pas));
                media.appendChild(b);
            });
            let x0 = null;
            media.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
            media.addEventListener('touchend', e => {
                if (x0 === null) return;
                const dx = e.changedTouches[0].clientX - x0; x0 = null;
                if (Math.abs(dx) > 40) allerPhotoInstagram(igIndex + (dx < 0 ? 1 : -1));
            });
        }
    } else {
        media.classList.add('vide');
        media.textContent = '🏠';
    }
    const ban = String(a.banniere || '').toLowerCase();
    if (ban && !ban.startsWith('sans')) {
        const r = document.createElement('span');
        r.className = 'post-banniere' + (ban.startsWith('vendu') ? ' vendu' : '');
        r.textContent = ban.startsWith('vendu') ? 'VENDU' : 'NOUVEAU';
        media.appendChild(r);
    }
    allerPhotoInstagram(0);
}
function allerPhotoInstagram(i) {
    const n = igPhotos.length;
    const points = $('ig-points');
    points.innerHTML = '';
    if (!n) return;
    igIndex = Math.max(0, Math.min(n - 1, i));
    const piste = $('ig-media').querySelector('.ig-piste');
    if (piste) piste.style.transform = 'translateX(' + (-100 * igIndex) + '%)';
    const c = $('ig-compteur');
    if (c) c.textContent = (igIndex + 1) + '/' + n;
    $('ig-media').querySelectorAll('.ig-nav').forEach(b => { b.hidden = b.classList.contains('precedente') ? igIndex === 0 : igIndex === n - 1; });
    if (n > 1) for (let k = 0; k < Math.min(n, 10); k++) { const d = document.createElement('i'); if (k === igIndex) d.className = 'actif'; points.appendChild(d); }
}
function choisirVueApercu(vue) {
    vueApercu = vue === 'instagram' ? 'instagram' : 'facebook';
    ['facebook', 'instagram'].forEach(v => {
        const actif = v === vueApercu, onglet = $('onglet-' + v);
        onglet.setAttribute('aria-selected', String(actif));
        onglet.tabIndex = actif ? 0 : -1;
        $('post-' + v).hidden = !actif;
    });
    // Le sondage (story) s'affiche sous la photo dans l'aperçu choisi
    const sd = $('post-sondage');
    if (vueApercu === 'instagram') $('ig-media').after(sd); else $('post-media').after(sd);
    try { localStorage.setItem('euphoria-vue-apercu', vueApercu); } catch { /* rien */ }
}
function initOngletsApercu() {
    const onglets = [$('onglet-facebook'), $('onglet-instagram')];
    onglets.forEach((o, i) => {
        o.addEventListener('click', () => choisirVueApercu(o.dataset.vue));
        o.addEventListener('keydown', e => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            const autre = onglets[1 - i];
            choisirVueApercu(autre.dataset.vue); autre.focus();
        });
    });
    $('ig-plus').addEventListener('click', () => { $('ig-legende').classList.remove('replie'); $('ig-plus').hidden = true; });
    let vue = 'facebook';
    try { vue = localStorage.getItem('euphoria-vue-apercu') || 'facebook'; } catch { /* rien */ }
    choisirVueApercu(vue);
}
function masquerApercu() {
    $('apercu-panel').hidden = true;
    $('conv-cibles').hidden = true;
    apercuCourant = null;
}

/** Résumé de l'aperçu directement dans la bulle Euphoria (bannière, titre, début du texte). */
function bulleApercu(a) {
    noterFil('agent', '🖼️ Aperçu · version ' + conv.version + (a.titre ? ' · ' + a.titre : '') + (a.texte ? '\n' + String(a.texte).slice(0, 300) : ''));
    const li = bulle('agent', '', 'apercu-mini');
    li.textContent = '';
    const ban = String(a.banniere || '').toLowerCase();
    if (ban && !ban.startsWith('sans')) {
        const t = document.createElement('span');
        t.className = 'mini-banniere' + (ban.startsWith('vendu') ? ' vendu' : '');
        t.textContent = ban.startsWith('vendu') ? 'VENDU' : 'NOUVEAU';
        li.appendChild(t);
    }
    const v = document.createElement('span');
    v.className = 'mini-version';
    v.textContent = '🖼️ Version ' + conv.version;
    li.prepend(v);
    if (a.titre) {
        const h = document.createElement('strong');
        h.textContent = a.titre;
        li.appendChild(h);
    }
    const images = imagesDe(a);
    const vid = videoDe(a);
    if (vid) {
        li.appendChild(elementVideo(vid, 'mini-video'));
    } else if (images.length) {
        const g = document.createElement('div');
        grillePhotos(g, images, 'mini-photos', 3);
        li.appendChild(g);
    }
    const sd = sondageDe(a);
    if (sd) {
        const bloc = document.createElement('div');
        bloc.className = 'mini-sondage';
        if (sd.question) { const q = document.createElement('strong'); q.textContent = '📊 ' + sd.question; bloc.appendChild(q); }
        sd.options.forEach((o, i) => {
            const l = document.createElement('span');
            l.className = 'mini-option' + (i === sd.bonne ? ' bonne' : '');
            l.textContent = LETTRES[i] + ') ' + o;
            bloc.appendChild(l);
        });
        if (bonneReponse(sd)) { const r = document.createElement('span'); r.className = 'mini-reponse'; r.textContent = '✅ Bonne réponse : ' + bonneReponse(sd); bloc.appendChild(r); }
        li.appendChild(bloc);
    }
    if (Array.isArray(a.contenu) && a.contenu.length) {
        const c = document.createElement('span');
        c.className = 'mini-ou';
        c.textContent = 'À la validation : ' + a.contenu.join(' · ');
        li.appendChild(c);
    }
    const ou = reseauxPrevus(a);
    if (ou) {
        const q = document.createElement('span');
        q.className = 'mini-ou';
        q.textContent = '📝 Sera publié sur ' + ou + ' avec ce texte :';
        li.appendChild(q);
    }
    const p = document.createElement('span');
    const texte = String(a.texte || '');
    p.className = 'mini-texte';
    texteAvecHashtags(p, texte.length > 280 ? texte.slice(0, 277) + '…' : texte);
    li.appendChild(p);
    const voir = document.createElement('button');
    voir.type = 'button';
    voir.className = 'mini-voir';
    voir.textContent = 'Voir l\'aperçu complet';
    voir.addEventListener('click', () => { agrandirChat(false); $('apercu-panel').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    li.appendChild(voir);
    basConv();
}

/** Coche ou décoche un réseau (depuis la page ou depuis la bulle). */
function basculerCible(r, actif) {
    if (!cibles) cibles = new Set();
    ciblesModifiees = true;
    if (actif) cibles.add(r); else cibles.delete(r);
    majValidation();
}


/* ---------- Actions sur l'aperçu : publier, modifier, programmer, rejeter ----------
   Publier maintenant → texte « Valider »
   Programmer         → texte « Programmer », avec donnees.programmeLe (ISO, heure de Bruxelles) et donnees.fuseau
   Rejeter            → texte « Annuler »
   Modifier           → comme sur Telegram : l'agence écrit ce qu'elle veut changer (ex. « Rends le texte plus court »).
                        Le site envoie le texte « Modifier » avec la consigne dans donnees.consigne ;
                        n8n renvoie un nouvel aperçu. Option secondaire : « Éditer moi-même » (titre/texte dans donnees.titre / donnees.texte). */
const ACTIONS_APERCU = [
    { label: '✓ Publier maintenant', valeur: 'Valider' },
    { label: '✏️ Modifier', action: () => demanderModification() },
    { label: '🕒 Programmer', action: () => demanderProgrammation() },
    { label: '✕ Rejeter', valeur: 'Annuler' }
];
const FUSEAU = 'Europe/Brussels';

function dateLisible(iso) {
    if (!iso) return '';
    return new Date(iso).toLocaleString('fr-BE', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: FUSEAU });
}
/** Valeur pour <input type="datetime-local"> (heure locale du navigateur). */
function versChamp(d) {
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
}

/** Exemples de consignes proposés selon le type de publication (repris du bot Telegram). */
const EXEMPLES_MODIF = {
    'Présentation': ['Rends le texte plus court', 'Ajoute le prix : 350 000 €', 'Mets un ton plus chaleureux'],
    'Photos': ['Rends le ciel plus bleu', 'Ajoute une lumière de coucher de soleil'],
    'Vidéo': ['Fais bouger la caméra plus lentement', 'Change la voix off : « La maison de vos rêves vous attend »'],
    'Sondage': ['Rends la question plus facile', 'Rends les mauvaises réponses plus difficiles', 'Mets la légende en anglais'],
    'Avis clients': ['Corrige le nom : Sarah & Thomas', 'Commune : Mouscron', 'Ajoute @thomas.dupont']
};
const ICONES_TYPE = { 'Présentation': '🏠', 'Photos': '🖼️', 'Vidéo': '🎬', 'Sondage': '❓', 'Avis clients': '⭐' };

/** « Modifier » : Euphoria demande ce qu'il faut changer ; la réponse suivante part comme consigne. */
function demanderModification() {
    if (!apercuCourant || conv.occupe) return;
    ouvrirChat();
    conv.modif = true;
    const types = EXEMPLES_MODIF[conv.type] ? [conv.type] : Object.keys(EXEMPLES_MODIF);
    const exemples = types.map(t => ICONES_TYPE[t] + ' ' + t + ' :\n' + EXEMPLES_MODIF[t].map(e => '• ' + e).join('\n')).join('\n\n');
    bulle('agent', '✏️ Écrivez ce que vous voulez changer et envoyez-le comme un message normal.\n\nExemples :\n\n' + exemples);
    // Photo : le texte sur l'image se change avec « Texte : … » (« Texte : aucun » pour l'enlever).
    if (conv.type === 'Photos' && (!conv.parcours || ['photos', 'evenement'].includes(conv.parcours))) bulle('agent', TEXTE_IMAGE.replace('votre description', 'votre message') + '\nPour l\'enlever : « Texte : aucun ».');
    afficherChoix([
        { label: '✍️ Éditer le texte moi-même', action: () => ouvrirModification() },
        { label: '↩️ Retour', action: annulerDemandeModification }
    ]);
    saisie(true, 'Ex. : ' + (EXEMPLES_MODIF[conv.type] || EXEMPLES_MODIF['Présentation'])[0]);
    log('Modification demandée : en attente de la consigne.');
}
function annulerDemandeModification() {
    conv.modif = false;
    saisie(false);
    bulle('agent', 'D\'accord, on garde la publication telle quelle. Que voulez-vous en faire ?');
    afficherChoix(ACTIONS_APERCU);
}

function ouvrirModification() {
    if (!apercuCourant) return;
    $('edit-titre').value = apercuCourant.titre || '';
    $('edit-texte').value = apercuCourant.texte || '';
    $('edit-compteur').textContent = $('edit-texte').value.length;
    $('dlg-modifier').returnValue = '';
    $('dlg-modifier').showModal();
    $('edit-texte').focus();
}
function enregistrerModification() {
    const titre = $('edit-titre').value.trim();
    const texte = $('edit-texte').value.trim();
    if (!texte) return;
    conv.modif = false;
    saisie(false);
    apercuCourant = { ...apercuCourant, titre, texte };
    $('post-titre').textContent = titre;
    $('post-titre').hidden = !titre;
    $('post-texte').textContent = texte;
    conv.donnees = { ...conv.donnees, titre, texte, modifie: true };
    bulle('agent', 'C\'est noté, la publication a été modifiée. Vérifiez-la, puis choisissez quoi en faire.');
    bulleApercu(apercuCourant);
    afficherChoix(ACTIONS_APERCU);
    log('Publication modifiée par l\'agence (' + texte.length + ' caractères).');
}

function ouvrirProgrammation() {
    if (!apercuCourant) return;
    const min = new Date(Date.now() + 15 * 60000);
    $('prog-date').min = versChamp(min);
    const demain = h => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(h, 0, 0, 0); return d; };
    const box = $('raccourcis');
    box.innerHTML = '';
    [['Demain 9h', demain(9)], ['Demain 12h', demain(12)], ['Demain 18h', demain(18)]].forEach(([nom, d]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip';
        b.textContent = nom;
        b.addEventListener('click', () => { $('prog-date').value = versChamp(d); majAideProg(); });
        box.appendChild(b);
    });
    if (!$('prog-date').value || new Date($('prog-date').value) < min) $('prog-date').value = versChamp(demain(9));
    majAideProg();
    $('dlg-programmer').returnValue = '';
    $('dlg-programmer').showModal();
}
/* ---------- Programmer dans la conversation (comme sur Telegram) ----------
   1. « Où publier ? » : un bouton par réseau connecté + « Les deux » (question sautée s'il n'y en a qu'un).
   2. « Quand publier ? » : l'agence tape la date (heure de Bruxelles) ou clique sur un raccourci / le calendrier. */
const LOGOS = { instagram: '📸', facebook: '📘', linkedin: '💼' };
async function demanderProgrammation() {
    if (!apercuCourant || conv.occupe) return;
    ouvrirChat();
    conv.modif = false;
    bulle('moi', '🕒 Programmer');
    if (!reseaux) return demanderDate();
    await reseaux.rafraichir(60000);       // statut de moins d'une minute (évite une exécution n8n de plus)
    const connectes = reseauxConnectes();
    if (!connectes.length) {
        bulle('agent', 'Je ne peux pas programmer : aucun réseau n\'est connecté. Connectez au moins un compte dans « Comptes connectés ».', 'err');
        montrerReseaux();
        afficherChoix(ACTIONS_APERCU);
        return;
    }
    if (connectes.length === 1) {
        choisirCiblesProg(connectes, null);
        return;
    }
    bulle('agent', '🗓️ Programmer\n\n📍 Où faut-il publier ?');
    afficherChoix([
        ...connectes.map(r => ({ label: (LOGOS[r] || '•') + ' ' + nomReseau(r), action: () => choisirCiblesProg([r]) })),
        { label: connectes.map(r => LOGOS[r] || '').join('+') + ' ' + (connectes.length === 2 ? 'Les deux' : 'Tous'), action: () => choisirCiblesProg(connectes) },
        { label: '↩️ Retour', action: annulerProgrammation }
    ]);
}
function choisirCiblesProg(liste, affiche) {
    cibles = new Set(liste);
    ciblesModifiees = true;
    majValidation();
    if (affiche !== null) bulle('moi', liste.map(r => (LOGOS[r] || '') + ' ' + nomReseau(r)).join(' + '));
    else bulle('agent', 'Ce sera publié sur ' + nomReseau(liste[0]) + ' (seul compte connecté).');
    demanderDate();
}
function demanderDate() {
    conv.prog = true;
    bulle('agent', '🗓️ Quand faut-il publier ?\n\nEnvoyez la date et l\'heure comme un message normal (heure de Bruxelles).\n\nExemples :\n• 15/12 18:30\n• 15/12/2026 09:00\n• demain 18h30\n• aujourd\'hui 20h\n• vendredi 12h\n\nVous avez changé d\'avis ? Cliquez sur ✓ Publier maintenant.');
    const demain = h => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(h, 0, 0, 0); return d; };
    afficherChoix([
        { label: 'Demain 9h', action: () => { bulle('moi', 'Demain 9h'); programmerPour(demain(9)); } },
        { label: 'Demain 12h', action: () => { bulle('moi', 'Demain 12h'); programmerPour(demain(12)); } },
        { label: 'Demain 18h', action: () => { bulle('moi', 'Demain 18h'); programmerPour(demain(18)); } },
        { label: '📅 Calendrier', action: ouvrirProgrammation },
        { label: '✓ Publier maintenant', valeur: 'Valider' },
        { label: '↩️ Retour', action: annulerProgrammation }
    ]);
    saisie(true, 'Ex. : demain 18h30');
}
function annulerProgrammation() {
    conv.prog = false;
    saisie(false);
    bulle('agent', 'D\'accord, rien n\'est programmé. Que voulez-vous faire de la publication ?');
    afficherChoix(ACTIONS_APERCU);
}
function programmerPour(d) {
    if (d < new Date(Date.now() + 10 * 60000)) {
        bulle('agent', 'Cette date est passée ou trop proche : choisissez un moment au moins 15 minutes plus tard.', 'err');
        return;
    }
    conv.prog = false;
    conv.donnees = { ...conv.donnees, programmeLe: d.toISOString(), fuseau: FUSEAU };
    envoyer('Programmer', null);
}

/** Lit une date tapée librement : « 15/12 18:30 », « 15/12/2026 09:00 », « demain 18h30 », « aujourd'hui 20h »,
 *  « vendredi 12h », « 18h » (aujourd'hui, ou demain si l'heure est passée). Aussi en anglais et en néerlandais. */
function lireDate(txt) {
    let s = ' ' + String(txt).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’`]/g, '\'') + ' ';
    const maintenant = new Date();
    const aujourdhui = new Date(maintenant); aujourdhui.setHours(0, 0, 0, 0);
    let jour = null, joursem = null;
    const relatifs = [
        [/\b(apres[- ]?demain|overmorgen|day after tomorrow)\b/, 2],
        [/\b(demain|tomorrow|morgen)\b/, 1],
        [/(aujourd'?hui|\bauj\b|\btoday\b|\bvandaag\b|\bce soir\b|\btonight\b|\bvanavond\b)/, 0]
    ];
    for (const [re, n] of relatifs) {
        if (re.test(s)) { jour = new Date(aujourdhui); jour.setDate(jour.getDate() + n); s = s.replace(re, ' '); break; }
    }
    if (!jour) {
        const m = s.match(/\b(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?\b/);
        if (m) {
            const j = +m[1], mo = +m[2];
            let a = m[3] ? +m[3] : aujourdhui.getFullYear();
            if (a < 100) a += 2000;
            jour = new Date(a, mo - 1, j);
            if (jour.getDate() !== j || jour.getMonth() !== mo - 1) return { erreur: 'Cette date n\'existe pas. Exemple : 15/12 18:30.' };
            if (!m[3] && jour < aujourdhui) jour.setFullYear(a + 1);
            s = s.replace(m[0], ' ');
        }
    }
    if (!jour) {
        const noms = [['dimanche', 'sunday', 'zondag'], ['lundi', 'monday', 'maandag'], ['mardi', 'tuesday', 'dinsdag'], ['mercredi', 'wednesday', 'woensdag'], ['jeudi', 'thursday', 'donderdag'], ['vendredi', 'friday', 'vrijdag'], ['samedi', 'saturday', 'zaterdag']];
        noms.forEach((mots, i) => mots.forEach(mot => { if (joursem === null && new RegExp('\\b' + mot + '\\b').test(s)) { joursem = i; s = s.replace(mot, ' '); } }));
        if (joursem !== null) { jour = new Date(aujourdhui); jour.setDate(jour.getDate() + ((joursem - jour.getDay() + 7) % 7)); }
    }
    let h = null, mi = 0;
    let t = s.match(/\b(\d{1,2})\s*(?:h|:|\.|u)\s*(\d{2})?\b/);
    if (t) { h = +t[1]; mi = t[2] ? +t[2] : 0; }
    else if ((t = s.match(/\b(\d{1,2})\s*(?:am|pm)\b/))) { h = +t[1]; }
    else if (jour && (t = s.match(/\b(\d{1,2})\b/))) { h = +t[1]; }
    if (/\dpm\b|\d\s+pm\b/.test(s) && h !== null && h < 12) h += 12;
    if (h === null) return { erreur: jour ? 'À quelle heure ? Exemple : ' + (joursem !== null ? 'vendredi 12h' : 'demain 18h30') + '.' : 'Je n\'ai pas compris la date. Exemples : 15/12 18:30 · demain 18h30 · aujourd\'hui 20h.' };
    if (h > 23 || mi > 59) return { erreur: 'Cette heure n\'existe pas. Exemple : 18h30.' };
    const d = new Date(jour || aujourdhui);
    d.setHours(h, mi, 0, 0);
    if (d <= maintenant && (!jour || joursem !== null)) d.setDate(d.getDate() + (jour ? 7 : 1)); // « 18h » déjà passé → demain ; « lundi » passé → la semaine prochaine
    return { date: d };
}

function majAideProg() {
    const v = $('prog-date').value;
    $('prog-aide').textContent = v ? 'La publication partira le ' + dateLisible(new Date(v).toISOString()) + '.' : '';
}
function confirmerProgrammation() {
    const v = $('prog-date').value;
    const d = new Date(v);
    if (!v || isNaN(d) || d < new Date(Date.now() + 10 * 60000)) {
        bulle('agent', 'Choisissez une date au moins 15 minutes dans le futur.', 'err');
        return;
    }
    bulle('moi', '📅 ' + dateLisible(d.toISOString()));
    programmerPour(d);
}

/* ---------- Choix des réseaux de publication ----------
   Seuls les réseaux connectés peuvent être choisis. Un seul connecté : il est choisi d'office.
   Plusieurs : l'agence coche ceux qu'elle veut (1, 2, 3…). Aucun : publication impossible.
   Le choix part vers n8n dans donnees.reseaux (ex. ['facebook', 'instagram']). */
/** « A », « A et B », « A, B et C ». */
const listeFr = l => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' et ' + l.at(-1);
let cibles = null;          // réseaux cochés pour l'aperçu en cours
let ciblesModifiees = false; // true dès que l'agence coche ou décoche elle-même
/* Format de diffusion : publication (fil) ou story. Proposé pour les photos, vidéos et événements ;
   part vers n8n dans donnees.diffusion ('publication' | 'story'). */
const FORMATS = [['publication', '📰 Publication'], ['story', '📱 Story']];
const storyPossible = () => ['photos', 'video', 'evenement'].includes(conv.parcours);
const diffusion = () => storyPossible() && conv.donnees.diffusion === 'story' ? 'story' : 'publication';
function choisirDiffusion(f) {
    conv.donnees = { ...conv.donnees, diffusion: f };
    majValidation();
}

function reseauxConnectes() {
    if (!reseaux) return [];
    const etat = reseaux.etat() || {};
    return reseaux.disponibles.filter(r => etat[r] && etat[r].connecte);
}
function majValidation() {
    const msg = $('apercu-bloque');
    if (!msg || $('apercu-panel').hidden) return;
    if (!reseaux) { $('btn-valider').disabled = false; msg.hidden = true; return; }
    const connectes = reseauxConnectes();
    // Tant que l'agence n'a rien touché : on coche ceux proposés par l'agent (s'ils sont connectés), sinon tous les connectés.
    if (!ciblesModifiees && reseaux.etat() !== null) {
        const prevus = ((apercuCourant && apercuCourant.reseaux) || [])
            .map(r => String(r).toLowerCase()).filter(r => connectes.includes(r));
        cibles = new Set(prevus.length ? prevus : connectes);
    }
    if (cibles) [...cibles].forEach(r => { if (!connectes.includes(r)) cibles.delete(r); });

    // Cases à cocher, une par réseau proposé
    const liste = $('cibles-liste');
    liste.innerHTML = '';
    reseaux.disponibles.forEach(r => {
        const ok = connectes.includes(r);
        const lab = document.createElement('label');
        lab.className = 'cible ' + r + (ok ? '' : ' off');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = r;
        cb.disabled = !ok;
        cb.checked = !!(ok && cibles && cibles.has(r));
        cb.addEventListener('change', () => basculerCible(r, cb.checked));
        const logo = document.createElement('span');
        logo.className = 'reseau-logo';
        logo.setAttribute('aria-hidden', 'true');
        const nom = document.createElement('span');
        nom.textContent = nomReseau(r) + (ok ? '' : ' (non connecté)');
        lab.append(cb, logo, nom);
        liste.appendChild(lab);
    });

    // Format : publication ou story (l'aperçu passe en vertical 9:16 pour une story)
    $('format-choix').hidden = !storyPossible();
    $('apercu-panel').classList.toggle('vue-story', diffusion() === 'story');
    afficherContenu(dernierContenu);
    const fl = $('format-liste');
    fl.innerHTML = '';
    if (storyPossible()) FORMATS.forEach(([f, label]) => {
        const lab = document.createElement('label');
        lab.className = 'cible';
        const rb = document.createElement('input');
        rb.type = 'radio'; rb.name = 'format'; rb.value = f; rb.checked = diffusion() === f;
        rb.addEventListener('change', () => choisirDiffusion(f));
        const nom = document.createElement('span');
        nom.textContent = label;
        lab.append(rb, nom);
        fl.appendChild(lab);
    });

    const choisis = cibles ? [...cibles] : [];
    $('post-reseaux').textContent = choisis.length ? (diffusion() === 'story' ? 'Story prévue sur : ' : 'Publication prévue sur : ') + listeFr(choisis.map(nomReseau)) : '';

    // Même choix dans la bulle Euphoria, pour ne pas avoir à chercher sur la page.
    const cc = $('conv-cibles');
    if ($('apercu-actions').hidden) { cc.hidden = true; }
    else {
        cc.hidden = false;
        cc.innerHTML = '';
        const titre = document.createElement('span');
        titre.className = 'conv-cibles-titre';
        titre.textContent = connectes.length ? 'Publier sur :' : 'Aucun réseau connecté.';
        cc.appendChild(titre);
        reseaux.disponibles.filter(r => connectes.includes(r)).forEach(r => {
            const on = cibles && cibles.has(r);
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'conv-cible ' + r + (on ? ' on' : '');
            b.setAttribute('aria-pressed', String(!!on));
            b.innerHTML = '<span class="reseau-logo" aria-hidden="true"></span><span></span>';
            b.lastChild.textContent = (on ? '✓ ' : '') + nomReseau(r);
            b.addEventListener('click', () => basculerCible(r, !on));
            cc.appendChild(b);
        });
        if (storyPossible() && connectes.length) {
            const sep = document.createElement('span');
            sep.className = 'conv-cibles-sep';
            cc.appendChild(sep);
            FORMATS.forEach(([f, label]) => {
                const on = diffusion() === f;
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'conv-cible format' + (on ? ' on' : '');
                b.setAttribute('aria-pressed', String(on));
                b.textContent = (on ? '✓ ' : '') + label;
                b.addEventListener('click', () => choisirDiffusion(f));
                cc.appendChild(b);
            });
        }
        if (!connectes.length) {
            const lien = document.createElement('button');
            lien.type = 'button';
            lien.className = 'mini-voir';
            lien.textContent = 'Connecter un compte';
            lien.addEventListener('click', () => montrerReseaux());
            cc.appendChild(lien);
        }
        basConv();
    }
    $('btn-valider').disabled = !choisis.length;
    $('btn-programmer').disabled = !choisis.length;
    msg.hidden = choisis.length > 0;
    msg.textContent = !connectes.length
        ? 'Aucun réseau n\'est connecté : connectez au moins un compte dans « Comptes connectés » pour pouvoir publier.'
        : choisis.length ? '' : 'Choisissez au moins un réseau sur lequel publier.';
}
/** Renvoie true si la publication peut partir ; sinon explique pourquoi et montre le bloc. */
async function verifierAvantPublication() {
    if (!reseaux) return true;
    await reseaux.rafraichir(60000);       // statut de moins d'une minute, sinon redemandé à n8n (met aussi les cases à jour)
    const choisis = cibles ? [...cibles] : [];
    if (choisis.length) {
        // n8n lit donnees.publication ('post' | 'story' ; sans valeur il publie les deux)
        conv.donnees = { ...conv.donnees, reseaux: choisis, diffusion: diffusion(), ...(storyPossible() ? { publication: diffusion() === 'story' ? 'story' : 'post' } : {}) };
        log((diffusion() === 'story' ? 'Story' : 'Publication') + ' demandée sur : ' + listeFr(choisis.map(nomReseau)) + '.');
        return true;
    }
    const aucun = !reseauxConnectes().length;
    bulle('agent', aucun
        ? 'Je ne peux pas publier : aucun réseau n\'est connecté. Connectez au moins un compte dans « Comptes connectés », puis validez à nouveau.'
        : 'Choisissez au moins un réseau sur lequel publier (sous l\'aperçu), puis validez à nouveau.', 'err');
    log('Validation bloquée : ' + (aucun ? 'aucun réseau connecté' : 'aucun réseau choisi') + '.', 'err');
    afficherChoix(['Valider', 'Annuler']);
    if (aucun) montrerReseaux(); else { agrandirChat(false); $('apercu-panel').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    majValidation();
    return false;
}

/** Un bouton (Présentation, Photos…) lance directement une nouvelle conversation.
 *  parAssistant : la demande vient de l'assistant, on garde les messages déjà échangés avec lui. */
function lancerAction(action, parAssistant) {
    if (conv.occupe || bloque()) return;
    if (assistant && !parAssistant) assistant.oublier();
    conv.session = nouvelleSession();
    fils.set(conv.session, parAssistant ? filAffiche() : []);
    conv.etat = null;
    conv.donnees = { ...(action.donnees || {}) };
    conv.type = action.type || action.valeur;
    conv.titre = action.label || action.valeur;
    conv.parcours = action.parcours || null;
    conv.modif = false;
    conv.prog = false;
    conv.version = 0;
    conv.depuis = 0;
    attendreFichier(null);
    retirerPiece();
    masquerApercu();
    if (!parAssistant) $('conv').innerHTML = '';
    $('btn-restart').hidden = false;
    $('chat-sub').textContent = action.label || action.valeur;
    ouvrirChat();
    document.querySelectorAll('.action-btn, .evt-btn').forEach(b => b.classList.toggle('active', b.dataset.cle === (action.cle || action.valeur)));
    log('Nouvelle demande « ' + action.valeur + ' » (' + session.user.email + ').');
    return envoyer(action.valeur, parAssistant ? null : action.label || action.valeur);
}

/** Abandonne le parcours en cours (un aperçu déjà reçu reste dans les brouillons). */
function quitterParcours() {
    masquerApercu();
    conv.session = null;
    conv.etat = null;
    conv.donnees = {};
    conv.occupe = false;
    conv.type = null;
    conv.parcours = null;
    conv.modif = false;
    conv.prog = false;
    conv.version = 0;
    conv.depuis = 0;
    attendreFichier(null);
    retirerPiece();
    $('chat-sub').textContent = 'Votre agent IA';
    afficherChoix([]);
    saisieLibre();
    document.querySelectorAll('.action-btn, .evt-btn').forEach(b => b.classList.remove('active'));
    statut('Prêt');
}
/** Retour à l'état initial : on choisit à nouveau un bouton. */
function reinitialiserConv() {
    if (assistant) assistant.oublier();
    quitterParcours();
    $('conv').innerHTML = '';
    const li = document.createElement('li');
    li.className = 'conv-vide muted';
    li.textContent = assistant ? 'Choisissez un type de publication, ou dites à Euphoria ce que vous voulez publier (🎙️).' : 'Choisissez un type de publication pour lancer l\'agent.';
    $('conv').appendChild(li);
    $('btn-restart').hidden = true;
}

function construireActions() {
    const grid = $('actions-grid');
    grid.innerHTML = '';
    (agent.actions || []).forEach(a => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'action-btn';
        b.dataset.valeur = a.valeur;
        b.dataset.cle = a.valeur;
        b.innerHTML = '<span class="action-icon" aria-hidden="true"></span><strong></strong><small></small>';
        b.querySelector('.action-icon').textContent = a.icone || '•';
        b.querySelector('strong').textContent = a.label || a.valeur;
        b.querySelector('small').textContent = a.detail || '';
        b.addEventListener('click', () => lancerAction(a));
        grid.appendChild(b);
    });
    construireEvenements();
}

/* ---------- Événements saisonniers (Saint-Nicolas, Noël, Nouvel An…) ---------- */
/** Dimanche de Pâques (algorithme de Meeus/Jones/Butcher). */
function paques(a) {
    const b = Math.floor(a / 100), c = a % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25),
        g = Math.floor((b - f + 1) / 3), h = (19 * (a % 19) + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4,
        l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor(((a % 19) + 11 * h + 22 * l) / 451),
        mois = Math.floor((h + l - 7 * m + 114) / 31), jour = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(a, mois - 1, jour);
}
/** n-ième dimanche d'un mois (mois de 1 à 12). */
function nemeDimanche(a, mois, n) {
    const d = new Date(a, mois - 1, 1);
    d.setDate(1 + ((7 - d.getDay()) % 7) + 7 * (n - 1));
    return d;
}
/** Lendemain du 4e jeudi de novembre (Black Friday). */
function blackFriday(a) {
    const d = new Date(a, 10, 1);
    d.setDate(1 + ((4 - d.getDay() + 7) % 7) + 21 + 1);
    return d;
}
/** Premier lundi après l'Épiphanie (Lundi perdu). */
function lundiPerdu(a) {
    const d = new Date(a, 0, 7);
    while (d.getDay() !== 1) d.setDate(d.getDate() + 1);
    return d;
}
function dateEvenement(e, annee) {
    if (e.regle === 'paques') { const d = paques(annee); d.setDate(d.getDate() + (e.decalage || 0)); return d; }
    if (e.regle === 'dimanche') return nemeDimanche(annee, e.mois, e.n || 1);
    if (e.regle === 'fete-meres') return nemeDimanche(annee, 5, 2);   // anciens noms de règle
    if (e.regle === 'fete-peres') return nemeDimanche(annee, 6, 2);
    if (e.regle === 'lundi-perdu') return lundiPerdu(annee);
    if (e.regle === 'black-friday') return blackFriday(annee);
    return new Date(annee, e.mois - 1, e.jour);
}
function dateIso(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function prochaineDate(e) {
    const auj = new Date(); auj.setHours(0, 0, 0, 0);
    let d;
    if (e.date) {                                   // événement local : date précise (prochaine édition)
        const [a, m, j] = String(e.date).split('-').map(Number);
        d = new Date(a, m - 1, j);
    } else {
        d = dateEvenement(e, auj.getFullYear());
        if (d < auj) d = dateEvenement(e, auj.getFullYear() + 1);
    }
    return { date: d, jours: Math.round((d - auj) / 86400000) };
}

/* ---------- Historique : brouillons et publications (barre de gauche) ----------
   Une ligne par conversation (clé = session) : enregistrée en brouillon dès qu'un aperçu arrive,
   puis passée en « publiée », « programmée » ou « rejetée ». Stockée par n8n (onglet HISTORIQUE),
   ou dans ce navigateur en simulation. Actions : historique_lister / _enregistrer / _supprimer. */
let historique = [];
const ETIQUETTES = { attente: '⏳ En attente', brouillon: '📝 Brouillon', publie: '✅ Publiée', programme: '🗓 Programmée', rejete: '✕ Rejetée', erreur: '⚠️ Échec' };
const EN_COURS = { publication: '🚀 Publication en cours', programmation: '🗓 Programmation en cours', modification: '🔄 Modification en cours', rejet: '✕ Rejet en cours' };
const etiquette = h => h.statut === 'attente' && EN_COURS[h.enCours] ? EN_COURS[h.enCours] : ETIQUETTES[h.statut] || h.statut;
/** Aperçu allégé pour l'historique : seulement des liens https (pas les photos envoyées en base64). */
function apercuLeger(a) {
    const ok = u => /^https:\/\//.test(u || '');
    const v = videoDe(a);
    return {
        titre: a.titre || '', texte: String(a.texte || '').slice(0, 3000), banniere: a.banniere || '', version: conv.version,
        images: imagesDe(a).filter(i => ok(i.url)), video: v && ok(v.url) ? v : undefined,
        sondage: a.sondage, contenu: a.contenu
    };
}
function enregistrerBrouillon(a) {
    if (!conv.session || !agent.reseauxSociaux) return;
    const ancien = historique.find(h => h.cle === conv.session);
    const { consigne, apercuActuel, programmeLe, ...donnees } = conv.donnees || {};
    const p = {
        cle: conv.session, session: conv.session, parcours: conv.parcours || '', type: conv.type || '', titre: conv.titre || conv.type || 'Publication',
        statut: 'brouillon', apercu: apercuLeger(a), donnees, cree: ancien ? ancien.cree : new Date().toISOString(), maj: new Date().toISOString()
    };
    sauverHistorique(p);
}
function majStatutHistorique(statut) {
    const h = historique.find(x => x.cle === conv.session);
    if (!h) return;
    sauverHistorique({ ...h, statut, reseaux: [...(cibles || [])], programme: statut === 'programme' ? conv.donnees.programmeLe : '', maj: new Date().toISOString() });
}
async function sauverHistorique(p) {
    const fil = fils.get(p.cle);
    if (fil && fil.length) p = { ...p, conversation: fil.slice(-FIL_MAX) };
    historique = [p, ...historique.filter(x => x.cle !== p.cle)];
    afficherHistorique();
    try { await enregistrerHistorique(p); }
    catch (e) { log('Historique non enregistré : ' + e.message + '.', 'err'); }
}
/* Historique gardé 7 jours (contrat, annexe 2). Avant suppression, chaque élément est compté dans les statistiques anonymes (auth.js). */
const SEPT_JOURS = 7 * 864e5;
/** Éléments à supprimer : dernière modification il y a plus de 7 jours (sauf une publication programmée encore à venir). */
function tropAnciens() {
    const limite = Date.now() - SEPT_JOURS;
    return historique.filter(h => {
        const d = Date.parse(h.maj || h.cree);
        if (isNaN(d) || d >= limite) return false;
        return !(h.statut === 'programme' && Date.parse(h.programme) > Date.now());
    }).map(h => h.cle);
}
async function purgerHistorique() {
    if (session && session.vue) return;     // vue admin : lecture seule
    const cles = tropAnciens();
    if (!cles.length) return;
    historique = historique.filter(h => !cles.includes(h.cle));
    afficherHistorique();
    try { await effacerHistorique(cles); log('Historique : ' + cles.length + ' élément(s) de plus de 7 jours supprimé(s).'); }
    catch (e) { log('Nettoyage de l\'historique impossible : ' + e.message + '.', 'err'); }
}
async function chargerHistorique() {
    try {
        historique = (await listerHistorique()).filter(p => p && p.cle);
        await purgerHistorique();
        await Promise.race([chargerEnvois(), wait(2000)]);   // stockage du navigateur lent ou bloqué : l'historique s'affiche quand même
    } catch (e) {
        log('Historique indisponible : ' + e.message + '.', 'err');
    }
    afficherHistorique();
    // En direct : n8n écrit le résultat d'une demande dans l'historique (En attente → Brouillons).
    try { await ecouterHistorique(recevoirHistorique, e => log('Historique en direct indisponible : ' + e.message + '.', 'err')); }
    catch (e) { log('Historique en direct indisponible : ' + e.message + '.', 'err'); }
}
/** Nouvelle version de l'historique (Firestore) : on prévient quand une demande en attente est prête. */
function recevoirHistorique(liste) {
    const avant = new Map(historique.map(h => [h.cle, h]));
    historique = liste.filter(p => p && p.cle);
    for (const h of historique) {
        if (!h.titre && completerRelancee(h)) continue;
        if (derniersEnvois.has(h.cle) && !['attente', 'erreur'].includes(h.statut)) oublierEnvoi(h.cle);
        const a = avant.get(h.cle);
        if (!a || a.statut === h.statut || a.statut !== 'attente') continue;
        const titre = h.titre || 'Votre publication';
        if (attenduesDansChat.delete(h.cle) && discussionLibre()) {
            log('Historique : « ' + titre + ' » → ' + etiquette(h) + ' (affiché dans la discussion).', h.statut === 'erreur' ? 'err' : 'ok');
            if (h.statut === 'brouillon') { chargerBrouillon(h, '✨ Votre publication est prête ! Vérifiez l\'aperçu, puis choisissez quoi en faire.'); continue; }
            bulle('agent', h.statut === 'erreur' ? '⚠️ ' + titre + ' : ' + (h.message || 'la création a échoué.').split('\n')[0] + conseilApresEchec(h.cle)
                : h.statut === 'publie' ? '✅ ' + titre + ' est publiée.'
                : h.statut === 'programme' ? '🗓 ' + titre + ' est programmée' + (h.programme ? ' pour le ' + dateLisible(h.programme) : '') + '.'
                : etiquette(h) + ' : ' + titre + '.', h.statut === 'erreur' ? 'err' : '');
            if (h.statut === 'erreur' && derniersEnvois.has(h.cle)) afficherChoix(choixApresEchec(h.cle));
            continue;
        }
        if (h.statut === 'brouillon') toast('📝 ' + titre + ' est prête : retrouvez-la dans « Brouillons ».', 'ok');
        else if (h.statut === 'erreur') toast('⚠️ ' + titre + ' : ' + (h.message || 'la création a échoué.').split('\n')[0], 'err');
        else toast(etiquette(h) + ' : ' + titre + '.', 'ok');
        log('Historique : « ' + titre + ' » → ' + etiquette(h) + '.', h.statut === 'erreur' ? 'err' : 'ok');
    }
    afficherHistorique();
    if (publicationOuverte && $('dlg-publication').open) {
        const h = historique.find(x => x.cle === publicationOuverte.cle);
        if (h && (h.statut !== publicationOuverte.statut || h.maj !== publicationOuverte.maj)) ouvrirPublication(h);
    }
}
function dateCourte(iso) {
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString('fr-BE', { day: 'numeric', month: 'short' }) + ' · ' + d.toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' });
}
function afficherHistorique() {
    const tri = (a, b) => String(b.maj || b.cree).localeCompare(String(a.maj || a.cree));
    const groupes = {
        attente: historique.filter(h => h.statut === 'attente').sort(tri),
        brouillons: historique.filter(h => h.statut === 'brouillon').sort(tri),
        publications: historique.filter(h => !['attente', 'brouillon'].includes(h.statut)).sort(tri)
    };
    for (const [nom, liste] of Object.entries(groupes)) {
        $('hist-nb-' + nom).textContent = liste.length;
        $('hist-suppr-' + nom).hidden = !liste.length;
        const ul = $('hist-' + nom);
        ul.innerHTML = '';
        if (!liste.length) {
            const li = document.createElement('li');
            li.className = 'hist-vide';
            li.textContent = nom === 'attente' ? 'Aucune demande en cours.' : nom === 'brouillons' ? 'Aucun brouillon en cours.' : 'Aucune publication pour l\'instant.';
            ul.appendChild(li);
            continue;
        }
        liste.forEach(h => {
            const li = document.createElement('li');
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'hist-item' + (h.cle === conv.session ? ' actif' : '');
            const vignette = (h.apercu && h.apercu.images && h.apercu.images[0] && h.apercu.images[0].url) || '';
            b.innerHTML = '<span class="hist-vignette" aria-hidden="true"></span><span class="hist-infos"><strong></strong><small></small><span class="hist-statut"></span></span>';
            const v = b.querySelector('.hist-vignette');
            if (vignette) { const im = document.createElement('img'); im.src = vignette; im.alt = ''; im.loading = 'lazy'; im.referrerPolicy = 'no-referrer'; v.appendChild(im); }
            else v.textContent = (h.apercu && h.apercu.video) ? '🎬' : ({ presentation: '🏠', photos: '📸', sondage: '📊', video: '🎬', evenement: '📅', avis: '⭐' })[h.parcours] || '📝';
            b.querySelector('strong').textContent = h.titre || 'Publication';
            b.querySelector('small').textContent = String((h.apercu && h.apercu.texte) || (h.statut === 'erreur' && h.message) || h.demande || '').replace(/\s+/g, ' ').slice(0, 70);
            const st = b.querySelector('.hist-statut');
            st.className = 'hist-statut ' + h.statut;
            st.textContent = etiquette(h) + ' · ' + dateCourte(h.statut === 'programme' && h.programme ? h.programme : (h.maj || h.cree));
            b.addEventListener('click', () => ouvrirPublication(h));
            li.appendChild(b);
            ul.appendChild(li);
        });
    }
}

/* Fenêtre de détail d'une publication (et « Reprendre » pour un brouillon). */
let publicationOuverte = null;
function ouvrirPublication(h) {
    publicationOuverte = h;
    const a = h.apercu || {};
    $('pub-titre').textContent = h.titre || 'Publication';
    $('pub-statut').className = 'hist-statut ' + h.statut;
    $('pub-statut').textContent = etiquette(h);
    $('pub-date').textContent = h.statut === 'programme' && h.programme ? 'Programmée pour le ' + dateLisible(h.programme)
        : h.statut === 'attente' ? 'Demandée le ' + dateLisible(h.cree || h.maj)
        : (h.statut === 'brouillon' ? 'Créé le ' : 'Mis à jour le ') + dateLisible(h.maj || h.cree) + (a.version ? ' · version ' + a.version : '');
    const media = $('pub-media');
    media.innerHTML = '';
    const vid = videoDe(a);
    if (vid) { media.className = 'post-media n1 avec-video'; media.appendChild(elementVideo(vid, 'post-video')); }
    else if (imagesDe(a).length) grillePhotos(media, imagesDe(a), 'post-media');
    else { media.className = 'post-media vide'; media.textContent = '🏠'; }
    texteAvecHashtags($('pub-texte'), a.texte || (h.statut === 'attente'
        ? '⏳ L\'agent prépare cette publication. Elle passera dans « Brouillons » dès qu\'elle sera prête (cette fenêtre se met à jour toute seule).' + (h.demande ? '\n\nVotre demande : « ' + h.demande + ' »' : '')
        : h.message || ''));
    $('pub-reseaux').textContent = (h.reseaux && h.reseaux.length) ? 'Réseaux : ' + listeFr(h.reseaux.map(nomReseau)) : '';
    afficherFil(h);
    // Un brouillon peut être repris tant que l'agent l'attend (2 jours maximum côté n8n).
    const recent = Date.now() - new Date(h.maj || h.cree).getTime() < 2 * 864e5;
    $('pub-reprendre').hidden = h.statut !== 'brouillon';
    // Relancer : possible dès qu'une création est « En attente » (si elle plante ou traîne), ou après une erreur.
    const longue = h.statut === 'attente' && Date.now() - new Date(h.maj || h.cree).getTime() > DEMANDE_BLOQUEE;
    const garde = derniersEnvois.has(h.cle);
    const relancable = garde && (h.statut === 'erreur' || (h.statut === 'attente' && !h.enCours));
    $('pub-relancer').hidden = !relancable || dejaRelancee(h.cle);
    barreRelance($('pub-relancer'), $('pub-relancer').hidden ? null : h);
    $('pub-relancer').title = h.statut === 'attente' ? 'Renvoyer la même demande (photos comprises) si elle a planté ou prend trop de temps' : 'Renvoyer la même demande, sans refaire les étapes';
    // Contacter : après une relance qui échoue aussi, ou une décision (publier, programmer, modifier) bloquée depuis plus de 10 min.
    $('pub-contacter').hidden = !((relancable && dejaRelancee(h.cle) && (h.statut === 'erreur' || longue)) || (h.enCours && longue));
    if (h.statut === 'attente' && !a.texte) {
        const aide = !$('pub-relancer').hidden ? '\n\n🔁 Si elle a planté ou prend trop de temps, vous pouvez la relancer : elle repart telle quelle.'
            : !h.enCours && !garde ? '\n\nElle a été envoyée depuis un autre navigateur ou il y a plus de 2 jours : pour la relancer, recommencez-la depuis les boutons.' : '';
        if (aide) $('pub-texte').append(aide);
    }
    $('pub-reprendre').disabled = !recent;
    $('pub-reprendre').title = recent ? '' : 'Plus de 2 jours : l\'agent n\'attend plus ce brouillon.';
    $('dlg-publication').showModal();
}
/** « 💬 Conversation » dans la fenêtre de détail : les échanges qui ont mené à cette publication. */
function afficherFil(h) {
    const fil = Array.isArray(h.conversation) && h.conversation.length ? h.conversation : (fils.get(h.cle) || []);
    const box = $('pub-conv');
    box.hidden = !fil.length;
    box.open = false;
    $('pub-conv-nb').textContent = fil.length + ' message' + (fil.length > 1 ? 's' : '');
    const ol = $('pub-conv-liste');
    ol.innerHTML = '';
    fil.forEach(m => {
        const li = document.createElement('li');
        li.className = 'bulle ' + (m.de === 'moi' ? 'moi' : 'agent');
        li.textContent = m.texte;
        const d = new Date(m.t);
        if (!isNaN(d)) li.title = d.toLocaleString('fr-BE');
        ol.appendChild(li);
    });
}
/** La discussion attend-elle quelque chose ? (sinon on peut y afficher un résultat arrivé entre-temps) */
const discussionLibre = () => !conv.occupe && !conv.etat && !(session && session.vue);
function reprendreBrouillon() {
    const h = publicationOuverte;
    if (!h || conv.occupe || bloque()) return;
    $('dlg-publication').close();
    chargerBrouillon(h, '↩️ Brouillon repris. Vérifiez l\'aperçu, puis choisissez quoi en faire.');
}
/** Met un brouillon dans la discussion, prêt à être publié, programmé, modifié ou rejeté. */
function chargerBrouillon(h, message) {
    if (assistant) assistant.oublier();
    conv.session = h.session || h.cle;
    if (!fils.has(conv.session)) fils.set(conv.session, Array.isArray(h.conversation) ? [...h.conversation] : []);
    conv.etat = 'validation';
    conv.donnees = { ...(h.donnees || {}) };
    conv.type = h.type || '';
    conv.titre = h.titre;
    conv.parcours = h.parcours || null;
    conv.modif = false; conv.prog = false; conv.depuis = 0;
    conv.version = Math.max(0, ((h.apercu && h.apercu.version) || 1) - 1);
    attendreFichier(null);
    retirerPiece();
    $('conv').innerHTML = '';
    $('btn-restart').hidden = false;
    $('chat-sub').textContent = h.titre;
    ouvrirChat();
    bulle('agent', message);
    const a = { ...(h.apercu || {}), version: (h.apercu && h.apercu.version) || 1 };
    afficherApercu(a);
    bulleApercu(a);
    afficherChoix(ACTIONS_APERCU);
    statut('En attente de votre réponse', 'run');
    log('Brouillon repris : ' + h.titre + '.');
}

/* Suppression (une publication, ou tout un groupe) avec confirmation. */
let aSupprimer = [];
let apresConfirmation = null;     // action à lancer après « Oui, supprimer » (par défaut : supprimer aSupprimer)
let siAnnulation = null;
function demanderSuppression(cles, message, { ok = null, annuler = null, titre = '⚠️ Êtes-vous sûr ?', oui = 'Oui, supprimer', non = 'Annuler', danger = true } = {}) {
    if (bloque()) { if (annuler) annuler(); return; }
    aSupprimer = cles; apresConfirmation = ok; siAnnulation = annuler;
    $('confirmer-titre').textContent = titre;
    $('confirmer-oui').textContent = oui;
    $('confirmer-oui').className = 'btn' + (danger ? ' btn-danger' : '');
    $('confirmer-non').textContent = non;
    $('confirmer-texte').textContent = message;
    $('dlg-confirmer').returnValue = '';
    $('dlg-confirmer').showModal();
}
async function supprimerHistorique() {
    const cles = aSupprimer;
    if (!cles.length) return;
    const avant = historique;
    historique = historique.filter(h => !cles.includes(h.cle));
    afficherHistorique();
    try {
        await effacerHistorique(cles);
        toast(cles.length > 1 ? cles.length + ' éléments supprimés.' : 'Élément supprimé.');
        log('Historique : ' + cles.length + ' élément(s) supprimé(s).');
    } catch (e) {
        historique = avant;
        afficherHistorique();
        toast('Suppression impossible : ' + e.message, 'err');
    }
}
function basculerHistorique(ouvrir) {
    const o = ouvrir ?? !document.body.classList.contains('historique-ouvert');
    document.body.classList.toggle('historique-ouvert', o);
    $('historique-ouvrir').setAttribute('aria-expanded', String(o));
    try { localStorage.setItem('euphoria-historique-ouvert', o ? '1' : '0'); } catch { /* rien */ }
}

/* ---------- Événements locaux (trouvés par l'IA selon la commune de l'agence) ----------
   Dans le workflow de l'agent (fusion) : actions evenements_lister / _chercher / _ajouter / _retirer.
   Sans adresse (ou en mode aperçu) : simulation, gardée dans ce navigateur. */
let evenementsLocaux = [];
let tousLesEvenements = false;
const urlEvenements = () => agent.evenementsWebhookUrl || agent.webhookUrl;
const SIMU_EVT = () => APERCU || !urlEvenements();
const CLE_SIMU_EVT = 'euphoria-evenements-locaux';
function lireSimuEvt() { try { return JSON.parse(localStorage.getItem(CLE_SIMU_EVT)) || { lieu: '', evenements: [] }; } catch { return { lieu: '', evenements: [] }; } }
function ecrireSimuEvt(v) { try { localStorage.setItem(CLE_SIMU_EVT, JSON.stringify(v)); } catch { /* stockage indisponible */ } }
async function appelEvenements(action, extra = {}) {
    if (action !== 'lister' && session && session.vue) { bloque(); throw new Error('lecture seule (vue admin)'); }
    if (SIMU_EVT()) return simulerEvenements(action, extra);
    const r = await fetch(urlEvenements(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'evenements_' + action, ...extra, agence: session.compte.agence || '', email: session.user.email, idToken: await jetonId(), source: 'espace-euphoria' })
    });
    if (!r.ok) throw await erreurN8n(r);
    return r.json();
}
async function simulerEvenements(action, { lieu, evenements, cle: cleEvt }) {
    await wait(action === 'chercher' ? 1200 : 200);
    const st = lireSimuEvt();
    const dans = jours => { const d = new Date(); d.setDate(d.getDate() + jours); return dateIso(d); };
    if (action === 'lister') return { lieu: st.lieu, evenements: st.evenements.filter(e => e.date >= dateIso(new Date())) };
    if (action === 'chercher') {
        const v = lieu || 'votre commune';
        return { lieu: v, evenements: [
            { cle: 'braderie', nom: 'Grande braderie de ' + v, date: dans(40), icone: '🛍️', description: 'Braderie annuelle dans le centre (exemple de simulation).', souhait: 'vous souhaite une excellente braderie !' },
            { cle: 'carnaval', nom: 'Carnaval de ' + v, date: dans(75), icone: '🎭', description: 'Cortège et bal du carnaval (exemple de simulation).', souhait: 'vous souhaite un joyeux carnaval !' },
            { cle: 'ducasse', nom: 'Ducasse de ' + v, date: dans(160), icone: '🎡', description: 'Fête foraine du quartier (exemple de simulation).', souhait: 'vous souhaite une belle ducasse !' }
        ] };
    }
    if (action === 'ajouter') {
        st.lieu = lieu || st.lieu;
        (evenements || []).forEach(e => { if (!st.evenements.some(x => x.cle === e.cle)) st.evenements.push(e); });
        ecrireSimuEvt(st); return { ok: true };
    }
    if (action === 'retirer') { st.evenements = st.evenements.filter(e => e.cle !== cleEvt); ecrireSimuEvt(st); return { ok: true }; }
    return { ok: false };
}
/* Les événements locaux changent rarement : la liste est gardée 10 min dans l'onglet (une exécution n8n de moins
   à chaque ouverture de la page). Ajouter ou retirer un événement vide cette mémoire. */
const cleCacheEvt = () => 'eu-evenements:' + session.user.email + ':' + (session.compte.email || '');
const oublierCacheEvt = () => { try { sessionStorage.removeItem(cleCacheEvt()); } catch { /* stockage indisponible */ } };
async function listeEvenements(neuve) {
    if (SIMU_EVT()) return appelEvenements('lister');
    try {
        const c = !neuve && JSON.parse(sessionStorage.getItem(cleCacheEvt()));
        if (c && c.rep && Date.now() - c.t < 10 * 60000) return c.rep;
    } catch { /* mémoire illisible : on redemande */ }
    const rep = await appelEvenements('lister');
    try { sessionStorage.setItem(cleCacheEvt(), JSON.stringify({ t: Date.now(), rep })); } catch { /* stockage plein */ }
    return rep;
}
async function chargerEvenementsLocaux(neuve = false) {
    try {
        const rep = await listeEvenements(neuve);
        evenementsLocaux = (rep.evenements || []).filter(e => e && e.nom && /^\d{4}-\d{2}-\d{2}$/.test(e.date || ''))
            .map(e => ({ ...e, cle: 'local-' + String(e.cle || e.nom).toLowerCase().replace(/[^a-z0-9]+/g, '-'), cleServeur: e.cle, local: true, icone: e.icone || '📍' }));
        if (rep.lieu) lieuAgence = rep.lieu;
        construireEvenements();
    } catch (e) {
        log('Événements locaux indisponibles : ' + e.message + '.', 'err');
    }
}

let minuteurEvenements = null;
function prochainsEvenements() {
    return [...(agent.evenements || []), ...evenementsLocaux]
        .map(e => ({ ...e, ...prochaineDate(e) }))
        .filter(e => e.jours >= 0 && e.jours <= 366)
        .sort((a, b) => a.jours - b.jours || (a.local ? -1 : 1));
}
function actionEvenement(e, format) {
    return {
        valeur: 'Événement', parcours: 'evenement', cle: e.cle + '-' + format, type: format === 'video' ? 'Vidéo' : 'Photos',
        label: e.icone + ' ' + e.nom + ' · ' + (format === 'video' ? 'vidéo' : 'photo'),
        donnees: { evenement: e.cle, evenementNom: e.nom, icone: e.icone, format, date: dateIso(e.date), voeux: e.voeux || '', souhait: e.souhait || '', local: !!e.local }
    };
}
function construireEvenements() {
    const liste = $('evenements-liste');
    if (!liste) return;
    liste.innerHTML = '';
    const tous = prochainsEvenements();
    const nb = agent.nbEvenements ?? 3;
    const visibles = tousLesEvenements ? tous : tous.slice(0, nb);
    $('evt-tous').hidden = tous.length <= nb;
    $('evt-tous').textContent = tousLesEvenements ? 'Afficher seulement les ' + nb + ' prochains' : 'Voir tous les événements (' + tous.length + ')';
    // Mise à jour automatique à minuit si la page reste ouverte.
    clearTimeout(minuteurEvenements);
    const minuit = new Date(); minuit.setHours(24, 0, 5, 0);
    minuteurEvenements = setTimeout(construireEvenements, minuit - new Date());
    $('evenements').hidden = false;
    // Résumé affiché quand la section est repliée : le prochain événement
    const p = tous[0];
    $('evt-prochain').textContent = p ? '· ' + p.icone + ' ' + p.nom + (p.jours === 0 ? ' aujourd\'hui' : p.jours === 1 ? ' demain' : ' dans ' + p.jours + ' jours') : '';
    visibles.forEach(e => {
        const li = document.createElement('li');
        li.className = 'evt' + (e.local ? ' evt-local' : '');
        li.innerHTML = '<span class="evt-icone" aria-hidden="true"></span><span class="evt-info"><strong></strong><small></small></span><span class="evt-boutons"></span>';
        li.querySelector('.evt-icone').textContent = e.icone;
        li.querySelector('strong').textContent = e.nom;
        if (e.local) { const t = document.createElement('span'); t.className = 'evt-tag'; t.textContent = '📍 Local'; li.querySelector('strong').appendChild(t); }
        li.querySelector('small').textContent = e.date.toLocaleDateString('fr-BE', { weekday: 'long', day: 'numeric', month: 'long' })
            + (e.jours === 0 ? ' · aujourd\'hui' : e.jours === 1 ? ' · demain' : ' · dans ' + e.jours + ' jours');
        [['photo', '📸 Photo'], ['video', '🎬 Vidéo']].forEach(([format, label]) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'btn-small evt-btn';
            b.dataset.cle = e.cle + '-' + format;
            b.textContent = label;
            b.addEventListener('click', () => lancerAction(actionEvenement(e, format)));
            li.querySelector('.evt-boutons').appendChild(b);
        });
        if (e.local) {
            const x = document.createElement('button');
            x.type = 'button';
            x.className = 'evt-retirer';
            x.textContent = '✕';
            x.title = 'Retirer cet événement local';
            x.setAttribute('aria-label', 'Retirer ' + e.nom);
            x.addEventListener('click', () => retirerEvenementLocal(e));
            li.querySelector('.evt-boutons').appendChild(x);
        }
        liste.appendChild(li);
    });
}
async function retirerEvenementLocal(e) {
    if (!confirm('Retirer « ' + e.nom + ' » de vos événements ?')) return;
    try {
        await appelEvenements('retirer', { cle: e.cleServeur || e.cle });
        oublierCacheEvt();
        evenementsLocaux = evenementsLocaux.filter(x => x.cle !== e.cle);
        construireEvenements();
        toast('« ' + e.nom + ' » retiré.');
        log('Événement local retiré : ' + e.nom + '.');
    } catch (err) { toast('Impossible de retirer cet événement.', 'err'); }
}

/* Fenêtre « Ajouter un événement local » : l'agence saisit elle-même l'événement (nom, date, icône).
   Il est enregistré par n8n comme les autres (action « evenements_ajouter »). */
let lieuAgence = '';
function ouvrirEvenementsLocaux() {
    if (bloque()) return;
    $('form-evenements').reset();
    $('evt-etat').textContent = '';
    $('evt-ajouter').disabled = false;
    const auj = new Date(), max = new Date();
    max.setDate(max.getDate() + 366);
    $('evt-date').min = dateIso(auj);
    $('evt-date').max = dateIso(max);
    $('dlg-evenements').showModal();
    $('evt-nom').focus();
}
async function ajouterEvenementsLocaux() {
    const nom = $('evt-nom').value.trim().replace(/\s+/g, ' ');
    const date = $('evt-date').value;
    const etat = $('evt-etat');
    if (nom.length < 3) { etat.textContent = '⚠️ Indiquez le nom de l\'événement.'; $('evt-nom').focus(); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { etat.textContent = '⚠️ Choisissez la date de l\'événement.'; $('evt-date').focus(); return; }
    if (date < $('evt-date').min || date > $('evt-date').max) { etat.textContent = '⚠️ La date doit être dans les 12 prochains mois.'; $('evt-date').focus(); return; }
    const deja = [...(agent.evenements || []), ...evenementsLocaux].some(e => e.nom.toLowerCase() === nom.toLowerCase());
    if (deja) { etat.textContent = '⚠️ « ' + nom + ' » est déjà dans vos événements.'; $('evt-nom').focus(); return; }
    const slug = String(nom).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const evt = { cle: slug + '-' + date, nom, date, icone: $('evt-icone').value || '📍', description: $('evt-description').value.trim(),
        souhait: 'vous souhaite une belle fête : ' + nom + ' !', voeux: '', source: '' };
    $('evt-ajouter').disabled = true;
    etat.textContent = 'Enregistrement…';
    try {
        await appelEvenements('ajouter', { lieu: lieuAgence, evenements: [evt] });
        $('dlg-evenements').close();
        toast('📍 « ' + nom + ' » ajouté à vos événements.');
        log('Événement local ajouté : ' + nom + ' (' + date + ').', 'ok');
        await chargerEvenementsLocaux(true);
    } catch (e) {
        etat.textContent = '⚠️ Ajout impossible (' + e.message + ').';
        $('evt-ajouter').disabled = false;
    }
}

/* ---------- Fichier joint dans la conversation (photo ou vidéo) ----------
   n8n demande un fichier en renvoyant fichier: 'image' ou fichier: 'video' ; le bouton 📎 apparaît alors.
   La photo est réduite (1600 px max, JPEG) avant l'envoi. La vidéo, elle, ne passe pas par n8n (limité à 16 Mo) :
   n8n ouvre un dépôt Google Drive (action « video_televersement »), le navigateur y envoie la vidéo directement,
   puis le message part avec donnees.videoDriveId. */
const PHOTO_MAX = 1600;
const PHOTO_MIN = 400;   // plus petit côté accepté, en pixels
const VIDEO_MAX_MO = 500;
/** Dépose la vidéo sur Google Drive via un dépôt ouvert par n8n. Renvoie l'identifiant du fichier Drive. */
async function deposerVideo(f, bulleAttente) {
    let r;
    try { r = await fetch(agent.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'video_televersement', agent: cle, nom: f.nom, type: f.type, taille: f.taille, sessionId: conv.session,
            agence: session.compte.agence || '', email: session.user.email, idToken: await jetonId(), source: 'espace-euphoria' })
    }); } catch (e) { throw new Error('ouverture du dépôt vidéo impossible (' + e.message + ')'); }
    if (!r.ok) throw new Error('ouverture du dépôt vidéo : réponse ' + r.status + ' de n8n');
    let rep;
    try { rep = await r.json(); } catch { throw new Error('ouverture du dépôt vidéo : réponse vide ou illisible de n8n'); }
    if (!rep.url) throw new Error('ouverture du dépôt vidéo : ' + (rep.erreur || 'n8n n\'a pas renvoyé d\'adresse de dépôt'));
    const debut = performance.now();
    return new Promise((ok, ko) => {
        const x = new XMLHttpRequest();
        x.open('PUT', rep.url);
        x.upload.onprogress = e => {
            if (!e.lengthComputable) return;
            const pc = Math.round(e.loaded / e.total * 100);
            statut('Envoi de la vidéo… ' + pc + ' %', 'run');
            bulleAttente.className = bulleAttente.className.replace(/\btyping\b/, '').trim();
            bulleAttente.textContent = '📤 Envoi de la vidéo… ' + pc + ' %';
        };
        x.onload = () => {
            if (x.status !== 200 && x.status !== 201) return ko(new Error('Google Drive a refusé la vidéo (' + x.status + ')'));
            try {
                const id = JSON.parse(x.responseText).id;
                log('Vidéo déposée sur Google Drive en ' + Math.round((performance.now() - debut) / 1000) + ' s.', 'ok');
                ok(id);
            } catch { ko(new Error('réponse de Google Drive illisible')); }
        };
        x.onerror = () => ko(new Error('envoi de la vidéo interrompu (connexion ou autorisation Google Drive)'));
        x.send(f.file);
    });
}
function attendreFichier(type) {
    conv.fichierAttendu = type;
    $('conv-joindre').hidden = !type;
    if (!type) { retirerPiece(); return; }
    // 'media' : photo OU vidéo (événement en vidéo)
    const video = type === 'video', media = type === 'media';
    $('conv-fichier').accept = video ? 'video/mp4,video/quicktime,video/webm' : media ? 'image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm' : 'image/jpeg,image/png,image/webp';
    $('conv-fichier').multiple = type === 'images';
    $('conv-joindre').title = video ? 'Joindre une vidéo' : media ? 'Joindre une photo ou une vidéo' : type === 'images' ? 'Joindre les photos du bien' : 'Joindre une photo';
    $('conv-joindre').setAttribute('aria-label', $('conv-joindre').title);
}
function lireFichier(f) {
    return new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ko(new Error('fichier illisible')); r.readAsDataURL(f); });
}
function dureeVideo(url) {
    return new Promise(ok => {
        const v = document.createElement('video');
        v.preload = 'metadata';
        v.onloadedmetadata = () => ok(isFinite(v.duration) ? v.duration : null);
        v.onerror = () => ok(null);
        v.src = url;
    });
}
function dureeLisible(s) {
    if (!s) return '';
    s = Math.round(s);
    return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + String(s % 60).padStart(2, '0');
}
function retirerPiece() {
    conv.piece = null;
    $('conv-piece').hidden = true;
    $('conv-fichier').value = '';
    $('conv-piece-video').removeAttribute('src');
    $('conv-photos').hidden = true;
    $('conv-photos').innerHTML = '';
}
/** Remet un fichier déjà lu en pièce jointe (envoi raté, ou demande corrigée avec l'assistant). */
function remettrePiece(fichier) {
    conv.piece = fichier;
    if (fichier.video) $('conv-piece-video').src = fichier.dataUrl; else $('conv-piece-img').src = fichier.dataUrl;
    $('conv-piece-nom').textContent = fichier.photos ? nomPhotos(fichier.photos.length) : fichier.nom;
    $('conv-piece-img').hidden = !!fichier.video;
    $('conv-piece-video').hidden = !fichier.video;
    $('conv-piece').hidden = false;
    if (fichier.photos) afficherPhotos();
}
async function compresserPhoto(f, max = PHOTO_MAX) {
    const url = URL.createObjectURL(f);
    try {
        const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error('image illisible')); i.src = url; });
        if (Math.min(img.naturalWidth, img.naturalHeight) < PHOTO_MIN)
            throw Object.assign(new Error('photo trop petite'), { code: 'trop-petite', taille: img.naturalWidth + ' × ' + img.naturalHeight });
        const r = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * r);
        c.height = Math.round(img.naturalHeight * r);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const dataUrl = c.toDataURL('image/jpeg', 0.85);
        return { nom: f.name.replace(/\.[^.]+$/, '') + '.jpg', type: 'image/jpeg', base64: dataUrl.split(',')[1], dataUrl, largeur: c.width, hauteur: c.height };
    } finally {
        URL.revokeObjectURL(url);
    }
}
const nomPhotos = n => '📸 ' + n + ' photo' + (n > 1 ? 's' : '') + (n < PHOTOS_MIN ? ' (encore ' + (PHOTOS_MIN - n) + ' minimum)' : '') + ' · la 1re (⭐) sera la première photo affichée sur la publication';
/** Présentation : les photos choisies s'ajoutent aux précédentes (de PHOTOS_MIN à PHOTOS_MAX). Plus légères (1280 px) : elles partent toutes ensemble. */
async function choisirPhotosBien(fichiers) {
    const deja = conv.piece && conv.piece.photos ? conv.piece.photos : [];
    const bons = fichiers.filter(f => /^image\/(jpeg|png|webp)$/.test(f.type) && f.size <= 20 * 1024 * 1024);
    if (bons.length < fichiers.length) toast('Certaines photos ont été ignorées (JPG, PNG ou WebP, 20 Mo maximum).', 'err');
    const place = PHOTOS_MAX - deja.length;
    if (bons.length > place) toast('Maximum ' + PHOTOS_MAX + ' photos : les suivantes ont été ignorées.', 'err');
    $('conv-fichier').value = '';
    try {
        const nouvelles = [];
        let petites = 0;
        for (const f of bons.slice(0, Math.max(0, place))) {
            try { nouvelles.push(await compresserPhoto(f, 1280)); }
            catch (e) { if (e.code !== 'trop-petite') throw e; petites++; }
        }
        if (petites) toast(petites + ' photo' + (petites > 1 ? 's ignorées' : ' ignorée') + ' : trop petite' + (petites > 1 ? 's' : '') + ' (au moins ' + PHOTO_MIN + ' px de côté).', 'err');
        const photos = [...deja, ...nouvelles];
        if (!photos.length) return;
        majPhotos(photos);
        $('conv-input').focus({ preventScroll: true });
        if (assistant) assistant.apresFichier();
    } catch (e) {
        toast('Impossible de lire une des photos.', 'err');
    }
}
/** Photos de la présentation : la 1re est la couverture ; l'ordre ici est celui envoyé à l'agent. */
function majPhotos(photos, focus) {
    if (!photos.length) { retirerPiece(); return; }
    conv.piece = { ...photos[0], photos };
    $('conv-piece-video').hidden = true;
    $('conv-piece').hidden = false;
    afficherPhotos(focus);
}
function deplacerPhoto(de, vers, act) {
    const p = [...conv.piece.photos];
    if (vers < 0 || vers >= p.length || de === vers) return;
    const [x] = p.splice(de, 1);
    p.splice(vers, 0, x);
    majPhotos(p, act ? { i: vers, act } : null);
}
/** Agrandit une photo (clic sur une vignette). */
function zoomPhoto(src, legende) {
    let d = $('photo-zoom');
    if (!d) {
        d = document.createElement('dialog');
        d.id = 'photo-zoom';
        d.className = 'photo-zoom';
        d.innerHTML = '<img alt=""><p></p>';
        d.addEventListener('click', () => d.close());
        document.body.appendChild(d);
    }
    d.querySelector('img').src = src;
    d.querySelector('img').alt = legende;
    d.querySelector('p').textContent = legende + ' · cliquez pour fermer';
    d.showModal();
}
/* Déplacement des vignettes à la souris ou au doigt (événements « pointer », sans le glisser-déposer
   du navigateur qui fait clignoter l'image fantôme). La vignette suit le pointeur ; au lâcher, elle prend
   la place de la vignette visée. Un simple clic (sans bouger) agrandit la photo. */
let glisse = null;   // { li, de, x, y, actif }
function initGlisserPhotos(box) {
    if (box.dataset.glisser) return;
    box.dataset.glisser = '1';
    const cibleSous = (x, y, sauf) => {
        let best = null, dist = Infinity;
        box.querySelectorAll('.conv-photo').forEach(li => {
            if (li === sauf) return;
            const r = li.getBoundingClientRect();
            const d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
            if (d < dist) { dist = d; best = li; }
        });
        // Assez près d'une vignette (moins d'une vignette de distance), sinon pas de cible
        return best && dist < best.getBoundingClientRect().width ? best : null;
    };
    const marquer = li => box.querySelectorAll('.conv-photo').forEach(x => x.classList.toggle('cible', x === li));
    box.addEventListener('pointerdown', e => {
        const li = e.target.closest('.conv-photo');
        if (!li || e.target.closest('button') || e.button > 0) return;
        glisse = { li, de: Number(li.dataset.i), x: e.clientX, y: e.clientY, actif: false };
        try { li.setPointerCapture(e.pointerId); } catch { /* pointeur déjà relâché */ }
    });
    box.addEventListener('pointermove', e => {
        if (!glisse) return;
        const dx = e.clientX - glisse.x, dy = e.clientY - glisse.y;
        if (!glisse.actif && Math.hypot(dx, dy) < 6) return;      // petit mouvement = clic
        glisse.actif = true;
        glisse.li.classList.add('glisse');
        glisse.li.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
        marquer(cibleSous(e.clientX, e.clientY, glisse.li));
    });
    const finir = e => {
        if (!glisse) return;
        const g = glisse;
        glisse = null;
        g.li.style.transform = '';
        g.li.classList.remove('glisse');
        if (!g.actif) {
            if (e.type === 'pointerup' && e.target.closest('img')) { const im = g.li.querySelector('img'); zoomPhoto(im.src, im.alt); }
            return;
        }
        const cible = e.type === 'pointerup' ? cibleSous(e.clientX, e.clientY, g.li) : null;
        marquer(null);
        if (cible) deplacerPhoto(g.de, Number(cible.dataset.i));
    };
    box.addEventListener('pointerup', finir);
    box.addEventListener('pointercancel', finir);
}
function afficherPhotos(focus) {
    const box = $('conv-photos');
    const photos = conv.piece && conv.piece.photos;
    box.innerHTML = '';
    box.hidden = !photos;
    if (!photos) return;
    $('conv-piece-img').hidden = true;
    $('conv-piece-nom').textContent = nomPhotos(photos.length);
    $('conv-piece-nom').title = photos.length > 1 ? 'Glissez une photo ou utilisez ◀ ▶ pour changer l\'ordre ; cliquez pour agrandir' : '';
    initGlisserPhotos(box);
    photos.forEach((p, i) => {
        const li = document.createElement('li');
        li.className = 'conv-photo' + (i === 0 ? ' couverture' : '');
        li.dataset.i = i;
        const legende = i === 0 ? 'Photo 1 (couverture)' : 'Photo ' + (i + 1);
        li.innerHTML = '<img alt=""><span class="conv-photo-num"></span><div class="conv-photo-btns">'
            + '<button type="button" data-act="g">◀</button><button type="button" data-act="d">▶</button><button type="button" data-act="x">✕</button></div>';
        const img = li.querySelector('img');
        img.src = p.dataUrl;
        img.alt = legende;
        img.title = 'Glisser pour déplacer · cliquer pour agrandir';
        img.draggable = false;
        li.querySelector('.conv-photo-num').textContent = i === 0 ? '⭐ 1' : String(i + 1);
        if (i === 0) li.title = 'Première photo affichée sur la publication';
        const [g, d, x] = li.querySelectorAll('button');
        g.disabled = i === 0; g.title = i === 1 ? 'Mettre en couverture' : 'Avancer'; g.setAttribute('aria-label', legende + ' : ' + g.title.toLowerCase());
        d.disabled = i === photos.length - 1; d.title = 'Reculer'; d.setAttribute('aria-label', legende + ' : reculer');
        x.title = 'Retirer cette photo'; x.setAttribute('aria-label', 'Retirer la ' + legende.toLowerCase());
        g.addEventListener('click', () => deplacerPhoto(i, i - 1, 'g'));
        d.addEventListener('click', () => deplacerPhoto(i, i + 1, 'd'));
        x.addEventListener('click', () => majPhotos(photos.filter((_, k) => k !== i)));
        // Glisser-déposer (ordinateur) ; sur téléphone, les flèches font la même chose
        box.appendChild(li);
    });
    if (focus) {
        const b = box.querySelector('[data-i="' + focus.i + '"] [data-act="' + focus.act + '"]');
        (b && !b.disabled ? b : box.querySelector('[data-i="' + focus.i + '"] img')).focus();
    }
}
/* Glisser-déposer des photos / vidéos depuis l'ordinateur (en plus du bouton 📎) : on peut lâcher le fichier n'importe où sur la page. */
const avecFichiers = e => !!e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
const depotPossible = () => !!conv.fichierAttendu && !conv.occupe && !$('conv-joindre').disabled && !(session && session.vue);
function texteDepot() {
    if (session && session.vue) return '🔒 Vue admin : lecture seule';
    if (!conv.fichierAttendu) return 'Choisissez d\'abord un type de publication : je vous demanderai la photo au bon moment.';
    if (conv.occupe || $('conv-joindre').disabled) return '⏳ Patientez, l\'agent travaille…';
    return conv.fichierAttendu === 'video' ? '🎬 Déposez votre vidéo ici' : conv.fichierAttendu === 'media' ? '📎 Déposez votre photo ou votre vidéo ici' : conv.fichierAttendu === 'images' ? '📸 Déposez les photos du bien ici' : '📎 Déposez votre photo ici';
}
function initDepotFichiers() {
    let profondeur = 0;
    const cacher = () => { profondeur = 0; $('conv-depot').hidden = true; };
    document.addEventListener('dragenter', e => {
        if (!avecFichiers(e)) return;
        e.preventDefault();
        if (profondeur++ === 0) {
            if ($('conv-panel').hidden && depotPossible()) ouvrirChat();
            $('conv-depot-texte').textContent = texteDepot();
            $('conv-depot').classList.toggle('refus', !depotPossible());
            $('conv-depot').hidden = $('conv-panel').hidden;
        }
    });
    document.addEventListener('dragover', e => {
        if (!avecFichiers(e)) return;
        e.preventDefault();             // sinon le navigateur ouvre le fichier à la place de la page
        e.dataTransfer.dropEffect = depotPossible() ? 'copy' : 'none';
    });
    document.addEventListener('dragleave', e => { if (avecFichiers(e) && --profondeur <= 0) cacher(); });
    document.addEventListener('drop', e => {
        if (!avecFichiers(e)) return;
        e.preventDefault();
        cacher();
        const fichiers = [...e.dataTransfer.files];
        if (!fichiers.length) return;
        if (!depotPossible()) { toast(texteDepot(), 'err'); return; }
        ouvrirChat();
        if (conv.fichierAttendu !== 'images' && fichiers.length > 1) toast('Une seule ' + (conv.fichierAttendu === 'video' ? 'vidéo' : conv.fichierAttendu === 'media' ? 'photo ou vidéo' : 'photo') + ' à cette étape : j\'ai gardé la première.');
        choisirPhoto(fichiers);
    });
    window.addEventListener('blur', cacher);
}
async function choisirPhoto(deposes) {
    const liste = Array.isArray(deposes) ? deposes : [...$('conv-fichier').files];
    if (conv.fichierAttendu === 'images') return choisirPhotosBien(liste);
    const f = liste[0];
    if (!f) return;
    const video = conv.fichierAttendu === 'video' || (conv.fichierAttendu === 'media' && /^video\//.test(f.type));
    if (video) {
        if (!/^video\/(mp4|quicktime|webm)$/.test(f.type)) { toast('Choisissez une vidéo MP4, MOV ou WebM.', 'err'); retirerPiece(); return; }
        if (f.size > VIDEO_MAX_MO * 1024 * 1024) { toast('Vidéo trop lourde (' + VIDEO_MAX_MO + ' Mo maximum).', 'err'); retirerPiece(); return; }
    } else {
        if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { toast('Choisissez une photo JPG, PNG ou WebP.', 'err'); retirerPiece(); return; }
        if (f.size > 20 * 1024 * 1024) { toast('Photo trop lourde (20 Mo maximum).', 'err'); retirerPiece(); return; }
    }
    try {
        if (video) {
            // Pas de lecture en base64 (vidéo lourde) : aperçu local, le fichier est envoyé à l'envoi du message.
            const dataUrl = URL.createObjectURL(f);
            const duree = await dureeVideo(dataUrl);
            conv.piece = { nom: f.name, type: f.type, taille: f.size, dataUrl, video: true, duree, file: f };
            $('conv-piece-video').src = dataUrl;
            $('conv-piece-nom').textContent = f.name + ' · ' + [dureeLisible(duree), (f.size / 1048576).toFixed(1).replace('.', ',') + ' Mo'].filter(Boolean).join(' · ');
        } else {
            conv.piece = await compresserPhoto(f);
            $('conv-piece-img').src = conv.piece.dataUrl;
            $('conv-piece-nom').textContent = f.name;
        }
        $('conv-piece-img').hidden = video;
        $('conv-piece-video').hidden = !video;
        $('conv-piece').hidden = false;
        $('conv-input').focus({ preventScroll: true });
        if (assistant) assistant.apresFichier();
    } catch (e) {
        toast(e.code === 'trop-petite'
            ? 'Photo trop petite (' + e.taille + ' px) : il faut au moins ' + PHOTO_MIN + ' px de côté.'
            : video ? 'Impossible de lire cette vidéo.' : 'Impossible de lire cette photo.', 'err');
        retirerPiece();
    }
}

/** Erreur lisible pour une réponse n8n en échec (401 = accès refusé par la vérification du compte). */
async function erreurN8n(r) {
    if (r.status === 401) {
        let j = {};
        try { j = await r.json(); } catch { /* rien */ }
        const e = new Error('accès refusé : ' + (j.raison || 'reconnectez-vous'));
        e.code = 'acces-refuse';
        return e;
    }
    return new Error('Réponse ' + r.status + ' de n8n');
}

/* ---------- Admin : agent utilisé pour les tests ----------
   Le choix est gardé pour l'onglet (sessionStorage) ; en changer recharge la page pour tout repartir proprement. */
async function choixAgentTest() {
    const cleTest = 'euphoria-test-agent-' + cle;
    const defaut = agent.webhookUrl;
    // Par défaut, l'admin teste en simulation : rien ne part vers n8n ni sur les réseaux tant qu'il ne choisit pas un vrai workflow.
    let choix = 'simulation';
    try { choix = sessionStorage.getItem(cleTest) || 'simulation'; } catch { /* rien */ }
    let comptes = [];
    try { comptes = await listerComptes(); } catch (e) { console.warn('Comptes indisponibles :', e.message); }
    // Comptes (agences ET admins) qui ont leur propre workflow pour cet agent ; le sien en premier
    const moi = String(session.user.email || '').toLowerCase();
    const agences = comptes.filter(c => !c.rattache && /^https:\/\//.test(String(((c.agents || {})[cle] || {}).webhook || '').trim()))
        .sort((a, b) => (b.email === moi) - (a.email === moi));
    if (choix === 'simulation') agent.webhookUrl = '';
    else if (choix !== 'defaut') {
        const c = agences.find(x => x.email === choix);
        if (c) agent.webhookUrl = c.agents[cle].webhook.trim(); else { choix = 'simulation'; agent.webhookUrl = ''; }   // agence introuvable : retour à la simulation
    }
    const fin = u => u ? '…' + u.replace(/^https:\/\/[^/]+/, '').slice(-28) : '';
    const box = document.createElement('div');
    box.className = 'test-agent';
    box.innerHTML = '<label>🧪 Agent utilisé pour les tests <select id="test-agent"></select></label><small id="test-agent-info"></small>';
    const sel = box.querySelector('select');
    const opt = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); };
    opt('defaut', '⚙️ Agent par défaut du site' + (defaut ? ' (' + fin(defaut) + ')' : ''));
    agences.forEach(c => opt(c.email, (c.email === moi ? '👤 Mon compte — mon workflow' : (c.role === 'admin' ? '🛠️ ' : '🏢 ') + (c.agence || c.email) + (c.role === 'admin' ? ' (admin)' : '') + ' — son workflow') + ' (' + fin(c.agents[cle].webhook) + ')'));
    opt('simulation', '🧪 Simulation (sans n8n, rien n\'est publié)');
    sel.value = choix;
    const info = box.querySelector('small');
    info.textContent = choix === 'simulation' ? 'Réponses simulées dans le navigateur : idéal pour tester l\'interface.'
        : choix === 'defaut' ? (agences.length ? 'Workflow commun. ' + agences.length + ' agence(s) ont leur propre workflow.' : 'Aucune agence n\'a de workflow propre pour cet agent (réglable dans l\'admin → Gérer).')
        : choix === moi ? '⚠️ Les tests passent par votre propre workflow : une publication validée partira sur les réseaux qui y sont connectés.'
        : '⚠️ Les tests passent par le workflow de ce compte : une publication validée partira sur ses réseaux connectés.';
    box.classList.toggle('alerte', choix !== 'defaut' && choix !== 'simulation');
    sel.addEventListener('change', () => {
        try { sessionStorage.setItem(cleTest, sel.value); } catch { /* rien */ }
        location.reload();
    });
    document.querySelector('.agent-actions').after(box);
    log('Tests : ' + sel.options[sel.selectedIndex].textContent + '.');
}

/* ---------- Assistant vocal « Parler à Euphoria » (voir js/assistant.js) ---------- */
/** Envoie ce que l'agence a dit ou écrit ; n8n transcrit, comprend et renvoie la demande. */
async function appelerAssistant(corps) {
    if (APERCU || !agent.webhookUrl) return (await import('./assistant-simule.js')).repondre(corps);
    const ctrl = new AbortController();
    const minuteur = setTimeout(() => ctrl.abort(), DELAI_MAX);
    try {
        const r = await fetch(agent.webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action: 'assistant', agent: cle, ...corps, agence: session.compte.agence || '', email: session.user.email,
                idToken: await jetonId(), source: 'espace-euphoria', date: new Date().toISOString()
            }),
            signal: ctrl.signal
        });
        if (!r.ok) throw await erreurN8n(r);
        return await r.json();
    } catch (e) {
        if (e.name === 'AbortError') throw new Error('n8n n\'a pas répondu à temps');
        throw e;
    } finally {
        clearTimeout(minuteur);
    }
}
function demarrerAssistant() {
    assistant = initAssistant({
        $, conv, bulle, toast, log, bloque, envoyer, lancerAction, quitterParcours, programmerPour, demanderDate, dateLisible, dateIso, remettrePiece, ouvrirChat, afficherChoix, remplirSaisie, saisie,
        appeler: appelerAssistant,
        apercu: () => apercuCourant,
        agence: () => (session.compte && session.compte.agence) || '',
        evenements: prochainsEvenements,
        actionEvenement: (cleEvt, format) => { const e = prochainsEvenements().find(x => x.cle === cleEvt); return e && actionEvenement(e, format); },
        actionParcours: parcours => (agent.actions || []).find(x => x.parcours === parcours),
        choisirFichier: () => $('conv-fichier').click(),
        viderSaisie: () => { $('conv-input').value = ''; ajusterSaisie(); },
        ouvrirSaisie: () => { if (!conv.etat) saisieLibre(); },
        ajouterChoix: c => {
            // Bouton principal en premier, sans doublon ; les exemples proposés par l'agent restent derrière.
            const box = $('conv-choix');
            box.querySelectorAll('.chip-principal').forEach(b => b.remove());
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'chip chip-principal';
            b.textContent = c.label;
            b.addEventListener('click', c.action);
            box.prepend(b);
        },
        choixApercu: () => afficherChoix(ACTIONS_APERCU),
        retourApercu: annulerProgrammation,
        ciblesLisibles: () => listeFr([...(cibles || [])].map(nomReseau)),
        /** Réseaux cités par l'agence : on coche ceux qui sont connectés. Aucun cité : on ne touche à rien. */
        choisirCibles: liste => {
            const ok = reseauxConnectes().filter(r => liste.includes(r));
            if (!ok.length) return;
            cibles = new Set(ok);
            ciblesModifiees = true;
            majValidation();
        }
    });
    reinitialiserConv();
}

/* ---------- Démarrage ---------- */
async function init() {
    // Compte modifié par l'admin (voir auth.js) : la page ne se recharge pas au milieu d'une génération ou d'un parcours.
    window.euphoriaOccupee = () => !!(conv.occupe || conv.etat || (assistant && assistant.enAttente()));
    session = await exigerCompte();
    if (session.compte.role === 'admin' && !session.vue) installerCloche();
    if (!session.vue) { initTraces(session.user.email); tracer('Ouvre l\'agent « ' + ((AGENTS[cle] || {}).nom || cle) + ' »'); }
    $('user-email').textContent = session.user.email;
    $('logout').addEventListener('click', deconnecter);
    if (APERCU) $('back').href = 'espace.html' + location.search.replace(/agent=[^&]*&?/, '').replace(/[?&]$/, '');
    if (session.vue) {
        const retour = 'espace.html?vue=' + encodeURIComponent(session.compte.email);
        bandeauVue(session.compte, session.vue, retour);
        $('back').href = retour + (APERCU ? '&apercu=admin' : '');
    }

    if (!agent) {
        $('agent-nom').textContent = 'Agent introuvable';
        $('agent-intro').textContent = 'Cet agent n\'existe pas ou n\'est pas encore disponible.';
        document.querySelector('.agent-actions').hidden = true;
        document.querySelectorAll('.panel').forEach(p => { p.hidden = true; });
        document.body.classList.remove('loading');
        return;
    }
    // Adresse n8n propre à l'agence, saisie dans l'admin (comptes/{email}.agents.{agent}.webhook) ; sinon celle du code.
    const webhookAgence = String(((session.compte.agents || {})[cle] || {}).webhook || '').trim();
    if (/^https:\/\//.test(webhookAgence)) agent.webhookUrl = webhookAgence;
    // Admin : choisir quel agent (workflow n8n) utiliser pour tester — celui par défaut, celui d'une agence, ou la simulation
    if (session.compte.role === 'admin' && !session.vue) await choixAgentTest();
    // Agent non inclus dans le contrat (ou contrat expiré) : retour à l'espace client.
    if (!accesAgent(session.compte, cle).ok) {
        const reste = location.search.slice(1).split('&').filter(p => p && !p.startsWith('agent=') && !p.startsWith('refus=')).join('&');
        location.replace('espace.html?refus=' + encodeURIComponent(cle) + (reste ? '&' + reste : ''));
        return;
    }
    document.title = agent.nom + ' | EuphorIA';
    $('agent-icon').textContent = agent.icone;
    $('agent-nom').textContent = agent.nom;
    $('agent-intro').textContent = agent.intro;
    if (APERCU || !agent.webhookUrl) {
        $('apercu-note').innerHTML = agent.mode === 'conversation'
            ? '<strong>Mode simulation</strong> — cet agent n\'est pas encore relié à n8n : les réponses et les aperçus sont fictifs.'
            : '<strong>Mode simulation</strong> — cet agent n\'est pas encore relié à n8n : le test affiche un journal fictif.';
        $('apercu-note').hidden = false;
    }
    if (agent.mode === 'conversation') {
        $('pipeline-panel').hidden = true;
        $('chat-launcher').hidden = false;
        $('chat-launcher').addEventListener('click', () => { if ($('conv-panel').hidden) ouvrirChat(); else reduireChat(); });
        $('chat-min').addEventListener('click', reduireChat);
        $('chat-agrandir').addEventListener('click', () => agrandirChat(!$('conv-panel').classList.contains('grand')));
        $('chat-fond').addEventListener('click', () => agrandirChat(false));
        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape' || $('conv-panel').hidden || document.querySelector('dialog[open]')) return;
            if ($('conv-panel').classList.contains('grand')) agrandirChat(false); else reduireChat();
        });
        $('btn-test').hidden = true;
        $('journal').innerHTML = '<li class="muted">Les échanges avec l\'agent s\'afficheront ici.</li>';
        // Le journal et la pastille d'état ne servent qu'à EuphorIA : visibles pour l'admin (y compris en vue d'une agence),
        // cachés pour les agences, qui suivent tout dans la discussion.
        const voitTechnique = session.compte.role === 'admin' || !!session.vue;
        $('journal-panel').hidden = !voitTechnique;
        document.querySelector('.agent-actions').hidden = !voitTechnique;
        $('actions-panel').hidden = false;
        construireActions();
        $('evt-tous').addEventListener('click', () => { tousLesEvenements = !tousLesEvenements; construireEvenements(); });
        $('evt-locaux').addEventListener('click', ouvrirEvenementsLocaux);
        $('evt-nom').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ajouterEvenementsLocaux(); } });
        $('evt-ajouter').addEventListener('click', ajouterEvenementsLocaux);
        chargerEvenementsLocaux();
        // Historique (barre de gauche)
        $('historique').hidden = false;
        $('historique-ouvrir').hidden = false;
        // La barre passe par-dessus la page : ouverte d'office seulement s'il y a la place à gauche du contenu centré (1100 px)
        const assezDePlace = () => window.innerWidth >= 1680;
        let ouvert = assezDePlace();
        try { const v = localStorage.getItem('euphoria-historique-ouvert'); if (v !== null) ouvert = v === '1' && assezDePlace(); } catch { /* rien */ }
        basculerHistorique(ouvert);
        $('historique-ouvrir').addEventListener('click', e => { e.stopPropagation(); basculerHistorique(); });
        // Sur un écran plus petit, un clic en dehors de la barre la referme
        document.addEventListener('click', e => {
            if (assezDePlace() || !document.body.classList.contains('historique-ouvert')) return;
            if (e.target.closest('#historique, dialog')) return;
            document.body.classList.remove('historique-ouvert');
            $('historique-ouvrir').setAttribute('aria-expanded', 'false');
        });
        $('historique-fermer').addEventListener('click', () => basculerHistorique(false));
        $('hist-suppr-brouillons').addEventListener('click', () => {
            const cles = historique.filter(h => h.statut === 'brouillon').map(h => h.cle);
            demanderSuppression(cles, (cles.length > 1 ? 'Supprimer les ' + cles.length + ' brouillons ? Ils disparaîtront' : 'Supprimer le brouillon ? Il disparaîtra') + ' de l\'historique. Cette action est définitive.');
        });
        $('hist-suppr-attente').addEventListener('click', () => {
            const cles = historique.filter(h => h.statut === 'attente').map(h => h.cle);
            demanderSuppression(cles, (cles.length > 1 ? 'Retirer les ' + cles.length + ' demandes en attente de l\'historique ?' : 'Retirer la demande en attente de l\'historique ?') + ' Une création déjà lancée peut quand même réapparaître quand elle sera prête.');
        });
        $('hist-suppr-publications').addEventListener('click', () => {
            const cles = historique.filter(h => !['attente', 'brouillon'].includes(h.statut)).map(h => h.cle);
            demanderSuppression(cles, (cles.length > 1 ? 'Supprimer les ' + cles.length + ' publications de l\'historique ? Elles restent en ligne' : 'Supprimer la publication de l\'historique ? Elle reste en ligne') + ' sur Instagram et Facebook : seule la trace sur le site est effacée. Cette action est définitive.');
        });
        $('pub-supprimer').addEventListener('click', () => {
            const h = publicationOuverte; if (!h) return;
            $('dlg-publication').close();
            demanderSuppression([h.cle], h.statut === 'brouillon'
                ? 'Supprimer ce brouillon ? Cette action est définitive.'
                : 'Supprimer cette publication de l\'historique ? Elle reste en ligne sur les réseaux. Cette action est définitive.');
        });
        $('pub-reprendre').addEventListener('click', reprendreBrouillon);
        $('pub-relancer').addEventListener('click', () => publicationOuverte && relancerEnvoi(publicationOuverte.cle));
        $('pub-contacter').addEventListener('click', () => publicationOuverte && contacterEuphoria(publicationOuverte.cle));
        $('dlg-confirmer').addEventListener('close', () => {
            const ok = $('dlg-confirmer').returnValue === 'ok', action = ok ? apresConfirmation : siAnnulation;
            apresConfirmation = siAnnulation = null;
            if (action) action(); else if (ok) supprimerHistorique();
        });
        chargerHistorique();
        initVisionneuse();
        initOngletsApercu();
        // Section « Événements à venir » repliable (état retenu par le navigateur)
        const replierEvenements = ouvert => {
            $('evt-replier').setAttribute('aria-expanded', String(ouvert));
            $('evenements-corps').hidden = !ouvert;
            $('evenements').classList.toggle('replie', !ouvert);
            try { localStorage.setItem('euphoria-evenements-ouverts', ouvert ? '1' : '0'); } catch { /* rien */ }
        };
        $('evt-replier').addEventListener('click', () => replierEvenements($('evt-replier').getAttribute('aria-expanded') !== 'true'));
        try { replierEvenements(localStorage.getItem('euphoria-evenements-ouverts') !== '0'); } catch { replierEvenements(true); }
        if (agent.reseauxSociaux) reseaux = initReseaux({ agent, cle, session, jetonId, simulation: APERCU || !agent.webhookUrl, log, toast, onChange: majValidation, lectureSeule: !!session.vue });
        $('btn-restart').addEventListener('click', reinitialiserConv);
        $('btn-valider').addEventListener('click', () => envoyer('Valider', '✓ Publier maintenant'));
        $('btn-annuler').addEventListener('click', () => envoyer('Annuler', '✕ Rejeter'));
        $('btn-modifier').addEventListener('click', demanderModification);
        $('btn-programmer').addEventListener('click', demanderProgrammation);
        $('edit-texte').addEventListener('input', () => { $('edit-compteur').textContent = $('edit-texte').value.length; });
        $('dlg-modifier').addEventListener('close', () => { if ($('dlg-modifier').returnValue === 'ok') enregistrerModification(); });
        $('prog-date').addEventListener('input', majAideProg);
        $('dlg-programmer').addEventListener('close', () => { if ($('dlg-programmer').returnValue === 'ok') confirmerProgrammation(); });
        $('conv-joindre').addEventListener('click', () => $('conv-fichier').click());
        $('conv-fichier').addEventListener('change', () => choisirPhoto());
        initDepotFichiers();
        $('conv-piece-suppr').addEventListener('click', retirerPiece);
        $('conv-form').addEventListener('submit', e => {
            e.preventDefault();
            const texte = $('conv-input').value.trim();
            if (assistant && assistant.enAttente()) return;        // l'assistant répond : on garde le texte tapé
            $('conv-input').value = '';
            ajusterSaisie();
            // Pas de parcours en cours : le message s'adresse à l'assistant.
            if (assistant && !conv.etat && !conv.occupe) { if (texte && !bloque()) assistant.ecrire(texte); } else envoyer(texte);
        });
        // Entrée = envoyer ; Maj + Entrée = retour à la ligne.
        $('conv-input').addEventListener('keydown', e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('conv-form').requestSubmit(); }
        });
        $('conv-input').addEventListener('input', ajusterSaisie);
        suivreBasConv();
        $('btn-clear').addEventListener('click', () => { $('journal').innerHTML = ''; });
        if (agent.assistantVocal && !session.vue) demarrerAssistant();
        document.body.classList.remove('loading');
        return;
    }
    construire();
    $('btn-test').addEventListener('click', lancerTest);
    $('btn-clear').addEventListener('click', () => { if (!enCours) { reinitialiser(); statut('Prêt'); } });
    document.body.classList.remove('loading');
}
init().catch(e => { if (e.message !== 'redir') { console.error(e); location.replace('connexion.html?erreur=inconnu'); } });
