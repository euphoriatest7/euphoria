/* EuphorIA — données de l'espace client (V3) : documents, demandes, réglages, statistiques.
   Firestore :
     comptes/{email}/documents/{id} = { titre, type: 'devis'|'contrat'|'rgpd'|'facture'|'autre', url, date, montant, ajoute }
     demandes/{id} = { email, agence, type: 'modification'|'probleme'|'contact', sujet, message, agent, urgence,
                       statut: 'nouveau'|'en_cours'|'resolu', reponse, reponduLe, luAdmin, luAgence, dernierDe, cree, maj }
       « message » = premier message de la discussion ; « reponse » = dernière réponse d'EuphorIA (e-mail, export)
     demandes/{id}/messages/{id} = { de: 'agence'|'admin', auteur, texte, cree } — la suite de la discussion
     config/notifications = { emailAdmin }
   En mode aperçu, tout est simulé dans le navigateur (localStorage). */
import { APERCU, outilsFirebase, emailDonnees, emailConnecte, lectureSeule, jetonId, supprimerCompte, noterInvitation, PREFIXE_STATS } from './auth.js';
import { NOTIFICATIONS_URL } from './firebase-config.js';
import { dernieresTraces, tracer } from './traces.js';

const lireLS = (cle, defaut) => { try { return JSON.parse(localStorage.getItem(cle)) ?? defaut; } catch { return defaut; } };
const ecrireLS = (cle, v) => { try { localStorage.setItem(cle, JSON.stringify(v)); } catch { /* stockage plein */ } };
const maintenant = () => new Date().toISOString();
const propre = o => JSON.parse(JSON.stringify(o));      // Firestore refuse « undefined »
function refuserSiLecture() { if (lectureSeule()) { const e = new Error('lecture seule (vue admin)'); e.code = 'lecture-seule'; throw e; } }

export const TYPES_DOCUMENT = {
    devis: { nom: 'Devis', icone: '🧾' },
    contrat: { nom: 'Contrat', icone: '✍️' },
    rgpd: { nom: 'Accord de traitement des données (RGPD)', icone: '🛡️' },
    facture: { nom: 'Facture', icone: '💶' },
    autre: { nom: 'Autre document', icone: '📄' }
};
export const TYPES_DEMANDE = {
    modification: { nom: 'Demande de modification', court: 'Modification', icone: '✏️' },
    probleme: { nom: 'Signalement d\'un problème', court: 'Problème', icone: '🛠️' },
    contact: { nom: 'Question à EuphorIA', court: 'Contact', icone: '💬' }
};
export const STATUTS_DEMANDE = {
    nouveau: { nom: 'Reçue', icone: '📨' },
    en_cours: { nom: 'En cours', icone: '⏳' },
    resolu: { nom: 'Résolue', icone: '✅' }
};

/* ---------- Documents (ajoutés par l'admin, lus par l'agence) ---------- */
const CLE_DOCS = email => 'euphoria-docs-' + email;
export async function listerDocuments(email) {
    email = email || await emailDonnees();
    if (APERCU) return lireLS(CLE_DOCS(email), email === 'contact@agence-exemple.be' ? [
        { id: 'd1', titre: 'Contrat de service — formule Essentiel', type: 'contrat', url: 'https://drive.google.com/', date: '2026-01-05', ajoute: '2026-01-05T10:00:00Z' },
        { id: 'd2', titre: 'Facture novembre 2026', type: 'facture', url: 'https://drive.google.com/', date: '2026-11-30', montant: 149, ajoute: '2026-11-30T10:00:00Z' }
    ] : []);
    const { db, S } = await outilsFirebase();
    const snap = await S.getDocs(S.collection(db, 'comptes', email, 'documents'));
    return snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => String(b.date || b.ajoute).localeCompare(String(a.date || a.ajoute)));
}
export async function enregistrerDocument(email, d) {
    const doc = propre({ titre: String(d.titre || '').trim(), type: TYPES_DOCUMENT[d.type] ? d.type : 'autre', url: String(d.url || '').trim(),
        date: d.date || maintenant().slice(0, 10), ...(d.montant ? { montant: Number(d.montant) } : {}), ajoute: d.ajoute || maintenant() });
    if (APERCU) {
        const l = await listerDocuments(email);
        const id = d.id || 'd' + Date.now();
        ecrireLS(CLE_DOCS(email), [{ id, ...doc }, ...l.filter(x => x.id !== id)]);
        return id;
    }
    const { db, S } = await outilsFirebase();
    if (d.id) { await S.setDoc(S.doc(db, 'comptes', email, 'documents', d.id), doc); return d.id; }
    return (await S.addDoc(S.collection(db, 'comptes', email, 'documents'), doc)).id;
}
export async function supprimerDocument(email, id) {
    if (APERCU) { ecrireLS(CLE_DOCS(email), (await listerDocuments(email)).filter(x => x.id !== id)); return; }
    const { db, S } = await outilsFirebase();
    await S.deleteDoc(S.doc(db, 'comptes', email, 'documents', id));
}

/* ---------- Demandes (modification, problème, contact) ---------- */
const CLE_DEM = 'euphoria-demandes';
function demandesApercu() {
    return lireLS(CLE_DEM, [
        { id: 'q1', email: 'contact@agence-exemple.be', agence: 'Agence Exemple', type: 'probleme', sujet: 'La vidéo ne se publie pas', message: 'Bonjour, ma vidéo de la villa à Tournai reste bloquée sur « montage en cours » depuis hier.', agent: 'reseaux', urgence: 'haute',
          statut: 'en_cours', reponse: 'Bonjour, nous regardons cela aujourd\'hui. Le montage a été relancé.', reponduLe: new Date(Date.now() - 36e5).toISOString(), luAdmin: true, luAgence: false, cree: new Date(Date.now() - 864e5).toISOString(), maj: new Date(Date.now() - 36e5).toISOString() },
        { id: 'q2', email: 'info@immo-demo.be', agence: 'Immo Démo', type: 'contact', sujet: 'Renouvellement du contrat', message: 'Notre contrat est arrivé à échéance, comment le renouveler ?', urgence: 'normale',
          statut: 'nouveau', reponse: '', luAdmin: false, luAgence: true, cree: new Date(Date.now() - 2 * 36e5).toISOString(), maj: new Date(Date.now() - 2 * 36e5).toISOString() }
    ]);
}
/** L'agence envoie une demande ; la notification e-mail part ensuite via n8n. */
export async function creerDemande({ type, sujet, message, agent, urgence }, compte) {
    refuserSiLecture();
    // email = la personne qui écrit ; compte = le compte principal de son agence (partagé entre ses utilisateurs)
    const email = await emailConnecte(), agence = await emailDonnees();
    const d = propre({ email, compte: agence, agence: compte.agence || '', type: TYPES_DEMANDE[type] ? type : 'contact', sujet: String(sujet || '').trim().slice(0, 140),
        message: String(message || '').trim().slice(0, 5000), agent: agent || '', urgence: urgence === 'haute' ? 'haute' : 'normale',
        statut: 'nouveau', reponse: '', luAdmin: false, luAgence: true, cree: maintenant(), maj: maintenant(),
        // Problème : les 20 dernières actions sur le site, pour aider au diagnostic
        ...(type === 'probleme' ? { traces: dernieresTraces(20), navigateur: navigator.userAgent.slice(0, 200) } : {}) });
    tracer('Envoie une demande « ' + (TYPES_DEMANDE[d.type] || {}).court + ' » : ' + d.sujet);
    if (APERCU) { const id = 'q' + Date.now(); ecrireLS(CLE_DEM, [{ id, ...d }, ...demandesApercu()]); return { id, ...d }; }
    const { db, S } = await outilsFirebase();
    const id = (await S.addDoc(S.collection(db, 'demandes'), d)).id;
    notifier('demande_notifier', id).catch(e => console.warn('Notification e-mail non envoyée :', e.message));
    return { id, ...d };
}
/** Demande au Google Apps Script d'envoyer l'e-mail à l'adresse réglée par l'admin.
    Le script relit la demande et l'adresse dans Firestore avec le jeton de l'agence : on n'envoie que l'identifiant.
    « text/plain » + « no-cors » : appel simple accepté par Apps Script, sans réponse à lire. */
