/* EuphorIA — authentification et comptes (V3)
   Connexion Google / Microsoft via Firebase Authentication.
   Les droits d'accès sont dans Firestore : collection « comptes »,
   un document par adresse e-mail (en minuscules) :
     { agence: 'Nom de l'agence', role: 'agence' | 'admin', actif: true }
*/
import { firebaseConfig } from './firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
const params = new URLSearchParams(location.search);
export const APERCU = !firebaseConfig.apiKey || params.has('apercu');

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
        { email: 'contact@agence-exemple.be', agence: 'Agence Exemple', role: 'agence', actif: true },
        { email: 'info@immo-demo.be', agence: 'Immo Démo', role: 'agence', actif: false }
    ]
};
function apercuUser() {
    const c = apercu.role === 'admin' ? apercu.comptes[0] : apercu.comptes[1];
    return { user: { email: c.email, displayName: c.role === 'admin' ? 'Goran (aperçu)' : 'Agence Exemple (aperçu)' }, compte: { ...c } };
}

/* ---------- Connexion ---------- */
const MESSAGES = {
    'auth/popup-blocked': 'La fenêtre de connexion a été bloquée par votre navigateur. Autorisez les fenêtres pop-up pour ce site, puis réessayez.',
    'auth/account-exists-with-different-credential': 'Cette adresse est déjà liée à un autre mode de connexion. Utilisez le bouton Google ou Microsoft que vous avez choisi la première fois.',
    'auth/unauthorized-domain': 'Ce domaine n\'est pas autorisé pour la connexion. Ajoutez-le dans Firebase → Authentication → Paramètres → Domaines autorisés.',
    'auth/network-request-failed': 'Connexion internet indisponible. Vérifiez votre réseau, puis réessayez.',
    'acces': 'Ce compte n\'a pas accès à l\'espace client. Si vous êtes client d\'EuphorIA, contactez-nous pour l\'activer.'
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

/** Ouvre la fenêtre Google ou Microsoft, puis vérifie que le compte est autorisé. */
export async function connecter(fournisseur) {
    if (APERCU) return apercuUser();
    const { auth, A } = await firebase();
    const provider = fournisseur === 'microsoft' ? new A.OAuthProvider('microsoft.com') : new A.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const res = await A.signInWithPopup(auth, provider);
    const compte = await lireCompte(res.user.email);
    if (!compte) { await A.signOut(auth); const e = new Error('acces'); e.code = 'acces'; throw e; }
    return { user: res.user, compte };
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
    const compte = await lireCompte(user.email);
    return compte ? { user, compte } : null;
}

/** Jeton Firebase de l'utilisateur, à transmettre à n8n pour vérifier son identité. */
export async function jetonId() {
    if (APERCU) return null;
    const { auth } = await firebase();
    return auth.currentUser ? auth.currentUser.getIdToken() : null;
}

/** Protège une page : renvoie vers la connexion si besoin. */
export async function exigerCompte({ admin = false } = {}) {
    if (APERCU) {
        const s = apercuUser();
        if (admin && s.compte.role !== 'admin') { location.replace('espace.html' + location.search); throw new Error('redir'); }
        return s;
    }
    const s = await sessionActuelle();
    if (!s) {
        const { auth, A } = await firebase();
        const refuse = !!auth.currentUser;           // connecté, mais compte non autorisé
        if (refuse) await A.signOut(auth);
        location.replace('connexion.html' + (refuse ? '?erreur=acces' : ''));
        throw new Error('redir');
    }
    if (admin && s.compte.role !== 'admin') { location.replace('espace.html'); throw new Error('redir'); }
    return s;
}

/* ---------- Gestion des comptes (admin) ---------- */
export async function listerComptes() {
    if (APERCU) return apercu.comptes.map(c => ({ ...c }));
    const { db, S } = await firebase();
    const snap = await S.getDocs(S.collection(db, 'comptes'));
    return snap.docs.map(d => ({ email: d.id, ...d.data() })).sort((a, b) => (a.agence || '').localeCompare(b.agence || '', 'fr'));
}

export async function enregistrerCompte({ email, agence, role, actif = true }) {
    email = email.trim().toLowerCase();
    const data = { agence: agence.trim(), role: role === 'admin' ? 'admin' : 'agence', actif: !!actif };
    if (APERCU) {
        const i = apercu.comptes.findIndex(c => c.email === email);
        if (i >= 0) apercu.comptes[i] = { email, ...data }; else apercu.comptes.push({ email, ...data });
        return;
    }
    const { db, S } = await firebase();
    await S.setDoc(S.doc(db, 'comptes', email), { ...data, misAJourLe: S.serverTimestamp() }, { merge: true });
}

export async function supprimerCompte(email) {
    if (APERCU) { apercu.comptes = apercu.comptes.filter(c => c.email !== email); return; }
    const { db, S } = await firebase();
    await S.deleteDoc(S.doc(db, 'comptes', email));
}
