/* EuphorIA — authentification et comptes (V3)
   Connexion Google / Microsoft via Firebase Authentication.
   Les droits d'accès sont dans Firestore : collection « comptes »,
   un document par adresse e-mail (en minuscules) :
     { agence: 'Nom de l'agence', role: 'agence' | 'admin', actif: true,
       agents: { reseaux: { actif: true, fin: '2027-11-30' | null }, email: { … } } }
   « agents » = agents inclus dans le contrat de l'agence (les admins ont accès à tout).
*/
import { firebaseConfig } from './firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
const params = new URLSearchParams(location.search);
/* Mode aperçu (données fictives) : seulement en local ou si Firebase n'est pas configuré.
   Sur le vrai site, « ?apercu=… » est ignoré : sinon n'importe qui pourrait afficher la fausse page admin. */
const LOCAL = location.protocol === 'file:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
export const APERCU = !firebaseConfig.apiKey || (LOCAL && params.has('apercu'));
/* Vue admin : un admin ouvre l'espace d'une agence en lecture seule (espace.html?vue=email). */
export const VUE = (params.get('vue') || '').trim().toLowerCase();
let emailCible = null;
/* Plusieurs utilisateurs par agence : un utilisateur supplémentaire a son propre compte (comptes/{son e-mail})
   avec « rattache » = e-mail du compte principal de l'agence. Il partage l'historique, les réglages,
   les documents et les demandes de ce compte principal. Son contrat (agents, formule) est une copie
   tenue à jour par l'admin, pour que n8n et les contrôles d'accès fonctionnent sans changement. */
let emailAgence = null;
/** E-mail du compte principal de l'agence d'un compte. */
export const agenceDe = c => (c && c.rattache) || (c && c.email) || '';
export const lectureSeule = () => !!emailCible;
const LECTURE_SEULE = () => { const e = new Error('lecture seule (vue admin)'); e.code = 'lecture-seule'; return e; };

let fb = null;          // { auth, db, mods }
async function firebase() {
    if (fb) return fb;
    const [app, auth, store] = await Promise.all([
        import(SDK + 'firebase-app.js'),
        import(SDK + 'firebase-auth.js'),
        import(SDK + 'firebase-firestore.js')
    ]);
    const instance = app.initializeApp(firebaseConfig);
    fb = { auth: auth.getAuth(instance), db: store.getFirestore(instance), A: auth, S: store };
    fb.auth.languageCode = 'fr';
    return fb;
}

/* ---------- Mode aperçu (sans Firebase) ---------- */
const apercu = {
    role: params.get('apercu') === 'admin' ? 'admin' : 'agence',
    comptes: [
        { email: 'goran@euphor-ia.be', agence: 'EuphorIA', role: 'admin', actif: true },
        { email: 'jeremie@euphor-ia.be', agence: 'EuphorIA', role: 'admin', actif: true },
        { email: 'contact@agence-exemple.be', agence: 'Agence Exemple', role: 'agence', actif: true, agents: { reseaux: { actif: true, fin: '2027-01-05' } }, formule: { id: 'essentiel', nom: 'Essentiel', prix: 149, debut: '2026-01-05' } },
        { email: 'marc@agence-exemple.be', agence: 'Agence Exemple', role: 'agence', actif: true, rattache: 'contact@agence-exemple.be', agents: { reseaux: { actif: true, fin: '2027-01-05' } }, formule: { id: 'essentiel', nom: 'Essentiel', prix: 149, debut: '2026-01-05' } },
        { email: 'info@immo-demo.be', agence: 'Immo Démo', role: 'agence', actif: false, suspenduLe: new Date(Date.now() - 40 * 864e5).toISOString(), agents: { reseaux: { actif: true, fin: '2026-11-30' }, email: { actif: true, fin: '2027-06-30' } } }
    ]
};
function apercuUser() {
    const c = apercu.role === 'admin' ? apercu.comptes[0] : params.get('apercu') === 'membre' ? apercu.comptes.find(x => x.rattache) : apercu.comptes.find(x => x.role !== 'admin');
    emailAgence = agenceDe(c);
    return { user: { email: c.email, displayName: c.role === 'admin' ? 'Goran (aperçu)' : 'Agence Exemple (aperçu)' }, compte: { ...c } };
}

/* ---------- Accès aux agents selon le contrat ----------
   Renvoie { ok: true, fin?, joursRestants? } ou { ok: false, raison: 'non-inclus' | 'expire', fin? }.
   Attention : ce contrôle sert à l'affichage. La vraie protection doit aussi être faite côté n8n
   (vérifier l'idToken, puis lire comptes/{email}.agents avant de répondre). */