async function notifier(action, id) {
    if (!NOTIFICATIONS_URL) return;
    await fetch(NOTIFICATIONS_URL, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, demandeId: id, idToken: await jetonId() }) });
}
export async function mesDemandes() {
    // Toutes les demandes de l'agence : « compte » (tous ses utilisateurs) + anciennes demandes sans « compte »
    const agence = await emailDonnees();
    if (APERCU) return demandesApercu().filter(d => d.compte === agence || d.email === agence);
    const { db, S } = await outilsFirebase();
    const col = S.collection(db, 'demandes');
    const [a, b] = await Promise.all([S.getDocs(S.query(col, S.where('compte', '==', agence))), S.getDocs(S.query(col, S.where('email', '==', agence)))]);
    const toutes = new Map([...a.docs, ...b.docs].map(d => [d.id, { id: d.id, ...d.data() }]));
    return [...toutes.values()].sort((x, y) => String(y.maj).localeCompare(String(x.maj)));
}
/** Agence : suit ses demandes en direct (nouvelle réponse, statut). Renvoie une fonction pour arrêter le suivi. */
export function ecouterMesDemandes(rappel, erreur = () => {}) {
    if (APERCU) {
        let avant = null;
        return repeter(async () => { const l = await mesDemandes(), t = JSON.stringify(l); if (t !== avant) { avant = t; rappel(l); } });
    }
    let fini = false;
    const arrets = [], parts = [null, null];
    Promise.all([outilsFirebase(), emailDonnees()]).then(([{ db, S }, agence]) => {
        if (fini) return;
        ['compte', 'email'].forEach((champ, i) => arrets.push(S.onSnapshot(S.query(S.collection(db, 'demandes'), S.where(champ, '==', agence)), snap => {
            parts[i] = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            if (parts.includes(null)) return;
            const toutes = new Map([...parts[0], ...parts[1]].map(d => [d.id, d]));
            rappel([...toutes.values()].sort((x, y) => String(y.maj).localeCompare(String(x.maj))));
        }, erreur)));
    }).catch(erreur);
    return () => { fini = true; arrets.forEach(a => a()); };
}

/* ---------- Discussion d'une demande ---------- */
const CLE_MSG = 'euphoria-messages';      // aperçu : { idDemande: [messages] }
const repeter = (f, ms = 1500) => { f(); const t = setInterval(f, ms); return () => clearInterval(t); };
const parDate = (a, b) => String(a.cree).localeCompare(String(b.cree));
/** Toute la discussion : premier message, ancienne réponse (demandes d'avant la discussion), puis les messages. */
export function filDiscussion(d, messages = []) {
    const fil = [{ id: 'premier', de: 'agence', auteur: d.email, texte: d.message || '', cree: d.cree }];
    if (d.reponse && !messages.some(m => m.de === 'admin')) fil.push({ id: 'reponse', de: 'admin', auteur: '', texte: d.reponse, cree: d.reponduLe || d.maj });
    return [...fil, ...messages].sort(parDate);
}
/** Suit en direct les messages d'une demande. Renvoie une fonction pour arrêter le suivi. */
export function ecouterMessages(id, rappel, erreur = () => {}) {
    if (APERCU) {
        let avant = null;
        return repeter(() => { const l = lireLS(CLE_MSG, {})[id] || [], t = JSON.stringify(l); if (t !== avant) { avant = t; rappel(l); } });
    }
    let fini = false, arret = () => {};
    outilsFirebase().then(({ db, S }) => {
        if (fini) return;
        arret = S.onSnapshot(S.query(S.collection(db, 'demandes', id, 'messages'), S.orderBy('cree')),
            snap => rappel(snap.docs.map(m => ({ id: m.id, ...m.data() }))), erreur);
    }).catch(erreur);
    return () => { fini = true; arret(); };
}
/** Écrit un message dans la discussion (cote : 'agence' ou 'admin') et met la demande à jour pour l'autre côté.
    « messages » = ceux déjà affichés. Renvoie les champs modifiés de la demande. */
export async function envoyerMessage(d, cote, texte, messages = []) {
    refuserSiLecture();
    texte = String(texte || '').trim().slice(0, 5000);
    if (!texte) throw new Error('message vide');
    const quand = maintenant(), admin = cote === 'admin';
    // L'agence peut lire ce document : pour un admin, seul le début de son adresse (son prénom) y figure
    const moi = await emailConnecte();
    const nouveaux = [{ de: admin ? 'admin' : 'agence', auteur: admin ? moi.split('@')[0].split(/[._-]/)[0] : moi, texte, cree: quand }];
    // Réponse écrite avant l'arrivée des discussions : on la garde dans le fil, « reponse » va être remplacée
    if (admin && d.reponse && !messages.some(m => m.de === 'admin')) nouveaux.unshift({ de: 'admin', auteur: '', texte: d.reponse, cree: d.reponduLe || d.maj || d.cree });
    const ch = { maj: quand, dernierDe: admin ? 'admin' : 'agence', ...(admin
        ? { reponse: texte, reponduLe: quand, luAgence: false, luAdmin: true, ...((d.statut || 'nouveau') === 'nouveau' ? { statut: 'en_cours' } : {}) }
        : { luAdmin: false, luAgence: true, ...(d.statut === 'resolu' ? { statut: 'en_cours' } : {}) }) };
    if (APERCU) {
        const tous = lireLS(CLE_MSG, {});
        tous[d.id] = [...(tous[d.id] || []), ...nouveaux.map((m, i) => ({ id: 'm' + Date.now() + i, ...m }))];
        ecrireLS(CLE_MSG, tous);
        ecrireLS(CLE_DEM, demandesApercu().map(x => x.id === d.id ? { ...x, ...ch } : x));
        return ch;
    }
    const { db, S } = await outilsFirebase();
    const lot = S.writeBatch(db);
    nouveaux.forEach(m => lot.set(S.doc(S.collection(db, 'demandes', d.id, 'messages')), m));
    lot.update(S.doc(db, 'demandes', d.id), ch);
    await lot.commit();
    // E-mail aux admins seulement s'ils avaient tout lu : pas un e-mail par message
    if (!admin && d.luAdmin) notifier('message_notifier', d.id).catch(e => console.warn('Notification e-mail non envoyée :', e.message));
    return ch;
}
/** L'agence a-t-elle lu la dernière réponse ? (évite un e-mail si elle a la discussion sous les yeux) */
export async function luParAgence(id) {
    if (APERCU) return !!(demandesApercu().find(d => d.id === id) || {}).luAgence;
    const { db, S } = await outilsFirebase();
    const s = await S.getDoc(S.doc(db, 'demandes', id));
    return s.exists() && s.data().luAgence === true;
}
/** Messages d'une demande ; liste vide si les règles Firestore des discussions ne sont pas encore publiées. */
async function docsMessages(db, S, id) {
    try { return (await S.getDocs(S.collection(db, 'demandes', id, 'messages'))).docs; }
    catch (e) { if (e.code !== 'permission-denied') throw e; console.warn('Messages illisibles (règle « messages » ?)'); return []; }
}
const avecMessages = (db, S, demandes) => Promise.all(demandes.map(async d => ({ ...d, messages: (await docsMessages(db, S, d.id)).map(m => ({ id: m.id, ...m.data() })).sort(parDate) })));
const demandesApercuCompletes = () => { const m = lireLS(CLE_MSG, {}); return demandesApercu().map(d => ({ ...d, messages: m[d.id] || [] })); };
function oublierMessagesApercu(ids) { const m = lireLS(CLE_MSG, {}); ids.forEach(i => delete m[i]); ecrireLS(CLE_MSG, m); }

