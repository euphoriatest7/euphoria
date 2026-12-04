/* EuphorIA — espace admin : gestion des comptes (V3) */
import { exigerCompte, deconnecter, listerComptes, enregistrerCompte, supprimerCompte, APERCU } from './auth.js';

const $ = id => document.getElementById(id);
let moi = null;

function toast(texte, type) {
    const t = $('toast');
    t.textContent = texte;
    t.className = 'toast show' + (type ? ' ' + type : '');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('show'), 2800);
}

function cellule(tr, texte, cls) {
    const td = document.createElement('td');
    if (cls) td.className = cls;
    td.textContent = texte;
    tr.appendChild(td);
    return td;
}

async function afficher() {
    const tbody = $('comptes');
    tbody.innerHTML = '<tr><td colspan="5" class="muted">Chargement…</td></tr>';
    let liste;
    try { liste = await listerComptes(); }
    catch (e) { console.error(e); tbody.innerHTML = '<tr><td colspan="5" class="err">Impossible de charger les comptes (vérifiez les règles Firestore).</td></tr>'; return; }
    tbody.innerHTML = '';
    $('count').textContent = liste.length + ' compte' + (liste.length > 1 ? 's' : '');
    if (!liste.length) { tbody.innerHTML = '<tr><td colspan="5" class="muted">Aucun compte pour l\'instant.</td></tr>'; return; }
    liste.forEach(c => {
        const tr = document.createElement('tr');
        const soi = c.email === moi;
        cellule(tr, c.email, 'mail').dataset.label = 'E-mail';
        cellule(tr, c.agence || '—').dataset.label = 'Agence';
        const r = cellule(tr, '');
        r.dataset.label = 'Rôle';
        r.innerHTML = '<span class="pill ' + (c.role === 'admin' ? 'pill-admin' : '') + '">' + (c.role === 'admin' ? 'Admin' : 'Agence') + '</span>';

        const st = cellule(tr, '');
        st.dataset.label = 'Accès';
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.className = 'switch' + (c.actif !== false ? ' on' : '');
        sw.setAttribute('role', 'switch');
        sw.setAttribute('aria-checked', String(c.actif !== false));
        sw.setAttribute('aria-label', 'Accès de ' + c.email);
        sw.disabled = soi;
        sw.title = soi ? 'Vous ne pouvez pas désactiver votre propre compte' : '';
        sw.addEventListener('click', async () => {
            sw.disabled = true;
            try { await enregistrerCompte({ ...c, actif: c.actif === false }); toast(c.actif === false ? 'Accès activé.' : 'Accès suspendu.'); }
            catch (e) { console.error(e); toast('Modification refusée.', 'err'); }
            afficher();
        });
        st.appendChild(sw);

        const ac = cellule(tr, '', 'actions');
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'link-danger';
        del.textContent = 'Supprimer';
        del.disabled = soi;
        del.addEventListener('click', async () => {
            if (!confirm('Supprimer l\'accès de ' + c.email + ' ? La personne ne pourra plus se connecter.')) return;
            try { await supprimerCompte(c.email); toast('Compte supprimé.'); }
            catch (e) { console.error(e); toast('Suppression refusée.', 'err'); }
            afficher();
        });
        ac.appendChild(del);
        tbody.appendChild(tr);
    });
}

async function init() {
    const { user } = await exigerCompte({ admin: true });
    moi = user.email.toLowerCase();
    $('user-email').textContent = user.email;
    if (APERCU) { $('apercu-note').hidden = false; $('back').href = 'espace.html' + location.search; }
    $('logout').addEventListener('click', deconnecter);

    $('form-compte').addEventListener('submit', async e => {
        e.preventDefault();
        const f = e.target;
        const btn = f.querySelector('button[type=submit]');
        btn.disabled = true;
        try {
            await enregistrerCompte({ email: f.email.value, agence: f.agence.value, role: f.role.value, actif: true });
            toast('Accès enregistré pour ' + f.email.value.trim().toLowerCase() + '.');
            f.reset();
            afficher();
        } catch (err) { console.error(err); toast('Enregistrement refusé.', 'err'); }
        btn.disabled = false;
    });
    document.body.classList.remove('loading');
    afficher();
}
init().catch(e => { if (e.message !== 'redir') { console.error(e); location.replace('connexion.html?erreur=inconnu'); } });