export function accesAgent(compte, cle) {
    if (!compte) return { ok: false, raison: 'non-inclus' };
    if (compte.role === 'admin') return { ok: true, admin: true };
    const a = (compte.agents || {})[cle];
    if (!a || !a.actif) return { ok: false, raison: 'non-inclus' };
    if (a.fin) {
        const fin = new Date(a.fin + 'T23:59:59');
        if (isNaN(fin)) return { ok: true };
        if (fin < new Date()) return { ok: false, raison: 'expire', fin: a.fin };
        return { ok: true, fin: a.fin, joursRestants: Math.ceil((fin - new Date()) / 864e5) };
    }
    return { ok: true };
}
/** Date « AAAA-MM-JJ » → « 30/11/2027 ». */
export function dateFr(iso) {
    if (!iso) return '';
    const [a, m, j] = String(iso).split('-');
    return j + '/' + m + '/' + a;
}

/* ---------- Connexion ---------- */
const MESSAGES = {
    'auth/popup-blocked': 'La fenêtre de connexion a été bloquée par votre navigateur. Autorisez les fenêtres pop-up pour ce site, puis réessayez.',
    'auth/account-exists-with-different-credential': 'Cette adresse est déjà liée à un autre mode de connexion. Utilisez le bouton Google ou Microsoft que vous avez choisi la première fois.',
    'auth/unauthorized-domain': 'Ce domaine n\'est pas autorisé pour la connexion. Ajoutez-le dans Firebase → Authentication → Paramètres → Domaines autorisés.',
    'auth/network-request-failed': 'Connexion internet indisponible. Vérifiez votre réseau, puis réessayez.',
    'acces': 'Ce compte n\'a pas accès à l\'espace client. Si vous êtes client d\'EuphorIA, contactez-nous pour l\'activer.',
    'mfa': 'Pour votre sécurité, reconnectez-vous et saisissez le code de votre application d\'authentification.',
    'auth/invalid-verification-code': 'Code incorrect. Vérifiez le code affiché dans votre application (il change toutes les 30 secondes) et réessayez.',
    'auth/missing-code': 'Saisissez le code à 6 chiffres de votre application.',
    'auth/requires-recent-login': 'Votre connexion date un peu : reconnectez-vous pour configurer la double authentification.',
    'auth/unverified-email': 'Dernière étape : confirmez votre adresse. Cliquez sur le lien que nous venons de vous envoyer par e-mail (regardez aussi dans les indésirables), puis reconnectez-vous ici. C\'est à faire une seule fois.',
    'confirmation-impossible': 'L\'e-mail de confirmation n\'a pas pu être envoyé. Réessayez dans quelques minutes.',
    'sans-email': 'Microsoft ne nous a pas transmis votre adresse e-mail. Contactez-nous, ou demandez à votre service informatique de vérifier l\'adresse e-mail de votre compte.',
    'auth/operation-not-allowed': 'Ce mode de connexion n\'est pas encore activé. Utilisez l\'autre bouton ou contactez-nous.',
    'auth/totp-challenge-timeout': 'Le délai est dépassé. Reconnectez-vous pour recevoir une nouvelle demande de code.',
    'auth/invalid-multi-factor-session': 'Le délai est dépassé. Reconnectez-vous pour recevoir une nouvelle demande de code.'
};
export function messageErreur(code) {
    return MESSAGES[code] || 'La connexion n\'a pas abouti. Réessayez dans un instant.';
}

async function lireCompte(email) {
    if (!email) return null;
    const { db, S } = await firebase();
    const snap = await S.getDoc(S.doc(db, 'comptes', email.toLowerCase()));
    if (!snap.exists()) return null;
    const c = { email: snap.id, ...snap.data() };
    return c.actif === false ? null : c;
}

/* ---------- Double authentification (TOTP : code à 6 chiffres d'une application d'authentification) ----------
   Obligatoire pour tous les comptes. Firebase ne délivre la session complète qu'après le code ;
   les règles Firestore refusent l'accès aux données sans ce second facteur. */