/** Admin : suit en direct les demandes non lues (cloche). Renvoie une fonction pour arrêter le suivi. */
export function ecouterNonLues(rappel) {
    if (APERCU) {
        const lire = () => rappel(demandesApercu().filter(d => !d.luAdmin).sort((a, b) => String(b.maj || b.cree).localeCompare(String(a.maj || a.cree))));
        lire();
        const t = setInterval(lire, 3000);
        return () => clearInterval(t);
    }
    let arret = () => {};
    outilsFirebase().then(({ db, S }) => {
        arret = S.onSnapshot(S.query(S.collection(db, 'demandes'), S.where('luAdmin', '==', false)),
            snap => rappel(snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => String(b.maj || b.cree).localeCompare(String(a.maj || a.cree)))),
            e => console.warn('Suivi des demandes indisponible :', e.message));
    });
    return () => arret();
}
export async function toutesDemandes() {
    if (APERCU) return demandesApercu();
    const { db, S } = await outilsFirebase();
    const snap = await S.getDocs(S.query(S.collection(db, 'demandes'), S.orderBy('cree', 'desc'), S.limit(500)));
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
/** Admin : change le statut. Le changement est signalé à l'agence (luAgence = false). */
export async function majDemande(id, { statut }, avant = {}) {
    const ch = { maj: maintenant(), luAdmin: true };
    if (statut && STATUTS_DEMANDE[statut]) ch.statut = statut;
    if (ch.statut && ch.statut !== avant.statut) ch.luAgence = false;
    if (APERCU) { ecrireLS(CLE_DEM, demandesApercu().map(d => d.id === id ? { ...d, ...ch } : d)); return; }
    const { db, S } = await outilsFirebase();
    await S.updateDoc(S.doc(db, 'demandes', id), ch);
}
export async function supprimerDemande(id) {
    if (APERCU) { ecrireLS(CLE_DEM, demandesApercu().filter(d => d.id !== id)); oublierMessagesApercu([id]); const n = lireLS(CLE_NOTES, {}); delete n[id]; ecrireLS(CLE_NOTES, n); return; }
    const { db, S } = await outilsFirebase();
    // Firestore ne supprime pas les messages avec la demande : on les efface d'abord
    await Promise.all((await docsMessages(db, S, id)).map(m => S.deleteDoc(m.ref)));
    await S.deleteDoc(S.doc(db, 'demandes', id));
    await S.deleteDoc(S.doc(db, 'notesDemandes', id)).catch(() => {});
}
/** Marque comme lue côté admin ('admin') ou côté agence ('agence'). */
export async function marquerLue(id, cote) {
    const champ = cote === 'admin' ? 'luAdmin' : 'luAgence';
    if (cote === 'agence' && lectureSeule()) return;
    if (APERCU) { ecrireLS(CLE_DEM, demandesApercu().map(d => d.id === id ? { ...d, [champ]: true } : d)); return; }
    const { db, S } = await outilsFirebase();
    await S.updateDoc(S.doc(db, 'demandes', id), { [champ]: true });
}

/* ---------- Réglages admin (adresse qui reçoit les e-mails de demandes) ---------- */
export async function lireConfig() {
    if (APERCU) return lireLS('euphoria-config', { emailAdmin: 'contact@euphor-ia.be' });
    const { db, S } = await outilsFirebase();
    const snap = await S.getDoc(S.doc(db, 'config', 'notifications'));
    return snap.exists() ? snap.data() : {};
}
export async function enregistrerConfig(c) {
    const data = {};
    if (c.emailAdmin !== undefined) data.emailAdmin = String(c.emailAdmin || '').trim().toLowerCase();
    if (c.rappels !== undefined) data.rappels = c.rappels;     // { actif, paliers: [30, 7, 0], agences }
    if (APERCU) { ecrireLS('euphoria-config', { ...lireLS('euphoria-config', {}), ...data }); return; }
    const { db, S } = await outilsFirebase();
    await S.setDoc(S.doc(db, 'config', 'notifications'), { ...data, maj: maintenant() }, { merge: true });
}

/* ---------- Statistiques : historique sur une période ---------- */
/** Historique d'un compte sur les « jours » derniers jours (l'admin peut passer l'e-mail d'une agence).
    avecStats : ajoute les éléments déjà supprimés (plus de 7 jours), reconstitués à partir des compteurs anonymes
    ({ _stat: true, parcours, statut, reseaux, apercu.version, cree } — sans texte ni image). Pour les statistiques uniquement. */
export async function historiquePeriode(jours, email, avecStats = false) {
    const depuis = new Date(Date.now() - jours * 864e5).toISOString();
    if (APERCU) {
        let l = email ? [] : lireLS('euphoria-historique', []);
        if (!l.length) l = historiqueExemple(email);
        return l.filter(h => String(h.cree || h.maj) >= depuis);
    }
    const { db, S } = await outilsFirebase();
    const col = S.collection(db, 'comptes', email || await emailDonnees(), 'historique');
    const snap = await S.getDocs(S.query(col, S.where('cree', '>=', depuis), S.orderBy('cree', 'desc'), S.limit(2000)));
    const liste = snap.docs.map(d => ({ cle: d.id, ...d.data() }));
    if (!avecStats) return liste;
    const mois = [], d = new Date(depuis), fin = new Date();
    d.setDate(1);
    while (d <= fin) { mois.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')); d.setMonth(d.getMonth() + 1); }
    const docs = await Promise.all(mois.map(m => S.getDoc(S.doc(col, PREFIXE_STATS + m)).catch(() => null)));
    let n = 0;
    docs.forEach(s => {
        if (!s || !s.exists()) return;
        const { mois: m = '', compteurs = {} } = s.data();
        Object.entries(compteurs).forEach(([cle, nb]) => {
            const [jj, parcours, statut, reseaux, versions, depuisPhoto] = cle.split('|');
            const cree = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, Number(jj), 12).toISOString();
            if (cree < depuis) return;
            for (let i = 0; i < Math.min(Number(nb) || 0, 5000); i++) liste.push({ cle: 'stat' + (n++), _stat: true, parcours, type: parcours, statut,
                reseaux: reseaux ? reseaux.split('+') : undefined, apercu: { version: Number(versions) || 1 },
                donnees: depuisPhoto === '1' ? { source: 'photo' } : {}, cree, maj: cree });
        });
    });
    return liste;
}
/** Données d'exemple pour l'aperçu des statistiques. */
function historiqueExemple(email = '') {
    const types = [['Présentation', 'presentation'], ['Photos', 'photos'], ['Vidéo', 'video'], ['Sondage', 'sondage'], ['Avis clients', 'avis']];
    const statuts = ['publie', 'publie', 'publie', 'programme', 'brouillon', 'rejete'];
    const res = ['facebook', 'instagram'];
    let graine = 7 + [...email].reduce((s, c) => s + c.charCodeAt(0), 0) % 1000;
    const hasard = () => { graine = (graine * 9301 + 49297) % 233280; return graine / 233280; };
    return Array.from({ length: email ? 20 + graine % 50 : 64 }, (_, i) => {
        const cree = new Date(Date.now() - hasard() * 95 * 864e5);
        const statut = statuts[Math.floor(hasard() * statuts.length)];
        const [type, parcours] = types[Math.floor(hasard() * types.length)];
        return { cle: 'x' + i, type, parcours, statut, cree: cree.toISOString(), maj: new Date(cree.getTime() + hasard() * 2 * 864e5).toISOString(),
            reseaux: hasard() > .3 ? res : [res[Math.floor(hasard() * 2)]], apercu: { version: 1 + Math.floor(hasard() * 3) } };
    });
}

/* ---------- Admin : suppression complète d'un compte (RGPD) ----------
   Supprime : comptes/{email} et ses sous-collections (historique, documents, reglages),
   ses demandes, puis son utilisateur Firebase Authentication (via le Google Apps Script). */
const reglagesApercu = email => { const c = lireLS(CLE_COORD, {})[email]; return c ? [{ id: 'coordonnees', ...c }] : []; };
const SOUS_COLLECTIONS = ['historique', 'documents', 'reglages'];
/** Toutes les données d'un compte, pour l'export avant suppression. */
export async function donneesCompte(email) {
    if (APERCU) {
        const compte = { email };
        return { exporteLe: maintenant(), compte, historique: [], documents: await listerDocuments(email), reglages: reglagesApercu(email), demandes: demandesApercuCompletes().filter(d => d.email === email) };
    }
    const { db, S } = await outilsFirebase();
    const lire = async nom => (await S.getDocs(S.collection(db, 'comptes', email, nom))).docs.map(d => ({ id: d.id, ...d.data() }));
    const [compte, historique, documents, reglages, demandes] = await Promise.all([
        S.getDoc(S.doc(db, 'comptes', email)).then(d => d.exists() ? { email: d.id, ...d.data() } : null),
        lire('historique'), lire('documents'), lire('reglages'),
        S.getDocs(S.query(S.collection(db, 'demandes'), S.where('email', '==', email))).then(s => avecMessages(db, S, s.docs.map(d => ({ id: d.id, ...d.data() }))))
    ]);
    return { exporteLe: maintenant(), compte, historique, documents, reglages, demandes };
}
export async function supprimerCompteComplet(email, progression = () => {}) {
    email = String(email).toLowerCase();
    const res = { firestore: false, authentification: 'inconnue' };
    if (APERCU) {
        progression('Suppression des données…');
        ecrireLS(CLE_DOCS(email), []);
        const co = lireLS(CLE_COORD, {}); delete co[email]; ecrireLS(CLE_COORD, co);
        oublierMessagesApercu(demandesApercu().filter(d => d.email === email).map(d => d.id));
        ecrireLS(CLE_DEM, demandesApercu().filter(d => d.email !== email));
        await supprimerCompte(email);
        res.firestore = true; res.authentification = 'simulation';
        return res;
    }
    const { db, S } = await outilsFirebase();
    const effacer = async refs => {
        for (let i = 0; i < refs.length; i += 400) {
            const lot = S.writeBatch(db);
            refs.slice(i, i + 400).forEach(r => lot.delete(r));
            await lot.commit();
        }
    };
    for (const nom of SOUS_COLLECTIONS) {
        progression('Suppression : ' + nom + '…');
        await effacer((await S.getDocs(S.collection(db, 'comptes', email, nom))).docs.map(d => d.ref));
    }
    // Utilisateur supplémentaire : ses demandes appartiennent à l'agence, on les garde.
    const ce = await S.getDoc(S.doc(db, 'comptes', email));
    if (!(ce.exists() && ce.data().rattache)) {
        progression('Suppression : demandes…');
        const col = S.collection(db, 'demandes');
        const dem = [...(await S.getDocs(S.query(col, S.where('email', '==', email)))).docs, ...(await S.getDocs(S.query(col, S.where('compte', '==', email)))).docs];
        const ids = [...new Set(dem.map(d => d.id))];
        for (const i of ids) await effacer((await docsMessages(db, S, i)).map(m => m.ref));     // discussions
        await effacer(ids.map(i => S.doc(db, 'demandes', i)));
        await effacer(ids.map(i => S.doc(db, 'notesDemandes', i)));     // notes internes de ces demandes
        progression('Suppression : erreurs des agents…');
        await effacer((await S.getDocs(S.query(S.collection(db, 'erreurs'), S.where('compte', '==', email)))).docs.map(d => d.ref));
        progression('Suppression : fiche agence…');
        await S.deleteDoc(S.doc(db, 'fiches', email));
    }
    progression('Suppression : compte…');
    await S.deleteDoc(S.doc(db, 'comptes', email));
    res.firestore = true;
    // Utilisateur Firebase Authentication : seul un serveur peut le supprimer → Google Apps Script
    progression('Suppression : connexion (Firebase Authentication)…');
    if (!NOTIFICATIONS_URL) { res.authentification = 'manuel'; return res; }
    try {
        const r = await fetch(NOTIFICATIONS_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action: 'compte_supprimer', email, idToken: await jetonId() }) });
        const j = await r.json();
        res.authentification = j.ok ? (j.absent ? 'absent' : 'supprime') : 'manuel';
        if (!j.ok) res.erreurAuth = j.erreur || '';
    } catch (e) { res.authentification = 'manuel'; res.erreurAuth = e.message; }
    return res;
}

