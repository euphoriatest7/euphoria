/* EuphorIA — cloche des demandes non lues pour les admins, sur toutes les pages de l'espace (hors page admin,
   qui a la sienne). Un clic sur une demande ouvre l'admin directement sur cette demande. */
import { APERCU } from './auth.js';
import { ecouterNonLues, TYPES_DEMANDE } from './services.js';

const adminUrl = (extra = '') => 'admin.html' + (APERCU ? '?apercu=admin' + (extra ? '&' + extra : '') : (extra ? '?' + extra : ''));
const quand = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('fr-BE', { day: 'numeric', month: 'short' }) + ' · ' + d.toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' }); };

export function installerCloche() {
    const user = document.querySelector('.top .user');
    if (!user || document.getElementById('cloche')) return;
    const zone = document.createElement('div');
    zone.className = 'cloche-zone';
    zone.innerHTML = '<button class="cloche" id="cloche" type="button" aria-haspopup="true" aria-expanded="false" aria-controls="cloche-menu" aria-label="Notifications : aucune nouvelle demande">'
        + '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22zm7-6V11a7 7 0 0 0-5.5-6.84V3.5a1.5 1.5 0 0 0-3 0v.66A7 7 0 0 0 5 11v5l-2 2v1h18v-1z"/></svg>'
        + '<span class="cloche-nb" id="cloche-nb" hidden>0</span></button>'
        + '<div class="cloche-menu" id="cloche-menu" hidden><p class="cloche-titre">📥 Messages des agences</p><ul id="cloche-liste"></ul>'
        + '<a class="btn-lien" id="cloche-tout">Voir la boîte de réception</a></div>';
    user.prepend(zone);
    const btn = zone.querySelector('#cloche'), menu = zone.querySelector('#cloche-menu'), nb = zone.querySelector('#cloche-nb');
    zone.querySelector('#cloche-tout').href = adminUrl() + '#boite';
    const ouvrir = o => { menu.hidden = !o; btn.setAttribute('aria-expanded', String(o)); };
    btn.addEventListener('click', e => { e.stopPropagation(); ouvrir(menu.hidden); });
    document.addEventListener('click', e => { if (!menu.hidden && !e.target.closest('.cloche-zone')) ouvrir(false); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { ouvrir(false); btn.focus(); } });

    let connues = null;
    const titre = document.title;
    ecouterNonLues(liste => {
        const n = liste.length;
        nb.hidden = !n;
        nb.textContent = n > 99 ? '99+' : String(n);
        btn.classList.toggle('active', n > 0);
        btn.setAttribute('aria-label', n ? 'Notifications : ' + n + ' nouvelle' + (n > 1 ? 's demandes' : ' demande') : 'Notifications : aucune nouvelle demande');
        document.title = (n ? '(' + n + ') ' : '') + titre;
        if (connues !== null && liste.some(d => !connues.has(d.id))) { btn.classList.remove('sonne'); void btn.offsetWidth; btn.classList.add('sonne'); }
        connues = new Set(liste.map(d => d.id));
        const ul = zone.querySelector('#cloche-liste');
        ul.innerHTML = '';
        if (!n) { ul.innerHTML = '<li class="cloche-vide">Aucune nouvelle demande 🎉</li>'; return; }
        liste.slice(0, 8).forEach(d => {
            const t = TYPES_DEMANDE[d.type] || TYPES_DEMANDE.contact;
            const li = document.createElement('li');
            const a = document.createElement('a');
            a.className = 'cloche-item';
            a.href = adminUrl('demande=' + encodeURIComponent(d.id));
            a.innerHTML = '<span aria-hidden="true">' + t.icone + '</span><span><strong></strong><small></small></span>' + (d.urgence === 'haute' ? '<em>🔥</em>' : '');
            a.querySelector('strong').textContent = d.sujet || t.nom;
            a.querySelector('small').textContent = (d.agence || d.email) + (d.dernierDe ? ' · nouveau message' : '') + ' · ' + quand(d.maj || d.cree);
            li.appendChild(a);
            ul.appendChild(li);
        });
        if (n > 8) { const li = document.createElement('li'); li.className = 'cloche-vide'; li.textContent = '+ ' + (n - 8) + ' autre(s)…'; ul.appendChild(li); }
    });
}