const DOUBLE_AUTH = true;
let resolveurMfa = null;    // connexion en attente du code
let secretTotp = null;      // inscription en cours
const erreurCode = (code) => { const e = new Error(code); e.code = code; return e; };
/** La session actuelle a-t-elle passé le second facteur ? */
async function secondFacteurOk(user) {
    const t = await user.getIdTokenResult();
    return !!(t.claims.firebase && t.claims.firebase.sign_in_second_factor);
}
async function apresConnexion(user) {
    const { auth, A } = await firebase();
    if (!user.email) { await A.signOut(auth); throw erreurCode('sans-email'); }
    // Microsoft : Firebase demande de confirmer l'adresse une fois (lien reçu par e-mail) avant d'ouvrir l'accès
    if (!user.emailVerified) {
        let code = 'auth/unverified-email';
        try { await A.sendEmailVerification(user); }
        catch (e) { console.warn('E-mail de confirmation non envoyé :', e.code); if (e.code !== 'auth/too-many-requests') code = 'confirmation-impossible'; }
        await A.signOut(auth);
        throw erreurCode(code);
    }
    const compte = await lireCompte(user.email);
    if (!compte) { await A.signOut(auth); throw erreurCode('acces'); }
    // Compte autorisé mais pas encore de double authentification : on l'installe maintenant.
    if (DOUBLE_AUTH && !(await secondFacteurOk(user))) throw erreurCode('mfa-inscription');
    noterConnexion(user).catch(e => console.warn('Trace de connexion non enregistrée :', e.message));
    try { sessionStorage.setItem('euphoria-trace', '1'); } catch { /* rien */ }
    return { user, compte };
}
/** Trace pour l'admin (comptes/{email}/reglages/securite) : double authentification active, dernière connexion. */
async function noterConnexion(user, { nouvelle = true } = {}) {
    const { db, S } = await firebase();
    const fournisseur = (user.providerData[0] || {}).providerId || '';
    await S.setDoc(S.doc(db, 'comptes', user.email.toLowerCase(), 'reglages', 'securite'), {
        doubleAuth: DOUBLE_AUTH, fournisseur: fournisseur.replace('.com', ''),
        derniereConnexion: new Date().toISOString(), ...(nouvelle ? { nbConnexions: S.increment(1) } : {})
    }, { merge: true });
}
/** Session déjà ouverte (avec le code) : on met la trace à jour une fois par onglet,
    pour les comptes qui avaient activé la double authentification avant ce suivi. */
function noterPassage(user) {
    try { if (sessionStorage.getItem('euphoria-trace')) return; sessionStorage.setItem('euphoria-trace', '1'); } catch { /* rien */ }
    noterConnexion(user, { nouvelle: false }).catch(e => console.warn('Trace de connexion non enregistrée :', e.message));
}

/** Ouvre la fenêtre Google ou Microsoft, puis vérifie que le compte est autorisé.
    Erreurs particulières : 'mfa-code' (demander le code) et 'mfa-inscription' (installer l'application). */
export async function connecter(fournisseur) {
    if (APERCU) return apercuUser();
    const { auth, A } = await firebase();
    const provider = fournisseur === 'microsoft' ? new A.OAuthProvider('microsoft.com') : new A.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    let res;
    try {
        res = await A.signInWithPopup(auth, provider);
    } catch (e) {
        if (e.code === 'auth/multi-factor-auth-required') { resolveurMfa = A.getMultiFactorResolver(auth, e); throw erreurCode('mfa-code'); }
        throw e;
    }
    return apresConnexion(res.user);
}
/** Deuxième étape de la connexion : le code à 6 chiffres. */
export async function validerCodeConnexion(code) {
    if (!resolveurMfa) throw erreurCode('auth/invalid-multi-factor-session');
    if (!/^\d{6}$/.test(code)) throw erreurCode('auth/missing-code');
    const { A } = await firebase();
    const hint = resolveurMfa.hints.find(h => h.factorId === A.TotpMultiFactorGenerator.FACTOR_ID) || resolveurMfa.hints[0];
    const cred = await resolveurMfa.resolveSignIn(A.TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code));
    resolveurMfa = null;
    return apresConnexion(cred.user);
}
/** Inscription : crée la clé secrète et renvoie de quoi afficher le QR code. */
export async function preparerDoubleAuth() {
    const { auth, A } = await firebase();
    const user = auth.currentUser;
    if (!user) throw erreurCode('auth/requires-recent-login');
    secretTotp = await A.TotpMultiFactorGenerator.generateSecret(await A.multiFactor(user).getSession());
    return { uri: secretTotp.generateQrCodeUrl(user.email, 'EuphorIA'), cle: secretTotp.secretKey, email: user.email };
}
/** Inscription : vérifie le premier code, enregistre l'application, puis déconnecte (reconnexion avec le code). */
export async function terminerDoubleAuth(code) {
    if (!secretTotp) throw erreurCode('auth/invalid-multi-factor-session');
    if (!/^\d{6}$/.test(code)) throw erreurCode('auth/missing-code');
    const { auth, A } = await firebase();
    await A.multiFactor(auth.currentUser).enroll(A.TotpMultiFactorGenerator.assertionForEnrollment(secretTotp, code), 'Application d\'authentification');
    secretTotp = null;
    await A.signOut(auth);
}
export async function annulerConnexion() {
    resolveurMfa = null; secretTotp = null;
    if (!APERCU) { const { auth, A } = await firebase(); await A.signOut(auth); }
}

