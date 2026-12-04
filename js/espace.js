/* EuphorIA — espace client (V3) */
import { exigerCompte, deconnecter, APERCU } from './auth.js';
import { CONTACT_EMAIL } from './firebase-config.js';

const $ = id => document.getElementById(id);

function toast(texte) {
    const t = $('toast');
    t.textContent = texte;
    t.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('show'), 2600);
}

function mailto(sujet, compte) {
    const corps = 'Agence : ' + (compte.agence || '') + '\nAdresse du compte : ' + compte.email + '\n\n';
    return 'mailto:' + CONTACT_EMAIL + '?subject=' + encodeURIComponent(sujet) + '&body=' + encodeURIComponent(corps);
}

async function init() {
    const { user, compte } = await exigerCompte();
    const prenom = (user.displayName || '').split(' ')[0];
    $('hello').textContent = 'Bonjour' + (prenom ? ' ' + prenom : '') + ' 👋';
    $('agence').textContent = compte.agence || 'Votre agence';
    $('user-email').textContent = user.email;
    if (APERCU) $('apercu-note').hidden = false;

    document.querySelectorAll('[data-mail]').forEach(a => { a.href = mailto(a.dataset.mail, compte); });
    document.querySelectorAll('[data-bientot]').forEach(b => b.addEventListener('click', () => {
        toast('« ' + b.querySelector('h3').textContent + ' » arrive bientôt dans votre espace.');
    }));
    // En mode aperçu, on garde le paramètre ?apercu sur les liens vers les agents.
    if (APERCU) document.querySelectorAll('[data-agent]').forEach(a => {
        a.href += '&' + location.search.slice(1);
    });
    if (compte.role === 'admin') {
        const a = $('tile-admin');
        a.hidden = false;
        a.href = 'admin.html' + (APERCU ? location.search : '');
    }
    $('logout').addEventListener('click', deconnecter);
    document.body.classList.remove('loading');
}
init().catch(e => { if (e.message !== 'redir') { console.error(e); location.replace('connexion.html?erreur=inconnu'); } });