/* ---------- Journal des actions admin (audit) ----------
   Firestore : journal/{id} = { qui, quand, action, cible, details } — ajout seulement, jamais modifié ni supprimé. */
export const ACTIONS_JOURNAL = {
    compte_cree: { nom: 'Compte créé', icone: '➕', groupe: 'comptes' },
    compte_modifie: { nom: 'Compte modifié', icone: '✏️', groupe: 'comptes' },
    role: { nom: 'Rôle changé', icone: '🛡️', groupe: 'comptes' },
    acces: { nom: 'Accès activé / suspendu', icone: '🔌', groupe: 'comptes' },
    contrat: { nom: 'Contrat modifié', icone: '📦', groupe: 'contrats' },
    compte_supprime: { nom: 'Compte supprimé', icone: '🗑️', groupe: 'comptes' },
    mfa_reinit: { nom: 'Double authentification réinitialisée', icone: '🔐', groupe: 'securite' },
    vue_espace: { nom: 'Espace d\'une agence consulté', icone: '👁️', groupe: 'securite' },
    formule_enregistree: { nom: 'Formule créée / modifiée', icone: '📦', groupe: 'contrats' },
    formule_supprimee: { nom: 'Formule supprimée', icone: '🗑️', groupe: 'contrats' },
    document_ajoute: { nom: 'Document ajouté', icone: '📄', groupe: 'documents' },
    document_retire: { nom: 'Document retiré', icone: '📄', groupe: 'documents' },
    demande_repondue: { nom: 'Réponse à une demande', icone: '💬', groupe: 'demandes' },
    demande_statut: { nom: 'Statut d\'une demande changé', icone: '📨', groupe: 'demandes' },
    demande_supprimee: { nom: 'Demande supprimée', icone: '🗑️', groupe: 'demandes' },
    notif_email: { nom: 'Adresse de notification changée', icone: '📧', groupe: 'reglages' },
    sauvegarde: { nom: 'Sauvegarde complète téléchargée', icone: '💾', groupe: 'securite' },
    export: { nom: 'Export CSV', icone: '⬇️', groupe: 'securite' },
    fiche: { nom: 'Fiche agence modifiée', icone: '🗂️', groupe: 'comptes' },
    utilisateur: { nom: 'Utilisateur ajouté à une agence', icone: '👤', groupe: 'comptes' },
    invitation: { nom: 'Invitation envoyée', icone: '✉️', groupe: 'comptes' },
    note_interne: { nom: 'Note interne ajoutée', icone: '🔒', groupe: 'demandes' },
    demande_assignee: { nom: 'Demande assignée', icone: '📌', groupe: 'demandes' },
    erreurs_effacees: { nom: 'Erreurs d\'agents effacées', icone: '🚨', groupe: 'reglages' },
    nettoyage: { nom: 'Base nettoyée', icone: '🧹', groupe: 'reglages' },
    reponse_type: { nom: 'Réponses types modifiées', icone: '📋', groupe: 'demandes' },
    demande_email: { nom: 'Agence prévenue par e-mail', icone: '✉️', groupe: 'demandes' },
    prolongation: { nom: 'Contrat prolongé', icone: '⏩', groupe: 'contrats' },
    rappels: { nom: 'Rappels de contrat réglés', icone: '⏰', groupe: 'reglages' },
    paiement_cree: { nom: 'Paiement à recevoir ajouté', icone: '🧾', groupe: 'paiements' },
    paiement_paye: { nom: 'Paiement reçu', icone: '💶', groupe: 'paiements' },
    paiement_modifie: { nom: 'Paiement modifié', icone: '✏️', groupe: 'paiements' },
    paiement_supprime: { nom: 'Paiement supprimé', icone: '🗑️', groupe: 'paiements' }
};
const CLE_JOURNAL = 'euphoria-journal';
/** Ajoute une ligne au journal (sans bloquer l'action si l'écriture échoue). */
export async function journaliser(action, cible = '', details = '') {
    try {
        const ligne = { qui: await emailConnecte(), quand: maintenant(), action, cible: String(cible || ''), details: String(details || '').slice(0, 500) };
        if (APERCU) { ecrireLS(CLE_JOURNAL, [ligne, ...lireLS(CLE_JOURNAL, [])].slice(0, 500)); return; }
        const { db, S } = await outilsFirebase();
        await S.addDoc(S.collection(db, 'journal'), ligne);
    } catch (e) { console.warn('Journal non enregistré :', e.message); }
}
export async function lireJournal(limite = 300) {
    if (APERCU) return lireLS(CLE_JOURNAL, []).slice(0, limite);
    const { db, S } = await outilsFirebase();
    const snap = await S.getDocs(S.query(S.collection(db, 'journal'), S.orderBy('quand', 'desc'), S.limit(limite)));
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

/* ---------- Admin : sauvegarde complète et exports ----------
   Sauvegarde = un fichier JSON avec toutes les données Firestore de l'espace client
   (comptes + historique / documents / réglages de chacun, demandes, formules, réglages, journal). */
export async function sauvegardeComplete(progression = () => {}) {
    const res = { version: 1, projet: 'euphoria-f9755', sauvegardeLe: maintenant(), par: await emailConnecte(),
        comptes: [], demandes: [], formules: [], config: [], journal: [] };
    if (APERCU) {
        const { listerComptes } = await import('./auth.js');
        res.comptes = await Promise.all((await listerComptes()).map(async c => ({ ...c, historique: [], documents: await listerDocuments(c.email), reglages: reglagesApercu(c.email) })));
        res.demandes = demandesApercuCompletes();
        res.journal = lireLS(CLE_JOURNAL, []);
        res.fiches = Object.entries(lireLS(CLE_FICHES, {})).map(([id, f]) => ({ id, ...f }));
        res.paiements = lireLS(CLE_PAIEMENTS, []);
        res.notesDemandes = Object.entries(lireLS(CLE_NOTES, {})).map(([id, n]) => ({ id, ...n }));
        res.reponsesTypes = lireLS(CLE_REPONSES, []);
        return res;
    }
    const { db, S } = await outilsFirebase();
    const tous = async (...chemin) => (await S.getDocs(S.collection(db, ...chemin))).docs.map(d => ({ id: d.id, ...d.data() }));
    progression('Comptes…');
    const comptes = await tous('comptes');
    for (let i = 0; i < comptes.length; i++) {
        const c = comptes[i];
        progression('Compte ' + (i + 1) + ' / ' + comptes.length + ' : ' + c.id + '…');
        const [historique, documents, reglages] = await Promise.all(['historique', 'documents', 'reglages'].map(n => tous('comptes', c.id, n)));
        res.comptes.push({ ...c, email: c.id, historique, documents, reglages });
    }
    progression('Demandes, formules, réglages, journal…');
    [res.demandes, res.formules, res.config, res.fiches, res.paiements, res.notesDemandes, res.reponsesTypes] = await Promise.all(
        ['demandes', 'formules', 'config', 'fiches', 'paiements', 'notesDemandes', 'reponsesTypes'].map(n => tous(n)));
    res.demandes = await avecMessages(db, S, res.demandes);
    res.erreurs = await tous('erreurs');
    res.journal = (await S.getDocs(S.query(S.collection(db, 'journal'), S.orderBy('quand', 'desc'), S.limit(5000)))).docs.map(d => ({ id: d.id, ...d.data() }));
    return res;
}
/** Date de la dernière sauvegarde (config/sauvegarde). */
export async function infosSauvegarde() {
    if (APERCU) return lireLS('euphoria-sauvegarde', {});
    const { db, S } = await outilsFirebase();
    const d = await S.getDoc(S.doc(db, 'config', 'sauvegarde'));
    return d.exists() ? d.data() : {};
}
export async function noterSauvegarde(resume) {
    const info = { derniere: maintenant(), par: await emailConnecte(), resume: String(resume || '') };
    if (APERCU) { ecrireLS('euphoria-sauvegarde', info); return; }
    const { db, S } = await outilsFirebase();
    await S.setDoc(S.doc(db, 'config', 'sauvegarde'), info);
}

/* ---------- Informations de l'agence ----------
   Firestore : comptes/{email}/reglages/coordonnees = { contact, telephone, adresse, tva, site, maj, majPar }
   Remplies par l'agence (compte principal) ; l'admin les lit, les règles Firestore lui refusent l'écriture. */
export const CHAMPS_COORDONNEES = { contact: 120, telephone: 40, adresse: 200, tva: 40, site: 200 };     // longueurs maximales
const CLE_COORD = 'euphoria-coordonnees';
/** Informations d'une agence (null si elle ne les a pas encore remplies). Sans e-mail : celles de l'agence connectée. */
export async function lireCoordonnees(email) {
    email = email || await emailDonnees();
    if (APERCU) return lireLS(CLE_COORD, {})[email] || null;
    const { db, S } = await outilsFirebase();
    const d = await S.getDoc(S.doc(db, 'comptes', email, 'reglages', 'coordonnees'));
    return d.exists() ? d.data() : null;
}
/* ---------- Taux horaire brut de l'utilisateur (valeur du temps gagné dans les statistiques) ----------
   Rangé dans comptes/{email}/reglages/stats : chaque utilisateur a le sien. null = taux par défaut. */
export async function lireTauxHoraire() {
    const email = await emailConnecte();
    if (APERCU) return lireLS('euphoria-taux-horaire', null);
    const { db, S } = await outilsFirebase();
    const d = await S.getDoc(S.doc(db, 'comptes', email, 'reglages', 'stats'));
    const t = d.exists() ? Number(d.data().tauxHoraire) : NaN;
    return t > 0 ? t : null;
}
export async function enregistrerTauxHoraire(taux) {
    refuserSiLecture();
    const t = taux === null ? null : Math.round(Number(taux) * 100) / 100;
    if (APERCU) { ecrireLS('euphoria-taux-horaire', t); return t; }
    const { db, S } = await outilsFirebase();
    await S.setDoc(S.doc(db, 'comptes', await emailConnecte(), 'reglages', 'stats'), { tauxHoraire: t, maj: maintenant() });
    return t;
}

export async function enregistrerCoordonnees(infos) {
    refuserSiLecture();
    const email = await emailDonnees(), moi = await emailConnecte();
    const data = { maj: maintenant(), majPar: moi };
    Object.entries(CHAMPS_COORDONNEES).forEach(([k, max]) => { data[k] = String(infos[k] || '').trim().slice(0, max); });
    if (APERCU) { ecrireLS(CLE_COORD, { ...lireLS(CLE_COORD, {}), [email]: data }); return data; }
    const { db, S } = await outilsFirebase();
    await S.setDoc(S.doc(db, 'comptes', email, 'reglages', 'coordonnees'), data);
    return data;
}

/* ---------- Admin : fiche agence ----------
   Firestore : fiches/{email} = { notes, maj, majPar } (+ anciennes coordonnées, saisies par un admin avant que l'agence ne remplisse les siennes)
   Collection séparée de « comptes » : l'agence peut lire son compte, mais jamais sa fiche (notes internes). */
const CLE_FICHES = 'euphoria-fiches';
export async function lireFiche(email) {
    if (APERCU) return lireLS(CLE_FICHES, {})[email] || {};
    const { db, S } = await outilsFirebase();
    const d = await S.getDoc(S.doc(db, 'fiches', email));
    return d.exists() ? d.data() : {};
}
export async function enregistrerFiche(email, fiche) {
    const data = { ...fiche, maj: maintenant(), majPar: await emailConnecte() };
    if (APERCU) { const t = lireLS(CLE_FICHES, {}); t[email] = { ...t[email], ...data }; ecrireLS(CLE_FICHES, t); return t[email]; }
    const { db, S } = await outilsFirebase();
    await S.setDoc(S.doc(db, 'fiches', email), data, { merge: true });
    return data;
}
/** Toutes les fiches (pour la recherche admin) : { email: fiche }. */
export async function listerFiches() {
    if (APERCU) return lireLS(CLE_FICHES, {});
    const { db, S } = await outilsFirebase();
    return Object.fromEntries((await S.getDocs(S.collection(db, 'fiches'))).docs.map(d => [d.id, d.data()]));
}

/* ---------- Admin : e-mail d'invitation (Google Apps Script) ----------
   Le script vérifie que l'appel vient d'un admin, relit le compte et envoie l'e-mail
   avec le lien de connexion et les étapes de la double authentification. */
export async function inviterCompte(email, message = '') {
    const info = { envoyeeLe: maintenant(), par: await emailConnecte() };
    if (APERCU) { await new Promise(r => setTimeout(r, 400)); await noterInvitation(email, info); return info; }
    if (!NOTIFICATIONS_URL) throw new Error('adresse du Google Apps Script manquante (NOTIFICATIONS_URL)');
    const lien = new URL('connexion.html', location.href).href;
    const r = await fetch(NOTIFICATIONS_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'compte_inviter', email, lien, message: String(message || '').trim(), idToken: await jetonId() }) });
    let j = {};
    try { j = await r.json(); } catch { throw new Error('réponse illisible du Google Apps Script (le script est-il à jour et redéployé ?)'); }
    if (!j.ok) throw new Error(j.erreur || 'envoi refusé');
    await noterInvitation(email, info).catch(e => console.warn('Trace d\'invitation non enregistrée :', e.message));
    return info;
}