export async function deconnecter() {
    if (!APERCU) { const { auth, A } = await firebase(); await A.signOut(auth); }
    location.replace('connexion.html');
}

/** Utilisateur déjà connecté et autorisé, ou null. */
export async function sessionActuelle() {
    if (APERCU) return null;
    const { auth, A } = await firebase();
    const user = await new Promise(resolve => { const stop = A.onAuthStateChanged(auth, u => { stop(); resolve(u); }); });
    if (!user) return null;
    if (DOUBLE_AUTH && !(await secondFacteurOk(user))) { raisonRefus = 'mfa'; return null; }
    const compte = await lireCompte(user.email);
    raisonRefus = 'acces';
    if (compte) emailAgence = agenceDe(compte);
    if (compte && DOUBLE_AUTH) noterPassage(user);
    return compte ? { user, compte } : null;
}
let raisonRefus = 'acces';

/** Jeton Firebase de l'utilisateur, à transmettre à n8n pour vérifier son identité. */
/** Jeton Firebase de l'utilisateur. frais = true : jeton neuf (valable 1 h), pour que n8n puisse
 *  écrire le résultat d'une création longue dans l'historique. */
export async function jetonId(frais = false) {
    if (APERCU) return null;
    const { auth } = await firebase();
    return auth.currentUser ? auth.currentUser.getIdToken(frais) : null;
}

/** Protège une page : renvoie vers la connexion si besoin. */
export async function exigerCompte({ admin = false } = {}) {
    if (APERCU) {
        const s = apercuUser();
        if (admin && s.compte.role !== 'admin') { location.replace('espace.html' + location.search); throw new Error('redir'); }
        return vueAdmin(s, admin);
    }
    const s = await sessionActuelle();
    if (!s) {
        const { auth, A } = await firebase();
        const refuse = !!auth.currentUser;           // connecté, mais compte non autorisé ou sans double authentification
        if (refuse) await A.signOut(auth);
        location.replace('connexion.html' + (refuse ? '?erreur=' + raisonRefus : ''));
        throw new Error('redir');
    }
    if (admin && s.compte.role !== 'admin') { location.replace('espace.html'); throw new Error('redir'); }
    if (s.compte.role !== 'admin') surveillerCompte(s.compte.email).catch(e => console.warn('Suivi du compte indisponible :', e.message));
    return vueAdmin(s, admin);
}

/* ---------- Compte modifié par l'admin : la page se met à jour toute seule ----------
   La page d'une agence écoute son document comptes/{email}. Dès que l'admin y change quelque chose (agents, formule,
   rôle, rattachement…), la page se recharge pour l'appliquer. Compte suspendu ou supprimé : déconnexion immédiate.
   Le rechargement attend la fin d'une action en cours (génération, questions de l'agent) : voir window.euphoriaOccupee. */
const CHAMPS_SANS_EFFET = ['invitation', 'misAJourLe'];      // changent sans rien modifier pour l'agence
const empreinte = d => JSON.stringify(Object.keys(d).filter(k => !CHAMPS_SANS_EFFET.includes(k)).sort().map(k => [k, d[k]]));
let compteSuivi = null;
async function surveillerCompte(email) {
    if (!email || compteSuivi) return;
    compteSuivi = email.toLowerCase();
    const { db, S, auth, A } = await firebase();
    let avant = null;
    S.onSnapshot(S.doc(db, 'comptes', compteSuivi), snap => {
        const d = snap.exists() ? snap.data() : null;
        if (!d || d.actif === false) {
            A.signOut(auth).catch(() => {}).finally(() => location.replace('connexion.html?erreur=acces'));
            return;
        }
        const e = empreinte(d);
        if (avant === null || e === avant) { avant = e; return; }   // 1re lecture, ou rien d'utile n'a changé
        avant = e;
        rechargerQuandLibre();
    }, err => console.warn('Suivi du compte interrompu :', err.code || err.message));
}
function rechargerQuandLibre() {
    if (rechargerQuandLibre.prevu) return;
    const occupee = typeof window.euphoriaOccupee === 'function' && window.euphoriaOccupee();
    if (occupee) { rechargerQuandLibre.prevu = setTimeout(() => { rechargerQuandLibre.prevu = null; rechargerQuandLibre(); }, 5000); return; }
    location.reload();
}
/** Si un admin demande ?vue=email : on renvoie le compte de l'agence (lecture seule) à la place du sien. */
async function vueAdmin(s, pageAdmin) {
    if (pageAdmin || !VUE || s.compte.role !== 'admin' || VUE === String(s.user.email).toLowerCase()) return s;
    let cible = null;
    if (APERCU) cible = apercu.comptes.find(c => c.email === VUE) || null;
    else {
        const { db, S } = await firebase();
        const snap = await S.getDoc(S.doc(db, 'comptes', VUE));
        cible = snap.exists() ? { email: snap.id, ...snap.data() } : null;
    }
    if (!cible) { location.replace('admin.html' + (APERCU ? '?apercu=admin' : '')); throw new Error('redir'); }
    emailCible = agenceDe(cible);       // utilisateur supplémentaire : on montre les données de son agence
    return { user: { email: cible.email, displayName: '', uid: s.user.uid }, compte: { ...cible }, vue: { admin: s.user.email } };
}

