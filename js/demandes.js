/* EuphorIA — demandes de l'agence (V3) : modification, problème, question ; suivi du statut et de la réponse. */
import { $, ouvrirPage, toast, echapper, dateHeure } from './page.js';
import { creerDemande, mesDemandes, marquerLue, TYPES_DEMANDE, STATUTS_DEMANDE } from './services.js';

let session = null, type = 'modification';
const AIDES = {
    modification: 'Une nouvelle règle, une nouvelle information, un ton différent, un nouveau type de publication ou d\'e-mail à traiter…',
    probleme: 'Décrivez ce qui ne fonctionne pas : quel agent, ce que vous faisiez, le message d\'erreur éventuel. Prise en charge sous 48 heures. Pour nous aider, vos 20 dernières actions sur le site (pages ouvertes, échanges avec l\'agent, erreurs) seront jointes à votre signalement.',
    contact: 'Une question sur votre abonnement, votre contrat, une facture ou le fonctionnement de vos agents ?'
};
const PLACEHOLDERS = {
    modification: 'Ex. : ajouter notre numéro de téléphone à la fin de chaque publication.',
    probleme: 'Ex. : depuis ce matin, l\'aperçu de la vidéo ne s\'affiche plus après l\'envoi.',
    contact: 'Ex. : est-il possible d\'ajouter l\'agent e-mail à notre contrat ?'
};

function choisirType(t) {
    type = TYPES_DEMANDE[t] ? t : 'contact';
    document.querySelectorAll('#dem-types button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.type === type)));
    $('dem-aide').textContent = AIDES[type];
    $('form-demande').message.placeholder = PLACEHOLDERS[type];
    $('dem-agent-champ').hidden = type === 'contact';
    $('dem-urgence-champ').hidden = type !== 'probleme';
}

async function afficherListe() {
    const ul = $('dem-liste');
    let liste;
    try { liste = await mesDemandes(); }
    catch (e) { console.error(e); ul.innerHTML = '<li class="err">Demandes indisponibles (' + echapper(e.message) + ').</li>'; return; }
    $('dem-nb').textContent = liste.length ? liste.length + ' demande' + (liste.length > 1 ? 's' : '') : '';
    ul.innerHTML = '';
    if (!liste.length) { ul.innerHTML = '<li class="doc-vide">Vous n\'avez encore envoyé aucune demande.</li>'; return; }
    liste.forEach(d => {
        const t = TYPES_DEMANDE[d.type] || TYPES_DEMANDE.contact, st = STATUTS_DEMANDE[d.statut] || STATUTS_DEMANDE.nouveau;
        const nouveau = !d.luAgence;
        const li = document.createElement('li');
        li.className = 'dem' + (nouveau ? ' non-lue' : '');
        li.innerHTML = '<details' + (nouveau ? ' open' : '') + '><summary>'
            + '<span class="dem-ico" aria-hidden="true">' + t.icone + '</span>'
            + '<span class="dem-titre"><strong>' + echapper(d.sujet || t.nom) + '</strong><small>' + t.court + ' · envoyée le ' + dateHeure(d.cree) + (d.compte && d.email !== d.compte ? ' par ' + echapper(d.email) : '') + '</small></span>'
            + (nouveau ? '<span class="pill pill-nouveau">Nouveau</span>' : '')
            + '<span class="pill statut-' + echapper(d.statut || 'nouveau') + '">' + st.icone + ' ' + st.nom + '</span>'
            + '</summary><div class="dem-corps"><p class="dem-message"></p>'
            + (d.reponse ? '<div class="dem-reponse"><strong>💬 Réponse d\'EuphorIA</strong><small>' + dateHeure(d.reponduLe || d.maj) + '</small><p></p></div>' : '<p class="muted dem-attente">' + (d.statut === 'resolu' ? 'Demande marquée comme résolue.' : 'EuphorIA a bien reçu votre demande et vous répondra ici.') + '</p>')
            + '</div></details>';
        li.querySelector('.dem-message').textContent = d.message || '';
        if (d.reponse) li.querySelector('.dem-reponse p').textContent = d.reponse;
        ul.appendChild(li);
        if (nouveau) marquerLue(d.id, 'agence').catch(() => {});
    });
}

async function envoyer(e) {
    e.preventDefault();
    const f = $('form-demande');
    const sujet = f.sujet.value.trim(), message = f.message.value.trim();
    if (!sujet) { toast('Indiquez un sujet.', 'err'); f.sujet.focus(); return; }
    if (message.length < 10) { toast('Décrivez votre demande en quelques phrases.', 'err'); f.message.focus(); return; }
    const btn = $('dem-envoyer');
    btn.disabled = true;
    btn.textContent = 'Envoi…';
    try {
        await creerDemande({ type, sujet, message, agent: type === 'contact' ? '' : f.agent.value, urgence: type === 'probleme' ? f.urgence.value : 'normale' }, session.compte);
        toast('✅ Demande envoyée. EuphorIA vous répondra ici.');
        f.reset();
        $('dem-compteur').textContent = '0 / 5000';
        choisirType(type);
        await afficherListe();
    } catch (err) {
        console.error(err);
        toast(err.code === 'lecture-seule' ? 'Vue admin : lecture seule, rien n\'est envoyé.' : 'Envoi impossible (' + err.message + '). Réessayez dans un instant.', 'err');
    }
    btn.disabled = false;
    btn.textContent = 'Envoyer la demande';
}

async function init() {
    session = await ouvrirPage();
    document.querySelectorAll('#dem-types button').forEach(b => b.addEventListener('click', () => choisirType(b.dataset.type)));
    const p = new URLSearchParams(location.search);
    choisirType(p.get('type'));
    // Venue d'une tuile d'agent verrouillée : sujet et message pré-remplis, prêts à envoyer
    if (p.get('sujet')) $('form-demande').sujet.value = p.get('sujet').slice(0, 140);
    if (p.get('message')) {
        $('form-demande').message.value = p.get('message').slice(0, 5000);
        $('dem-compteur').textContent = $('form-demande').message.value.length + ' / 5000';
    }
    if (p.get('sujet') || p.get('message')) {
        $('form-demande').scrollIntoView({ block: 'start' });
        $('form-demande').message.focus();
        // On nettoie l'adresse pour qu'un rechargement ne remette pas le texte
        ['sujet', 'message', 'type'].forEach(k => p.delete(k));
        history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p.toString().replace(/=(&|$)/g, '$1') : ''));
    }
    $('form-demande').message.addEventListener('input', e => { $('dem-compteur').textContent = e.target.value.length + ' / 5000'; });
    $('form-demande').addEventListener('submit', envoyer);
    if (session.vue) $('form-demande').querySelectorAll('input, select, textarea, button').forEach(x => { x.disabled = true; });
    afficherListe();
}
init().catch(e => { if (e.message !== 'redir') { console.error(e); location.replace('connexion.html?erreur=inconnu'); } });
