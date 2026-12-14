/* EuphorIA — démarrage commun des pages de l'espace client (statistiques, documents, demandes). */
import { exigerCompte, deconnecter, APERCU, bandeauVue } from './auth.js';
import { initTraces, tracer } from './traces.js';
import { installerCloche } from './cloche.js';

export const $ = id => document.getElementById(id);
/** Paramètres à garder sur les liens internes (aperçu, vue admin). */
export function suffixe(base = '') {
    const p = new URLSearchParams(location.search), garde = new URLSearchParams();
    ['apercu', 'vue'].forEach(k => { if (p.has(k)) garde.set(k, p.get(k)); });
    const s = garde.toString().replace(/=(&|$)/g, '$1');
    return s ? (base.includes('?') ? '&' : '?') + s : '';
}
export function toast(texte, type, duree = 2800) {
    const t = $('toast');
    t.textContent = texte;
    t.className = 'toast show' + (type ? ' ' + type : '');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('show'), duree);
}
export function echapper(t) {
    return String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
export function dateHeure(iso) {
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString('fr-BE', { day: 'numeric', month: 'short', year: 'numeric' }) + ' · ' + d.toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' });
}
/** Vérifie la connexion, remplit l'en-tête, gère la vue admin. Renvoie { user, compte, vue }. */
export async function ouvrirPage() {
    const s = await exigerCompte();
    if (s.compte.role === 'admin' && !s.vue) installerCloche();
    if (!s.vue) { initTraces(s.user.email); tracer('Ouvre la page « ' + document.title.replace(/ \| EuphorIA$/, '') + ' »'); }
    $('user-email').textContent = s.user.email;
    $('logout').addEventListener('click', deconnecter);
    const retour = 'espace.html' + suffixe('espace.html');
    $('back').href = retour;
    if (s.vue) bandeauVue(s.compte, s.vue, 'espace.html?vue=' + encodeURIComponent(s.compte.email));
    if (APERCU && $('apercu-note')) $('apercu-note').hidden = false;
    document.body.classList.remove('loading');
    return s;
}