/* ---------- Gestion des comptes (admin) ---------- */
export async function listerComptes() {
    if (APERCU) return apercu.comptes.map(c => ({ ...c }));
    const { db, S } = await firebase();
    const snap = await S.getDocs(S.collection(db, 'comptes'));
    return snap.docs.map(d => ({ email: d.id, ...d.data() })).sort((a, b) => (a.agence || '').localeCompare(b.agence || '', 'fr'));
}

export async function enregistrerCompte({ email, agence, role, actif = true, agents, formule, rattache, suspenduLe }) {
    email = email.trim().toLowerCase();
    const data = { agence: agence.trim(), role: role === 'admin' ? 'admin' : 'agence', actif: !!actif };
    if (agents !== undefined) data.agents = agents;      // sinon, les agents déjà enregistrés sont conservés
    if (formule !== undefined) data.formule = formule;   // { id, nom, prix, debut } ou null (contrat personnalisé)
    if (rattache !== undefined) data.rattache = rattache || null;   // e-mail du compte principal, ou null = compte principal
    // Date de suspension de l'accès (alerte admin après 30 jours) ; effacée quand l'accès est réactivé
    if (data.actif) data.suspenduLe = null; else if (suspenduLe) data.suspenduLe = suspenduLe;
    if (APERCU) {
        const i = apercu.comptes.findIndex(c => c.email === email);
        if (i >= 0) apercu.comptes[i] = { ...apercu.comptes[i], ...data }; else apercu.comptes.push({ email, ...data });
        if (data.rattache === null) delete apercu.comptes[i >= 0 ? i : apercu.comptes.length - 1].rattache;
        if (data.suspenduLe === null) delete apercu.comptes[i >= 0 ? i : apercu.comptes.length - 1].suspenduLe;
        return;
    }
    const { db, S } = await firebase();
    if (data.rattache === null) data.rattache = S.deleteField();
    if (data.suspenduLe === null) data.suspenduLe = S.deleteField();
    const { agents: listeAgents, ...reste } = data;
    const ref = S.doc(db, 'comptes', email);
    await S.setDoc(ref, { ...reste, misAJourLe: S.serverTimestamp() }, { merge: true });
    // updateDoc remplace le champ « agents » en entier (setDoc + merge garderait un agent retiré).
    if (listeAgents !== undefined) await S.updateDoc(ref, { agents: listeAgents });
}

/* ---------- Utilisateurs supplémentaires gérés par l'agence elle-même ----------
   Le compte principal ajoute ou retire ses collègues ; ils sont rattachés à son agence et reçoivent
   automatiquement son contrat (agents, formule). Les règles Firestore vérifient tout cela côté serveur. */
export async function listerMembres(emailPrincipal) {
    if (APERCU) return apercu.comptes.filter(c => c.rattache === emailPrincipal).map(c => ({ ...c }));
    const { db, S } = await firebase();
    const snap = await S.getDocs(S.query(S.collection(db, 'comptes'), S.where('rattache', '==', emailPrincipal)));
    return snap.docs.map(d => ({ email: d.id, ...d.data() })).sort((a, b) => a.email.localeCompare(b.email));
}
export async function ajouterMembre(principal, email) {
    if (lectureSeule()) throw erreurCode('lecture-seule');
    email = String(email || '').trim().toLowerCase();
    const data = { agence: principal.agence || '', role: 'agence', actif: true, agents: principal.agents || {},
        formule: principal.formule || null, rattache: principal.email, ajoutePar: principal.email };
    if (APERCU) {
        if (apercu.comptes.some(c => c.email === email)) throw erreurCode('deja-inscrit');
        apercu.comptes.push({ email, ...data });
        return;
    }
    const { db, S } = await firebase();
    // setDoc sans fusion : si l'adresse a déjà un accès, c'est une modification → refusée par les règles
    await S.setDoc(S.doc(db, 'comptes', email), { ...data, misAJourLe: S.serverTimestamp() });
}
export async function retirerMembre(principal, email) {
    if (lectureSeule()) throw erreurCode('lecture-seule');
    if (APERCU) { apercu.comptes = apercu.comptes.filter(c => !(c.email === email && c.rattache === principal.email)); return; }
    const { db, S } = await firebase();
    await S.deleteDoc(S.doc(db, 'comptes', email));
}

