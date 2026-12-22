/* EuphorIA — informations de l'agence (V3) : remplies par le compte principal, lues par l'équipe EuphorIA. */
import { $, ouvrirPage, toast } from './page.js';
import { lireCoordonnees, enregistrerCoordonnees, CHAMPS_COORDONNEES, creerDemande, inviterMembre } from './services.js';
import { listerMembres, ajouterMembre, retirerMembre } from './auth.js';

const CHAMPS = Object.keys(CHAMPS_COORDONNEES);
const f = $('form-infos');
let modifie = false;

function remplir(infos) {
    CHAMPS.forEach(k => { f[k].value = (infos || {})[k] || ''; });
    $('infos-maj').textContent = infos ? 'Enregistré le ' + new Date(infos.maj).toLocaleString('fr-BE') : '';
    modifie = false;
}
async function enregistrer(e) {
    e.preventDefault();
    const infos = Object.fromEntries(CHAMPS.map(k => [k, f[k].value.trim()]));
    if (!infos.contact) { toast('Indiquez une personne de contact.', 'err'); f.contact.focus(); return; }
    // « www.agence.be » → « https://www.agence.be »
    if (infos.site && !/^https?:\/\//i.test(infos.site)) infos.site = 'https://' + infos.site;
    if (infos.site && !/^https?:\/\/[^\s.]+\.[^\s]+$/i.test(infos.site)) { toast('L\'adresse du site web n\'est pas valide.', 'err'); f.site.focus(); return; }
    if (infos.telephone && infos.telephone.replace(/\D/g, '').length < 8) { toast('Le numéro de téléphone semble incomplet.', 'err'); f.telephone.focus(); return; }
    const btn = $('infos-ok');
    btn.disabled = true;
    try {
        remplir(await enregistrerCoordonnees(infos));
        toast('✅ Vos informations sont enregistrées.');
    } catch (err) {
        console.error(err);
        toast('Enregistrement impossible (' + (err.code || err.message) + '). Réessayez dans un instant.', 'err', 5000);
    }
    btn.disabled = false;
}
/* ---------- Utilisateurs supplémentaires ---------- */
const EMAIL_OK = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** E-mail d'invitation envoyé par EuphorIA (adresse EuphorIA, pas celle de l'agence). */
async function inviter(email, btn) {
    if (btn) btn.disabled = true;
    try { await inviterMembre(email); toast('✉️ Invitation envoyée à ' + email + '.'); return true; }
    catch (e) { console.error(e); toast('Invitation non envoyée : ' + e.message + '.', 'err', 7000); return false; }
    finally { if (btn) btn.disabled = false; }
}
async function initMembres(compte, vue) {
    const liste = $('membres-liste'), form = $('form-membre'), note = $('membres-note');
    // Un utilisateur supplémentaire ne gère pas les accès : seul le compte principal le peut
    if (compte.rattache) {
        liste.hidden = true; form.hidden = true;
        $('membres-intro').textContent = 'Seul le compte principal de votre agence (' + compte.rattache + ') peut ajouter ou retirer des utilisateurs.';
        return;
    }
    if (vue) { form.hidden = true; $('membres-intro').textContent = 'Utilisateurs ajoutés à cette agence (vue admin : lecture seule).'; }
    async function afficher() {
        let membres;
        try { membres = await listerMembres(compte.email); }
        catch (e) { console.error(e); liste.innerHTML = '<li class="doc-vide">Liste indisponible pour le moment (' + (e.code || e.message) + ').</li>'; return; }
        liste.innerHTML = '';
        if (!membres.length) { liste.innerHTML = '<li class="doc-vide">Aucun utilisateur supplémentaire pour l\'instant : vous êtes le seul à accéder à cet espace.</li>'; return; }
        membres.forEach(m => {
            const li = document.createElement('li');
            li.innerHTML = '<span><strong></strong><small></small></span>';
            li.querySelector('strong').textContent = m.email;
            li.querySelector('small').textContent = m.actif === false ? '⛔ Accès suspendu par EuphorIA' : 'Même accès que vous';
            if (!vue) {
                const inv = document.createElement('button');
                inv.type = 'button';
                inv.className = 'btn-small';
                inv.textContent = '✉️ Renvoyer l\'invitation';
                inv.title = 'EuphorIA renvoie l\'e-mail de connexion à ' + m.email;
                inv.addEventListener('click', () => inviter(m.email, inv));
                const del = document.createElement('button');
                del.type = 'button';
                del.className = 'link-danger';
                del.textContent = 'Retirer';
                del.addEventListener('click', async () => {
                    if (!confirm('Retirer l\'accès de ' + m.email + ' ? Il ne pourra plus se connecter à votre espace.')) return;
                    del.disabled = true;
                    try { await retirerMembre(compte, m.email); toast('Accès retiré pour ' + m.email + '.'); }
                    catch (e) { console.error(e); toast('Retrait impossible (' + (e.code || e.message) + ').', 'err', 6000); }
                    afficher();
                });
                li.append(inv, del);
            }
            liste.appendChild(li);
        });
    }
    form.addEventListener('submit', async e => {
        e.preventDefault();
        const email = form.email.value.trim().toLowerCase();
        note.textContent = '';
        if (!EMAIL_OK.test(email)) { toast('Adresse e-mail invalide.', 'err'); form.email.focus(); return; }
        if (email === compte.email) { toast('C\'est déjà votre adresse.', 'err'); return; }
        const btn = $('membre-ok');
        btn.disabled = true;
        try {
            await ajouterMembre(compte, email);
            form.reset();
            const envoye = await inviter(email);
            note.textContent = envoye ? '✅ ' + email + ' est ajouté et a reçu un e-mail d\'EuphorIA pour se connecter.'
                : '✅ ' + email + ' est ajouté, mais l\'e-mail n\'est pas parti : utilisez « Renvoyer l\'invitation ».';
            // L'équipe EuphorIA est prévenue (boîte de réception de l'admin)
            creerDemande({ type: 'contact', sujet: 'Nouvel utilisateur ajouté : ' + email,
                message: 'Le compte principal ' + compte.email + ' a ajouté l\'utilisateur ' + email + ' à l\'agence ' + (compte.agence || '') + '.' }, compte)
                .catch(err => console.warn('Admin non prévenu :', err.message));
        } catch (err) {
            console.error(err);
            const deja = err.code === 'permission-denied' || err.code === 'deja-inscrit';
            toast((deja ? 'Ajout refusé : cette adresse a peut-être déjà un accès EuphorIA, ou la règle Firestore n\'est pas encore publiée' : 'Ajout impossible') + ' (' + (err.code || err.message) + ').', 'err', 9000);
        }
        btn.disabled = false;
        afficher();
    });
    afficher();
}

async function init() {
    const { compte, vue } = await ouvrirPage();
    const bloque = vue ? 'Vue admin : lecture seule.' : compte.rattache ? 'Seul le compte principal de votre agence (' + compte.rattache + ') peut modifier ces informations.' : '';
    $('infos-note').textContent = bloque;
    if (bloque) f.querySelectorAll('input').forEach(x => { x.readOnly = true; });
    $('infos-ok').hidden = !!bloque;
    f.addEventListener('submit', e => { if (bloque) e.preventDefault(); else enregistrer(e); });
    f.addEventListener('input', () => { modifie = true; });
    window.addEventListener('beforeunload', e => { if (modifie) e.preventDefault(); });
    initMembres(compte, vue);
    try { remplir(await lireCoordonnees()); $('infos-ok').disabled = false; }
    catch (e) {
        // Sans les données actuelles, enregistrer risquerait de les effacer : le bouton reste inactif
        console.error(e);
        $('infos-note').textContent = 'Informations indisponibles pour le moment. Rechargez la page.';
    }
}
init().catch(e => { if (e.message !== 'redir') { console.error(e); location.replace('connexion.html?erreur=inconnu'); } });
