/* EuphorIA — page de connexion (V3)
   1) Google ou Microsoft ; 2) code de l'application d'authentification (double authentification obligatoire).
   Première fois : installation de l'application (QR code), puis reconnexion avec le code. */
import { connecter, sessionActuelle, messageErreur, APERCU, validerCodeConnexion, preparerDoubleAuth, terminerDoubleAuth, annulerConnexion } from './auth.js';
import { FOURNISSEURS } from './firebase-config.js';

const $ = id => document.getElementById(id);
// On retire les boutons des fournisseurs non activés (ex. Microsoft).
document.querySelectorAll('[data-fournisseur]').forEach(b => {
    if (!FOURNISSEURS.includes(b.dataset.fournisseur)) b.remove();
});
const boutons = document.querySelectorAll('[data-fournisseur]');
const suite = () => 'espace.html' + (APERCU ? location.search.replace(/[?&]mfa=[^&]*/, '') || '?apercu' : '');

function erreur(code) {
    const box = $('login-error');
    if (!code) { box.hidden = true; return; }
    box.textContent = messageErreur(code);
    box.hidden = false;
}
function info(texte) {
    $('login-ok').textContent = texte || '';
    $('login-ok').hidden = !texte;
}
function occupe(on) {
    boutons.forEach(b => { b.disabled = on; });
    document.querySelectorAll('.mfa-etape button').forEach(b => { b.disabled = on; });
    $('login-wait').hidden = !on;
}
/** Affiche une étape : 'boutons' (Google / Microsoft), 'code' ou 'inscription'. */
function etape(nom) {
    document.querySelector('.login-buttons').hidden = nom !== 'boutons';
    $('etape-code').hidden = nom !== 'code';
    $('etape-inscription').hidden = nom !== 'inscription';
    $('login-wait').textContent = nom === 'boutons' ? 'Connexion en cours… terminez dans la fenêtre qui s\'est ouverte.' : 'Vérification…';
    const champ = nom === 'code' ? $('code-connexion') : nom === 'inscription' ? $('code-inscription') : null;
    if (champ) { champ.value = ''; setTimeout(() => champ.focus(), 50); }
}
function dessinerQr(uri) {
    const box = $('mfa-qr');
    box.innerHTML = '';
    if (typeof window.qrcode !== 'function') { box.textContent = 'QR code indisponible : utilisez la clé ci-dessous.'; $('etape-inscription').querySelector('details').open = true; return; }
    const qr = window.qrcode(0, 'M');
    qr.addData(uri);
    qr.make();
    box.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true });
}
async function lancerInscription() {
    etape('inscription');
    occupe(true);
    try {
        const d = APERCU ? { uri: 'otpauth://totp/EuphorIA:apercu@exemple.be?secret=JBSWY3DPEHPK3PXP&issuer=EuphorIA', cle: 'JBSWY3DPEHPK3PXP', email: 'apercu@exemple.be' } : await preparerDoubleAuth();
        dessinerQr(d.uri);
        $('mfa-cle').textContent = d.cle.replace(/(.{4})/g, '$1 ').trim();
        $('mfa-email').textContent = d.email;
    } catch (e) {
        await annulerConnexion();
        etape('boutons');
        erreur(e.code || 'inconnu');
    } finally { occupe(false); }
}
/** Gère la fin d'une connexion (réussie ou demandant une étape de plus). */
async function issue(promesse) {
    erreur(null);
    info('');
    occupe(true);
    try {
        await promesse;
        location.replace(suite());
    } catch (e) {
        occupe(false);
        if (e.code === 'mfa-code') return etape('code');
        if (e.code === 'mfa-inscription') return lancerInscription();
        if (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request') return;
        erreur(e.code || 'inconnu');
        if (['auth/invalid-multi-factor-session', 'auth/totp-challenge-timeout', 'acces'].includes(e.code)) etape('boutons');
    }
}

const code = new URLSearchParams(location.search).get('erreur');
if (code) erreur(code);
if (APERCU) $('apercu-note').hidden = false;

// Déjà connecté (avec le code) : on passe directement à l'espace.
sessionActuelle().then(s => { if (s) location.replace(suite()); }).catch(() => {});

boutons.forEach(b => b.addEventListener('click', () => issue(connecter(b.dataset.fournisseur))));

const seulChiffres = e => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); };
$('code-connexion').addEventListener('input', seulChiffres);
$('code-inscription').addEventListener('input', seulChiffres);

$('etape-code').addEventListener('submit', e => {
    e.preventDefault();
    issue(APERCU ? Promise.resolve() : validerCodeConnexion($('code-connexion').value.trim()));
});
$('etape-inscription').addEventListener('submit', async e => {
    e.preventDefault();
    erreur(null);
    occupe(true);
    try {
        if (!APERCU) await terminerDoubleAuth($('code-inscription').value.trim());
        occupe(false);
        etape('boutons');
        info('✅ Double authentification activée ! Reconnectez-vous : le code de votre application vous sera demandé.');
    } catch (err) {
        occupe(false);
        erreur(err.code || 'inconnu');
    }
});
document.querySelectorAll('[data-annuler]').forEach(b => b.addEventListener('click', async () => {
    await annulerConnexion();
    erreur(null);
    etape('boutons');
}));
$('mfa-copier').addEventListener('click', () => {
    navigator.clipboard?.writeText($('mfa-cle').textContent.replace(/\s/g, '')).then(() => { $('mfa-copier').textContent = 'Copié ✓'; }).catch(() => {});
});

// Aperçu des étapes (sans Firebase) : connexion.html?apercu&mfa=code ou ?apercu&mfa=inscription
const voir = new URLSearchParams(location.search).get('mfa');
if (APERCU && voir === 'code') etape('code');
if (APERCU && voir === 'inscription') lancerInscription();