/** Admin : garde la trace de la dernière invitation envoyée (comptes/{email}.invitation). */
export async function noterInvitation(email, info) {
    if (APERCU) { const c = apercu.comptes.find(x => x.email === email); if (c) c.invitation = info; return; }
    const { db, S } = await firebase();
    await S.updateDoc(S.doc(db, 'comptes', email), { invitation: info });
}

export async function supprimerCompte(email) {
    if (APERCU) { apercu.comptes = apercu.comptes.filter(c => c.email !== email); return; }
    const { db, S } = await firebase();
    await S.deleteDoc(S.doc(db, 'comptes', email));
}

/* ---------- Historique des publications (barre « Mes publications ») ----------
   Firestore : comptes/{email}/historique/{session} — un document par brouillon ou publication :
     { cle, session, parcours, type, titre, statut: 'brouillon'|'publie'|'programme'|'rejete',
       apercu: { titre, texte, banniere, version, images, video, sondage, contenu }, donnees, reseaux, programme, cree, maj }
   Les règles Firestore n'autorisent chaque compte qu'à son propre historique. */
const CLE_HIST_APERCU = 'euphoria-historique';
const histApercu = () => { try { return JSON.parse(localStorage.getItem(CLE_HIST_APERCU)) || []; } catch { return []; } };
const histApercuEcrire = l => { try { localStorage.setItem(CLE_HIST_APERCU, JSON.stringify(l.slice(0, 200))); } catch { /* stockage plein */ } };
async function refHistorique() {
    const { auth, db, S } = await firebase();
    const email = emailCible || emailAgence || (auth.currentUser?.email || '').toLowerCase();
    if (!email) throw new Error('non connecté');
    return { col: S.collection(db, 'comptes', email, 'historique'), db, S };
}
/** Les 100 éléments les plus récents. */
export async function listerHistorique() {
    if (APERCU) return histApercu();
    const { col, S } = await refHistorique();
    const snap = await S.getDocs(S.query(col, S.orderBy('maj', 'desc'), S.limit(100)));
    return snap.docs.map(d => ({ cle: d.id, ...d.data() }));
}
/** Suit l'historique en direct (Firestore, sans passer par n8n). Renvoie une fonction pour arrêter. */
export async function ecouterHistorique(surListe, surErreur) {
    if (APERCU) return () => {};
    const { col, S } = await refHistorique();
    return S.onSnapshot(S.query(col, S.orderBy('maj', 'desc'), S.limit(100)),
        snap => surListe(snap.docs.map(d => ({ cle: d.id, ...d.data() }))), e => surErreur && surErreur(e));
}
/** Crée ou met à jour un élément (clé = identifiant de session). */
export async function enregistrerHistorique(p) {
    if (emailCible) throw LECTURE_SEULE();
    const propre = JSON.parse(JSON.stringify(p));           // Firestore refuse les valeurs « undefined »
    if (!propre.par) propre.par = await emailConnecte();    // qui, dans l'agence, a créé l'élément
    if (APERCU) { histApercuEcrire([propre, ...histApercu().filter(x => x.cle !== propre.cle)]); return; }
    const { col, S } = await refHistorique();
    await S.setDoc(S.doc(col, String(propre.cle)), propre);
}
/* ---------- Statistiques anonymes ----------
   L'historique n'est gardé que 7 jours (contrat). Avant de supprimer un élément, on ajoute 1 à un compteur anonyme :
   comptes/{email}/historique/stats-AAAA-MM = { type: 'stats', mois, compteurs: { 'JJ|parcours|statut|reseaux|versions|vidéo depuis photo': nombre } }.
   Aucun texte, titre, image, lien, nom de bien ni identifiant : seulement de quoi refaire les statistiques.
   Ce document n'a pas de champ « maj » : il n'apparaît donc jamais dans la liste de l'historique. */