/* ---------- Agence : invitation d'un collègue ajouté par le compte principal (Google Apps Script) ----------
   L'e-mail part de l'adresse EuphorIA ; le script vérifie (règles Firestore) que ce collègue est bien rattaché à l'agence. */
export async function inviterMembre(email) {
    refuserSiLecture();
    if (APERCU) { await new Promise(r => setTimeout(r, 400)); return; }
    if (!NOTIFICATIONS_URL) throw new Error('adresse du Google Apps Script manquante');
    const r = await fetch(NOTIFICATIONS_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'membre_inviter', email, idToken: await jetonId() }) });
    let j = {};
    try { j = await r.json(); } catch { throw new Error('réponse illisible du serveur d\'e-mails'); }
    if (!j.ok) throw new Error(j.erreur || 'envoi refusé');
}

/* ---------- Admin : rappels de fin de contrat (Google Apps Script, chaque matin) ---------- */
/** Dernier passage du script : config/rappels = { passage, envoyes, agences, prochains, actif }. */
export async function etatRappels() {
    if (APERCU) return lireLS('euphoria-rappels', {});
    const { db, S } = await outilsFirebase();
    const d = await S.getDoc(S.doc(db, 'config', 'rappels'));
    return d.exists() ? d.data() : {};
}
/** Lance la vérification tout de suite (sans attendre le lendemain matin). */
export async function lancerRappels() {
    if (APERCU) { const r = { passage: maintenant(), envoyes: 0, agences: 0, prochains: 1, actif: true }; ecrireLS('euphoria-rappels', r); return r; }
    if (!NOTIFICATIONS_URL) throw new Error('adresse du Google Apps Script manquante');
    const r = await fetch(NOTIFICATIONS_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'rappels_lancer', idToken: await jetonId() }) });
    let j = {};
    try { j = await r.json(); } catch { throw new Error('réponse illisible du Google Apps Script (redéployé en nouvelle version ?)'); }
    if (!j.ok) throw new Error(j.erreur || 'refusé');
    return j;
}

