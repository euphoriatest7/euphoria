/* EuphorIA — Mes documents (V3) : liens ajoutés par l'admin (devis, contrat, RGPD, factures). */
import { $, ouvrirPage, suffixe, echapper } from './page.js';
import { listerDocuments, TYPES_DOCUMENT } from './services.js';

let documents = [], filtre = '';

/** Lien de téléchargement direct quand c'est possible (Google Drive, Docs, Sheets, Slides ou fichier direct), sinon null. */
function lienTelechargement(url) {
    const u = String(url || '');
    let m = u.match(/docs\.google\.com\/(document|spreadsheets|presentation)\/d\/([\w-]{20,})/);
    if (m) return 'https://docs.google.com/' + m[1] + '/d/' + m[2] + '/export?format=' + (m[1] === 'spreadsheets' ? 'xlsx' : 'pdf');
    m = u.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:.*&)?id=)([\w-]{20,})/);
    if (m) return 'https://drive.google.com/uc?export=download&id=' + m[1];
    if (/^https:\/\/\S+\.(pdf|docx?|xlsx?|pptx?|zip|jpe?g|png)(\?|$)/i.test(u)) return u;
    return null;
}

function afficher() {
    const ul = $('doc-liste');
    ul.innerHTML = '';
    const liste = documents.filter(d => !filtre || d.type === filtre);
    if (!liste.length) {
        ul.innerHTML = '<li class="doc-vide">' + (documents.length ? 'Aucun document de ce type.' : '📭 Aucun document pour l\'instant. EuphorIA ajoutera ici votre devis, votre contrat, l\'accord de traitement des données et vos factures.') + '</li>';
        return;
    }
    liste.forEach(d => {
        const t = TYPES_DOCUMENT[d.type] || TYPES_DOCUMENT.autre;
        const li = document.createElement('li');
        li.className = 'doc';
        const date = d.date ? new Date(d.date + 'T12:00:00').toLocaleDateString('fr-BE', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
        li.innerHTML = '<span class="doc-ico" aria-hidden="true">' + t.icone + '</span>'
            + '<div class="doc-infos"><strong>' + echapper(d.titre || t.nom) + '</strong><small>' + echapper([t.nom, date, d.montant ? Number(d.montant).toLocaleString('fr-BE') + ' €' : ''].filter(Boolean).join(' · ')) + '</small></div>';
        if (/^https:\/\//.test(d.url || '')) {
            const boutons = document.createElement('div');
            boutons.className = 'doc-boutons';
            const dl = lienTelechargement(d.url);
            if (dl) {
                const b = document.createElement('a');
                b.className = 'btn-small btn-dl';
                b.href = dl; b.rel = 'noopener';
                b.setAttribute('download', '');
                b.textContent = '⬇️ Télécharger';
                b.setAttribute('aria-label', 'Télécharger ' + (d.titre || t.nom));
                boutons.appendChild(b);
            }
            const a = document.createElement('a');
            a.className = 'btn-small';
            a.href = d.url; a.target = '_blank'; a.rel = 'noopener';
            a.textContent = 'Ouvrir ↗';
            a.setAttribute('aria-label', 'Ouvrir ' + (d.titre || t.nom) + ' (nouvel onglet)');
            boutons.appendChild(a);
            li.appendChild(boutons);
        }
        ul.appendChild(li);
    });
}
function filtres() {
    const box = $('doc-filtres');
    const presents = Object.keys(TYPES_DOCUMENT).filter(k => documents.some(d => d.type === k));
    if (presents.length < 2) { box.hidden = true; return; }
    box.innerHTML = '';
    [['', 'Tous (' + documents.length + ')'], ...presents.map(k => [k, TYPES_DOCUMENT[k].icone + ' ' + TYPES_DOCUMENT[k].nom.replace(/ \(.*\)/, '') + ' (' + documents.filter(d => d.type === k).length + ')'])].forEach(([k, lib]) => {
        const b = document.createElement('button');
        b.type = 'button'; b.setAttribute('role', 'tab'); b.textContent = lib;
        b.setAttribute('aria-selected', String(k === filtre));
        b.addEventListener('click', () => { filtre = k; filtres(); afficher(); });
        box.appendChild(b);
    });
}
async function init() {
    await ouvrirPage();
    $('doc-demander').href = 'demandes.html?type=contact' + suffixe('demandes.html?type=contact');
    try { documents = await listerDocuments(); }
    catch (e) { console.error(e); $('doc-liste').innerHTML = '<li class="err">Documents indisponibles (' + echapper(e.message) + ').</li>'; return; }
    filtres();
    afficher();
}
init().catch(e => { if (e.message !== 'redir') { console.error(e); location.replace('connexion.html?erreur=inconnu'); } });