export const PREFIXE_STATS = 'stats-';
const motStat = v => String(v || '').toLowerCase().replace(/[|+.]/g, '').slice(0, 20);
const deux = n => String(n).padStart(2, '0');
/** Clé du compteur d'un élément de l'historique (null si sans date). */
export function cleStat(h) {
    const d = new Date(h.cree || h.maj);
    if (isNaN(d)) return null;
    const reseaux = (Array.isArray(h.reseaux) ? h.reseaux : []).map(motStat).filter(Boolean).sort().join('+');
    const versions = Math.max(1, Math.min(20, Math.round(Number((h.apercu || {}).version)) || 1));
    const depuisPhoto = (h.donnees || {}).source === 'photo' ? 1 : 0;
    return { mois: d.getFullYear() + '-' + deux(d.getMonth() + 1),
        cle: [deux(d.getDate()), motStat(h.parcours) || motStat(h.type), motStat(h.statut), reseaux, versions, depuisPhoto].join('|') };
}
/** Supprime une liste d'éléments, après les avoir comptés dans les statistiques anonymes (par lots de 100). */
export async function supprimerHistorique(cles) {
    if (emailCible) throw LECTURE_SEULE();
    cles = cles.map(String).filter(c => !c.startsWith(PREFIXE_STATS));
    if (APERCU) { histApercuEcrire(histApercu().filter(x => !cles.includes(x.cle))); return; }
    const { col, db, S } = await refHistorique();
    for (let i = 0; i < cles.length; i += 100) {
        const refs = cles.slice(i, i + 100).map(c => S.doc(col, c));
        // Transaction : un élément déjà supprimé (autre onglet) n'est pas compté deux fois
        await S.runTransaction(db, async tx => {
            const docs = await Promise.all(refs.map(r => tx.get(r)));
            const parMois = {};
            docs.forEach(d => {
                const k = d.exists() && cleStat(d.data());
                if (!k) return;
                const m = parMois[k.mois] || (parMois[k.mois] = {});
                m[k.cle] = (m[k.cle] || 0) + 1;
            });
            Object.entries(parMois).forEach(([mois, c]) => tx.set(S.doc(col, PREFIXE_STATS + mois),
                { type: 'stats', mois, compteurs: Object.fromEntries(Object.entries(c).map(([k, n]) => [k, S.increment(n)])) }, { merge: true }));
            refs.forEach(r => tx.delete(r));
        });
    }
}

/** Réglages de l'historique du compte : { septJours: true|false }. Document comptes/{email}/reglages/historique. */
export async function lireReglagesHistorique() {
    if (APERCU) { try { return JSON.parse(localStorage.getItem('euphoria-historique-reglages')) || {}; } catch { return {}; } }
    const { auth, db, S } = await firebase();
    const snap = await S.getDoc(S.doc(db, 'comptes', emailCible || emailAgence || auth.currentUser.email.toLowerCase(), 'reglages', 'historique'));
    return snap.exists() ? snap.data() : {};
}
export async function enregistrerReglagesHistorique(r) {
    if (emailCible) throw LECTURE_SEULE();
    if (APERCU) { try { localStorage.setItem('euphoria-historique-reglages', JSON.stringify(r)); } catch { /* rien */ } return; }
    const { auth, db, S } = await firebase();
    await S.setDoc(S.doc(db, 'comptes', emailAgence || auth.currentUser.email.toLowerCase(), 'reglages', 'historique'), r, { merge: true });
}

/* ---------- Admin : activité et sécurité de chaque compte ----------
   Lit comptes/{email}/reglages/securite (dernière connexion, double authentification)
   et compte les éléments de comptes/{email}/historique (brouillons, publications). */
const APERCU_ACTIVITE = {
    'goran@euphor-ia.be': { doubleAuth: true, derniereConnexion: new Date(Date.now() - 36e5).toISOString(), nbConnexions: 42, brouillons: 0, publications: 3 },
    'contact@agence-exemple.be': { doubleAuth: true, derniereConnexion: new Date(Date.now() - 3 * 864e5).toISOString(), nbConnexions: 12, brouillons: 2, publications: 9 },
    'info@immo-demo.be': { doubleAuth: false, derniereConnexion: '', nbConnexions: 0, brouillons: 0, publications: 0 }
};
export async function activiteCompte(email) {
    if (APERCU) return { ...(APERCU_ACTIVITE[email] || { doubleAuth: false, brouillons: 0, publications: 0 }) };
    const { db, S } = await firebase();
    const col = S.collection(db, 'comptes', email, 'historique');
    const nb = async q => { try { return (await S.getCountFromServer(q)).data().count; } catch { return null; } };
    const [secu, brouillons, publications] = await Promise.all([
        S.getDoc(S.doc(db, 'comptes', email, 'reglages', 'securite')).then(d => d.exists() ? d.data() : {}).catch(() => ({})),
        nb(S.query(col, S.where('statut', '==', 'brouillon'))),
        nb(S.query(col, S.where('statut', 'in', ['publie', 'programme'])))
    ]);
    return { ...secu, brouillons, publications };
}
/** Après suppression de l'utilisateur dans Firebase Authentication : on efface la trace de double authentification. */
export async function oublierDoubleAuth(email) {
    if (APERCU) { if (APERCU_ACTIVITE[email]) APERCU_ACTIVITE[email].doubleAuth = false; return; }
    const { db, S } = await firebase();
    await S.setDoc(S.doc(db, 'comptes', email, 'reglages', 'securite'), { doubleAuth: false, reinitialiseLe: new Date().toISOString() }, { merge: true });
}