/* ---------- Admin : suivi des paiements ----------
   Firestore : paiements/{id} = { compte (e-mail du compte principal), agence, libelle, periode 'AAAA-MM',
   montant, echeance 'AAAA-MM-JJ', statut 'a_payer' | 'paye', payeLe, mode, communication, note, cree, maj }
   « En retard » n'est pas enregistré : c'est un paiement « a_payer » dont l'échéance est passée. */
const CLE_PAIEMENTS = 'euphoria-paiements';
const apercuPaiements = () => {
    let l = lireLS(CLE_PAIEMENTS, null);
    if (!l) {
        const m = new Date(), p = n => { const d = new Date(m.getFullYear(), m.getMonth() + n, 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
        l = [
            { id: 'p1', type: 'abonnement', compte: 'contact@agence-exemple.be', agence: 'Agence Exemple', libelle: 'Abonnement Essentiel', periode: p(-1), montant: 149, echeance: p(-1) + '-10', statut: 'paye', payeLe: p(-1) + '-08', mode: 'virement', communication: '+++123/4567/89002+++', cree: maintenant(), maj: maintenant() },
            { id: 'p2', type: 'abonnement', compte: 'contact@agence-exemple.be', agence: 'Agence Exemple', libelle: 'Abonnement Essentiel', periode: p(0), montant: 149, echeance: p(0) + '-10', statut: 'a_payer', communication: '+++123/4567/89103+++', cree: maintenant(), maj: maintenant() },
            { id: 'p3', type: 'abonnement', compte: 'info@immo-demo.be', agence: 'Immo Démo', libelle: 'Abonnement', periode: p(-1), montant: 199, echeance: p(-1) + '-10', statut: 'a_payer', communication: '+++987/6543/21058+++', cree: maintenant(), maj: maintenant() }];
        ecrireLS(CLE_PAIEMENTS, l);
    }
    return l;
};
export async function listerPaiements() {
    if (APERCU) return apercuPaiements();
    const { db, S } = await outilsFirebase();
    return (await S.getDocs(S.collection(db, 'paiements'))).docs.map(d => ({ id: d.id, ...d.data() }));
}
export async function enregistrerPaiement(p) {
    const { id, ...reste } = JSON.parse(JSON.stringify(p));
    const data = { ...reste, maj: maintenant(), ...(id ? {} : { cree: maintenant() }) };
    if (APERCU) {
        const l = apercuPaiements();
        if (id) { ecrireLS(CLE_PAIEMENTS, l.map(x => x.id === id ? { ...x, ...data } : x)); return id; }
        const nid = 'p' + Date.now() + Math.random().toString(36).slice(2, 6);
        ecrireLS(CLE_PAIEMENTS, [...l, { id: nid, ...data }]);
        return nid;
    }
    const { db, S } = await outilsFirebase();
    if (id) { await S.setDoc(S.doc(db, 'paiements', id), data, { merge: true }); return id; }
    return (await S.addDoc(S.collection(db, 'paiements'), data)).id;
}
export async function supprimerPaiement(id) {
    if (APERCU) { ecrireLS(CLE_PAIEMENTS, apercuPaiements().filter(x => x.id !== id)); return; }
    const { db, S } = await outilsFirebase();
    await S.deleteDoc(S.doc(db, 'paiements', id));
}
/** Communication structurée belge (+++123/4567/89012+++) : 10 chiffres + contrôle modulo 97. */
export function communicationStructuree() {
    const base = String(Math.floor(Math.random() * 1e10)).padStart(10, '0');
    const ctrl = String(Number(base) % 97 || 97).padStart(2, '0');
    const n = base + ctrl;
    return '+++' + n.slice(0, 3) + '/' + n.slice(3, 7) + '/' + n.slice(7) + '+++';
}

/** Admin : e-mail à la personne qui a envoyé la demande (réponse ou changement de statut). Via le Google Apps Script. */
export async function prevenirAgence(demandeId) {
    if (APERCU) { await new Promise(r => setTimeout(r, 300)); return { ok: true }; }
    if (!NOTIFICATIONS_URL) throw new Error('adresse du Google Apps Script manquante');
    const lien = new URL('demandes.html', location.href).href;
    const r = await fetch(NOTIFICATIONS_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'demande_repondre', demandeId, lien, idToken: await jetonId() }) });
    let j = {};
    try { j = await r.json(); } catch { throw new Error('réponse illisible du Google Apps Script (redéployé en nouvelle version ?)'); }
    if (!j.ok) throw new Error(j.erreur || 'envoi refusé');
    return j;
}