/* ---------- Admin : formules de contrat ----------
   Firestore : formules/{id} = { nom, prix (€ HT / mois), dureeMois (0 = sans fin), agents: ['reseaux', …], description } */
let formulesApercu = [
    { id: 'essentiel', nom: 'Essentiel', prix: 149, dureeMois: 12, agents: ['reseaux'], description: 'Agent réseaux sociaux' },
    { id: 'pro', nom: 'Pro', prix: 249, dureeMois: 12, agents: ['reseaux', 'email'], description: 'Réseaux sociaux + e-mail' }
];
export async function listerFormules() {
    if (APERCU) return formulesApercu.map(f => ({ ...f }));
    const { db, S } = await firebase();
    const snap = await S.getDocs(S.collection(db, 'formules'));
    return snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.prix || 0) - (b.prix || 0));
}
export async function enregistrerFormule(f) {
    const id = f.id || f.nom.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'formule';
    const data = { nom: f.nom.trim(), prix: Number(f.prix) || 0, dureeMois: Math.max(0, parseInt(f.dureeMois, 10) || 0), agents: f.agents || [], description: (f.description || '').trim() };
    if (APERCU) { formulesApercu = [...formulesApercu.filter(x => x.id !== id), { id, ...data }]; return id; }
    const { db, S } = await firebase();
    await S.setDoc(S.doc(db, 'formules', id), { ...data, misAJourLe: S.serverTimestamp() });
    return id;
}
export async function supprimerFormule(id) {
    if (APERCU) { formulesApercu = formulesApercu.filter(x => x.id !== id); return; }
    const { db, S } = await firebase();
    await S.deleteDoc(S.doc(db, 'formules', id));
}

/** Bandeau « vue admin » en haut de page. */
export function bandeauVue(compte, vue, retour = 'admin.html') {
    document.body.classList.add('vue-admin');
    const b = document.createElement('div');
    b.className = 'vue-bandeau';
    b.setAttribute('role', 'status');
    b.innerHTML = '<span>👁️ <strong></strong> — vous voyez l\'espace tel que cette agence le voit (lecture seule).</span><a class="btn-small">← Revenir à l\'admin</a>';
    b.querySelector('strong').textContent = (compte.agence || compte.email) + ' (' + compte.email + ')';
    b.querySelector('a').href = retour + (APERCU ? (retour.includes('?') ? '&' : '?') + 'apercu=admin' : '');
    b.querySelector('a').textContent = retour.startsWith('admin') ? '← Revenir à l\'admin' : '← Espace de l\'agence';
    document.body.prepend(b);
}


/* ---------- Accès partagé pour les autres modules (services.js) ---------- */
export async function outilsFirebase() { return firebase(); }
/** E-mail dont on lit les données : celui de l'agence en vue admin, sinon celui de la personne connectée. */
export async function emailDonnees() {
    if (emailCible) return emailCible;
    if (emailAgence) return emailAgence;
    if (APERCU) return apercuUser().user.email;
    const { auth } = await firebase();
    return (auth.currentUser?.email || '').toLowerCase();
}

/* ---------- Fenêtres (dialog) : un clic à côté, sur le fond assombri, ferme la fenêtre ----------
   Valable pour toutes les fenêtres des pages de l'espace (comme la photo en grand).
   On ne ferme que si le clic a commencé ET fini en dehors du cadre (pas en sélectionnant du texte). */
if (typeof document !== 'undefined' && !window.__fermetureDialogues) {
    window.__fermetureDialogues = true;
    const dehors = (dlg, e) => {
        const r = dlg.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let departDehors = false;
    document.addEventListener('mousedown', e => {
        const dlg = e.target instanceof HTMLDialogElement && e.target.open ? e.target : null;
        departDehors = !!(dlg && dehors(dlg, e));
    }, true);
    document.addEventListener('click', e => {
        const dlg = e.target;
        if (!(dlg instanceof HTMLDialogElement) || !dlg.open || !departDehors || !dehors(dlg, e)) return;
        departDehors = false;
        dlg.close('');      // comme « Annuler » : rien n'est enregistré
    });
}
/** E-mail de la personne réellement connectée (même en vue admin). */
export async function emailConnecte() {
    if (APERCU) return apercuUser().user.email;
    const { auth } = await firebase();
    return (auth.currentUser?.email || '').toLowerCase();
}