/* ---------- Admin : notes internes des demandes ----------
   Collection séparée (notesDemandes/{id de la demande} = { notes: [{ texte, qui, quand }] }) :
   l'agence peut lire ses demandes, mais jamais ces notes. */
const CLE_NOTES = 'euphoria-notes-demandes';
/** Suivi interne de chaque demande : { id: { notes: [...], assigne, assigneLe, assignePar } }. */
export async function toutesNotesDemandes() {
    if (APERCU) return lireLS(CLE_NOTES, {});
    const { db, S } = await outilsFirebase();
    return Object.fromEntries((await S.getDocs(S.collection(db, 'notesDemandes'))).docs.map(d => [d.id, d.data()]));
}
async function majSuivi(id, champs) {
    if (APERCU) { const t = lireLS(CLE_NOTES, {}); t[id] = { ...(t[id] || {}), ...champs, maj: maintenant() }; ecrireLS(CLE_NOTES, t); return; }
    const { db, S } = await outilsFirebase();
    await S.setDoc(S.doc(db, 'notesDemandes', id), { ...champs, maj: maintenant() }, { merge: true });
}
export async function enregistrerNotesDemande(id, notes) { await majSuivi(id, { notes }); }
/** Assigne une demande à un admin ('' = personne). Le suivi reste invisible pour l'agence. */
export async function assignerDemande(id, email) {
    await majSuivi(id, { assigne: email || '', assigneLe: maintenant(), assignePar: await emailConnecte() });
}
/** E-mail à l'admin à qui on vient d'assigner une demande (Google Apps Script). */
export async function prevenirAssigne(demandeId, email) {
    if (APERCU || !NOTIFICATIONS_URL) return { ok: true };
    const lien = new URL('admin.html?demande=' + encodeURIComponent(demandeId), location.href).href;
    const r = await fetch(NOTIFICATIONS_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'demande_assigner', demandeId, email, lien, idToken: await jetonId() }) });
    let j = {};
    try { j = await r.json(); } catch { throw new Error('réponse illisible du Google Apps Script (redéployé en nouvelle version ?)'); }
    if (!j.ok) throw new Error(j.erreur || 'envoi refusé');
    return j;
}

/* ---------- Admin : réponses types ----------
   reponsesTypes/{id} = { titre, texte, type ('' = toutes) } — {agence}, {sujet} et {date} sont remplacés à l'insertion. */
const CLE_REPONSES = 'euphoria-reponses-types';
export const REPONSES_DE_BASE = [
    { titre: 'Accusé de réception', type: '', texte: 'Bonjour,\n\nMerci pour votre message concernant « {sujet} ». Nous l\'avons bien reçu et revenons vers vous très rapidement.\n\nBelle journée,\nL\'équipe EuphorIA' },
    { titre: 'Besoin de précisions', type: '', texte: 'Bonjour,\n\nPour traiter votre demande « {sujet} », pourriez-vous nous préciser :\n- \n\nMerci d\'avance,\nL\'équipe EuphorIA' },
    { titre: 'Problème résolu', type: 'probleme', texte: 'Bonjour,\n\nLe problème « {sujet} » est résolu. Vous pouvez réessayer dès maintenant ; n\'hésitez pas à nous recontacter si quelque chose ne va pas.\n\nBelle journée,\nL\'équipe EuphorIA' },
    { titre: 'Modification effectuée', type: 'modification', texte: 'Bonjour,\n\nLa modification demandée (« {sujet} ») a été effectuée pour {agence}.\n\nBelle journée,\nL\'équipe EuphorIA' }
];
export async function listerReponsesTypes() {
    if (APERCU) return lireLS(CLE_REPONSES, null) || REPONSES_DE_BASE.map((r, i) => ({ id: 'r' + i, ...r }));
    const { db, S } = await outilsFirebase();
    return (await S.getDocs(S.collection(db, 'reponsesTypes'))).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => String(a.titre).localeCompare(String(b.titre), 'fr'));
}
export async function enregistrerReponseType(r) {
    const { id, ...data } = r;
    if (APERCU) {
        const l = await listerReponsesTypes();
        const nid = id || 'r' + Date.now();
        ecrireLS(CLE_REPONSES, id ? l.map(x => x.id === id ? { id, ...data } : x) : [...l, { id: nid, ...data }]);
        return nid;
    }
    const { db, S } = await outilsFirebase();
    if (id) { await S.setDoc(S.doc(db, 'reponsesTypes', id), { ...data, maj: maintenant() }); return id; }
    return (await S.addDoc(S.collection(db, 'reponsesTypes'), { ...data, maj: maintenant() })).id;
}
export async function supprimerReponseType(id) {
    if (APERCU) { ecrireLS(CLE_REPONSES, (await listerReponsesTypes()).filter(x => x.id !== id)); return; }
    const { db, S } = await outilsFirebase();
    await S.deleteDoc(S.doc(db, 'reponsesTypes', id));
}

/* ---------- Erreurs des agents ----------
   Le site enregistre lui-même les erreurs techniques de l'agent (n8n injoignable, réponse 500,
   envoi de vidéo raté, accès refusé…) dans erreurs/{id}. L'agence peut seulement en créer ;
   seul l'admin les lit. Garde-fous : pas en vue admin, pas deux fois la même erreur en 5 min, 20 par onglet. */
const CLE_ERREURS = 'euphoria-erreurs';
const dejaSignalees = new Map();
let nbSignalees = 0;
export async function signalerErreur({ agent = '', etape = '', message = '', code = '', agence = '' }) {
    if (lectureSeule() || nbSignalees >= 20) return;
    const cle = agent + '|' + message;
    if (Date.now() - (dejaSignalees.get(cle) || 0) < 5 * 60000) return;
    dejaSignalees.set(cle, Date.now());
    nbSignalees++;
    const http = (String(message).match(/\b([45]\d\d)\b/) || [])[1] || '';
    const e = propre({ email: await emailConnecte(), compte: await emailDonnees(), agence, agent, etape: String(etape || ''), message: String(message).slice(0, 500),
        code: String(code || http || ''), page: location.pathname.split('/').pop(), navigateur: navigator.userAgent.slice(0, 200),
        traces: dernieresTraces(10), quand: maintenant(), vu: false });
    try {
        if (APERCU) { ecrireLS(CLE_ERREURS, [{ id: 'e' + Date.now(), ...e }, ...lireLS(CLE_ERREURS, [])].slice(0, 200)); return; }
        const { db, S } = await outilsFirebase();
        await S.addDoc(S.collection(db, 'erreurs'), e);
    } catch (err) { console.warn('Erreur non transmise à EuphorIA :', err.message); }
}
export async function listerErreurs(jours = 30) {
    const depuis = new Date(Date.now() - jours * 864e5).toISOString();
    if (APERCU) {
        let l = lireLS(CLE_ERREURS, null);
        if (!l) {
            const il = h => new Date(Date.now() - h * 36e5).toISOString();
            l = [
                { id: 'e1', email: 'contact@agence-exemple.be', compte: 'contact@agence-exemple.be', agence: 'Agence Exemple', agent: 'reseaux', etape: 'video', message: 'Erreur : Réponse 500 de n8n.', code: '500', page: 'agent.html', traces: [{ t: il(3), page: 'agent', texte: 'Agent : Vidéo jointe (48 Mo).', niveau: '' }, { t: il(3), page: 'agent', texte: 'Agent : Erreur : Réponse 500 de n8n.', niveau: 'err' }], quand: il(3), vu: false },
                { id: 'e2', email: 'marc@agence-exemple.be', compte: 'contact@agence-exemple.be', agence: 'Agence Exemple', agent: 'reseaux', etape: 'photos', message: 'Erreur de suivi : Failed to fetch.', code: '', page: 'agent.html', traces: [], quand: il(26), vu: false },
                { id: 'e3', email: 'contact@agence-exemple.be', compte: 'contact@agence-exemple.be', agence: 'Agence Exemple', agent: 'reseaux', etape: 'video', message: 'Erreur : Réponse 500 de n8n.', code: '500', page: 'agent.html', traces: [], quand: il(50), vu: true }];
            ecrireLS(CLE_ERREURS, l);
        }
        return l.filter(e => e.quand >= depuis);
    }
    const { db, S } = await outilsFirebase();
    const snap = await S.getDocs(S.query(S.collection(db, 'erreurs'), S.where('quand', '>=', depuis), S.orderBy('quand', 'desc'), S.limit(500)));
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
export async function marquerErreursVues(ids) {
    if (APERCU) { ecrireLS(CLE_ERREURS, lireLS(CLE_ERREURS, []).map(e => ids.includes(e.id) ? { ...e, vu: true } : e)); return; }
    const { db, S } = await outilsFirebase();
    for (let i = 0; i < ids.length; i += 400) { const lot = S.writeBatch(db); ids.slice(i, i + 400).forEach(id => lot.update(S.doc(db, 'erreurs', id), { vu: true })); await lot.commit(); }
}
export async function supprimerErreurs(ids) {
    if (APERCU) { ecrireLS(CLE_ERREURS, lireLS(CLE_ERREURS, []).filter(e => !ids.includes(e.id))); return; }
    const { db, S } = await outilsFirebase();
    for (let i = 0; i < ids.length; i += 400) { const lot = S.writeBatch(db); ids.slice(i, i + 400).forEach(id => lot.delete(S.doc(db, 'erreurs', id))); await lot.commit(); }
}

/* ---------- Admin : nettoyage de la base (rester dans le quota gratuit de Firestore) ----------
   Supprime ce qui ne sert plus, plus vieux que « jours » :
   - erreurs : erreurs des agents (vues ou non) ;
   - journal : journal des actions admin ;
   - historique : demandes en échec, rejetées ou restées « en attente » dans l'historique des agences ;
   - demandes : demandes résolues (avec leurs messages et notes internes).
   Les publications, brouillons, comptes, documents et paiements ne sont jamais touchés. */
export const NETTOYAGE_MAX = 5000;      // par passage (quota gratuit : 20 000 suppressions par jour)
export async function analyserNettoyage(jours, quoi) {
    const limite = new Date(Date.now() - jours * 864e5).toISOString();
    const vieux = (d, ...champs) => { const v = champs.map(c => d[c]).find(Boolean); return !!v && String(v) < limite; };
    const plan = { erreurs: [], journal: [], historique: [], demandes: [] };
    if (APERCU) {
        if (quoi.erreurs) plan.erreurs = lireLS(CLE_ERREURS, []).filter(e => vieux(e, 'quand')).map(e => e.id);
        if (quoi.journal) plan.journal = lireLS(CLE_JOURNAL, []).filter(l => vieux(l, 'quand')).map(l => l.quand);
        if (quoi.demandes) plan.demandes = demandesApercu().filter(d => d.statut === 'resolu' && vieux(d, 'maj', 'cree')).map(d => d.id);
        return plan;
    }
    const { db, S } = await outilsFirebase();
    const avant = (col, champ) => S.getDocs(S.query(S.collection(db, col), S.where(champ, '<', limite), S.limit(NETTOYAGE_MAX)));
    if (quoi.erreurs) plan.erreurs = (await avant('erreurs', 'quand')).docs.map(d => d.ref);
    if (quoi.journal) plan.journal = (await avant('journal', 'quand')).docs.map(d => d.ref);
    if (quoi.historique) {
        for (const c of (await S.getDocs(S.collection(db, 'comptes'))).docs) {
            const snap = await S.getDocs(S.query(S.collection(db, 'comptes', c.id, 'historique'), S.where('statut', 'in', ['erreur', 'rejete', 'attente'])));
            plan.historique.push(...snap.docs.filter(d => vieux(d.data(), 'maj', 'cree')).map(d => d.ref));
        }
    }
    if (quoi.demandes) plan.demandes = (await S.getDocs(S.query(S.collection(db, 'demandes'), S.where('statut', '==', 'resolu'))))
        .docs.filter(d => vieux(d.data(), 'maj', 'cree')).map(d => d.id);
    return plan;
}
/** Supprime ce que analyserNettoyage a trouvé. Renvoie le nombre de documents supprimés. */
export async function executerNettoyage(plan, progression = () => {}) {
    let n = 0;
    if (APERCU) {
        ecrireLS(CLE_ERREURS, lireLS(CLE_ERREURS, []).filter(e => !plan.erreurs.includes(e.id)));
        ecrireLS(CLE_JOURNAL, lireLS(CLE_JOURNAL, []).filter(l => !plan.journal.includes(l.quand)));
        for (const id of plan.demandes) await supprimerDemande(id);
        return plan.erreurs.length + plan.journal.length + plan.demandes.length;
    }
    const { db, S } = await outilsFirebase();
    const refs = [...plan.erreurs, ...plan.journal, ...plan.historique].slice(0, NETTOYAGE_MAX);
    for (let i = 0; i < refs.length; i += 400) {
        const lot = S.writeBatch(db);
        refs.slice(i, i + 400).forEach(r => lot.delete(r));
        await lot.commit();
        n += Math.min(400, refs.length - i);
        progression(n + ' supprimé(s)…');
    }
    for (const id of plan.demandes) { await supprimerDemande(id); n++; progression(n + ' supprimé(s)…'); }
    return n;
}
