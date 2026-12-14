/* EuphorIA — admin : disposition libre des blocs (V3)
   - glisser un bandeau : déplacer le bloc (bords d'un autre bloc = côte à côte, haut / bas = au-dessus / en dessous) ;
   - tirer un bord ou un coin : redimensionner (le bloc voisin s'ajuste) ;
   - bouton ⧉ : mêmes réglages au clavier ou au doigt.
   La zone est découpée en 12 colonnes. Chaque bloc a { x, w } en colonnes et une hauteur h (px), ou null = selon son contenu.
   Les blocs ne se chevauchent jamais : chacun remonte sous ceux qui le précèdent.
   Mémorisé dans ce navigateur, par compte admin. */
const COLS = 12, ECART = 20, LARGEUR_MIN = 280, HAUTEUR_MIN = 140, ETROIT = 700, SEUIL = 6;
const borne = (v, min, max) => Math.max(min, Math.min(max, v));
const creer = (balise, classe, texte = '') => { const e = document.createElement(balise); e.className = classe; e.textContent = texte; return e; };

export function initDisposition(zone, { compte = '' } = {}) {
    const cle = 'euphoria-admin-disposition' + (compte ? '-' + compte : '');
    const defaut = [...zone.querySelectorAll(':scope > .bloc')].map(el => ({ id: el.dataset.bloc, el, x: 0, w: COLS, h: null, y: 0, ht: 0 }));
    let blocs = defaut.slice();
    let perso = false, geste = null, menu = null, demande = 0;

    /* ---------- Mémoire ---------- */
    const titre = b => b.el.querySelector('h2').firstChild.textContent.trim();
    function sauver() {
        perso = true;
        try { localStorage.setItem(cle, JSON.stringify(blocs.map(({ id, x, w, h }) => ({ id, x, w, h })))); } catch { /* stockage indisponible */ }
    }
    function charger() {
        let l = null;
        try { l = JSON.parse(localStorage.getItem(cle)); } catch { /* illisible : disposition par défaut */ }
        if (!Array.isArray(l)) return;
        const ordre = [];
        l.forEach(s => {
            const b = s && defaut.find(d => d.id === s.id);
            if (!b || ordre.includes(b)) return;
            b.w = borne(Math.round(Number(s.w)) || COLS, 1, COLS);
            b.x = borne(Math.round(Number(s.x)) || 0, 0, COLS - b.w);
            b.h = Number(s.h) >= HAUTEUR_MIN ? Math.min(Number(s.h), 4000) : null;
            ordre.push(b);
        });
        blocs = [...ordre, ...defaut.filter(b => !ordre.includes(b))];      // blocs ajoutés au site depuis : à la fin
        perso = true;
    }

    /* ---------- Placement ---------- */
    const largeurCol = () => (zone.clientWidth + ECART) / COLS;
    const etroit = () => zone.clientWidth < ETROIT;
    const min = () => borne(Math.ceil((LARGEUR_MIN + ECART) / largeurCol()), 1, COLS);
    const plie = b => b.el.classList.contains('replie');
    const col = b => etroit() ? { x: 0, w: COLS } : b;
    function placer() {
        document.body.classList.toggle('dispo-perso', perso);
        const c = largeurCol();
        blocs.forEach(b => {
            const { x, w } = col(b), fixe = !!b.h && !plie(b);
            b.el.style.left = x * c + 'px';
            b.el.style.width = w * c - ECART + 'px';
            b.el.style.height = fixe ? b.h + 'px' : '';
            b.el.classList.toggle('hauteur-fixe', fixe);
        });
        blocs.forEach(b => { b.ht = b.el.offsetHeight; });
        const bas = Array(COLS).fill(0);
        blocs.forEach(b => {
            const { x, w } = col(b);
            b.y = Math.max(...bas.slice(x, x + w));
            bas.fill(b.y + b.ht + ECART, x, x + w);
            b.el.style.top = b.y + 'px';
        });
        zone.style.height = Math.max(0, Math.max(...bas) - ECART) + 'px';
    }
    const replacer = () => { cancelAnimationFrame(demande); demande = requestAnimationFrame(placer); };
    /** Ordre de la liste = ordre visuel (haut → bas, gauche → droite), y compris pour la touche Tab. */
    function ranger() {
        placer();
        blocs.sort((a, b) => a.y - b.y || a.x - b.x);
        const actif = document.activeElement;
        if (blocs.some((b, i) => zone.children[i] !== b.el)) {
            const defile = blocs.map(b => b.el.querySelector('.bloc-corps').scrollTop);
            zone.prepend(...blocs.map(b => b.el));
            blocs.forEach((b, i) => { b.el.querySelector('.bloc-corps').scrollTop = defile[i]; });
            if (actif && zone.contains(actif)) actif.focus({ preventScroll: true });
        }
    }
    const valider = () => { ranger(); sauver(); placer(); };

    /* ---------- Déplacer : où le bloc tomberait-il ? ---------- */
    const fantome = creer('div', 'dispo-fantome');
    fantome.hidden = true;
    const rect = (x, w, y, h) => ({ left: x * largeurCol(), width: w * largeurCol() - ECART, top: y, height: h });
    function cible(d, px, py, dx) {
        const c = largeurCol(), m = min(), seul = etroit();
        const dans = b => { const { x, w } = col(b); return px >= x * c - ECART / 2 && px < (x + w) * c - ECART / 2 && py >= b.y - ECART / 2 && py < b.y + b.ht + ECART / 2; };
        const t = blocs.find(dans);
        if (t === d) {                                     // sur sa propre place : moitié gauche ou droite
            if (seul || d.w < 2 * m || Math.abs(dx) < 60) return null;
            const g = Math.floor(d.w / 2);
            return dx < 0 ? { type: 'place', x: d.x, w: g, r: rect(d.x, g, d.y, d.ht) } : { type: 'place', x: d.x + g, w: d.w - g, r: rect(d.x + g, d.w - g, d.y, d.ht) };
        }
        if (t) {
            const { x, w } = col(t), rx = (px - x * c) / (w * c - ECART), g = Math.floor(w / 2);
            if (!seul && w >= 2 * m && rx < .25) return { type: 'gauche', t, r: rect(x, g, t.y, t.ht) };
            if (!seul && w >= 2 * m && rx > .75) return { type: 'droite', t, r: rect(x + w - g, g, t.y, t.ht) };
            return py < t.y + t.ht / 2 ? { type: 'haut', t, r: rect(x, w, t.y, t.ht / 2) } : { type: 'bas', t, r: rect(x, w, t.y + t.ht / 2, t.ht / 2) };
        }
        // Espace vide : toute la largeur libre à cette hauteur
        const libre = Array(COLS).fill(true);
        blocs.forEach(b => { const { x, w } = col(b); if (b !== d && py >= b.y && py < b.y + b.ht + ECART) libre.fill(false, x, x + w); });
        const k = borne(Math.floor(px / c), 0, COLS - 1);
        if (!libre[k]) return null;
        let a = k, z = k + 1;
        while (a > 0 && libre[a - 1]) a--;
        while (z < COLS && libre[z]) z++;
        if (z - a < m) return null;
        const haut = Math.max(0, ...blocs.filter(b => b !== d && b.y <= py && col(b).x < z && col(b).x + col(b).w > a).map(b => b.y + b.ht + ECART));
        return { type: 'vide', x: a, w: z - a, py, r: rect(a, z - a, haut, 110) };
    }
    function deposer(d, o) {
        if (o.type === 'place') { d.x = o.x; d.w = o.w; return valider(); }
        blocs = blocs.filter(b => b !== d);
        if (o.type === 'vide') {
            if (!etroit()) { d.x = o.x; d.w = o.w; }
            const i = blocs.findIndex(b => b.y > o.py);
            blocs.splice(i < 0 ? blocs.length : i, 0, d);
            return valider();
        }
        const t = o.t, i = blocs.indexOf(t);
        if (o.type === 'gauche' || o.type === 'droite') {
            d.w = Math.floor(t.w / 2);
            t.w -= d.w;
            if (o.type === 'gauche') { d.x = t.x; t.x += d.w; } else d.x = t.x + t.w;
        } else if (!etroit()) { d.x = t.x; d.w = t.w; }
        blocs.splice(o.type === 'gauche' || o.type === 'haut' ? i : i + 1, 0, d);
        valider();
    }

    /* ---------- Redimensionner ---------- */
    /** Blocs qui partagent le même bord vertical : ils bougent ensemble, comme deux fenêtres ancrées. */
    function bordure(b, cote) {
        const c0 = cote === 'e' ? b.x + b.w : b.x, m = min();
        const g = new Set(cote === 'e' ? [b] : []), d = new Set(cote === 'e' ? [] : [b]);
        const croise = (a, l) => [...l].some(o => a.y < o.y + o.ht && o.y < a.y + a.ht);
        for (let n = -1; n !== g.size + d.size;) {
            n = g.size + d.size;
            blocs.forEach(a => { if (a.x + a.w === c0 && croise(a, d)) g.add(a); if (a.x === c0 && croise(a, g)) d.add(a); });
        }
        const tous = new Set([...g, ...d]);
        const obstacles = blocs.filter(a => !tous.has(a) && croise(a, tous));
        return { c0, g: [...g].map(a => ({ a, x: a.x })), d: [...d].map(a => ({ a, fin: a.x + a.w })),
            lo: g.size ? Math.max(...[...g].map(a => a.x)) + m : Math.max(0, ...obstacles.filter(a => a.x + a.w <= c0).map(a => a.x + a.w)),
            hi: d.size ? Math.min(...[...d].map(a => a.x + a.w)) - m : Math.min(COLS, ...obstacles.filter(a => a.x >= c0).map(a => a.x)) };
    }
    function tirer(s, e) {
        if (s.bord && s.bord.lo <= s.bord.hi) {
            const c = borne(Math.round(s.bord.c0 + (e.clientX - s.x0) / largeurCol()), s.bord.lo, s.bord.hi);
            s.bord.g.forEach(({ a, x }) => { a.w = c - x; });
            s.bord.d.forEach(({ a, fin }) => { a.x = c; a.w = fin - c; });
        }
        if (s.vertical) s.b.h = Math.max(HAUTEUR_MIN, Math.round(s.ht + e.clientY + scrollY - s.y0));
        placer();
    }

    /* ---------- Gestes (souris et stylet ; au doigt, on garde le défilement et on utilise ⧉) ---------- */
    const etiquette = creer('div', 'dispo-etiquette');
    etiquette.hidden = true;
    const photo = () => ({ ordre: blocs.slice(), vals: blocs.map(({ x, w, h }) => ({ x, w, h })) });
    const restaurer = p => { blocs = p.ordre.slice(); blocs.forEach((b, i) => Object.assign(b, p.vals[i])); placer(); };
    function suivre(e) {
        const s = geste;
        if (!s || e.pointerId !== s.id) return;
        s.dernier = e;
        if (!s.actif) {
            if (Math.hypot(e.clientX - s.x0, e.clientY + scrollY - s.y0) < SEUIL) return;
            s.actif = true;
            fermerMenu();
            document.body.classList.add(s.type === 'deplacer' ? 'dispo-deplace' : 'dispo-tire');
            s.b.el.classList.add('en-mouvement');
            if (s.type === 'deplacer') { etiquette.textContent = titre(s.b); etiquette.hidden = false; }
        }
        e.preventDefault();
        if (s.type === 'tirer') return tirer(s, e);
        etiquette.style.transform = 'translate(' + (e.clientX + 14) + 'px,' + (e.clientY + 14) + 'px)';
        const r = zone.getBoundingClientRect();
        s.cible = cible(s.b, e.clientX - r.left, e.clientY - r.top, e.clientX - s.x0);
        fantome.hidden = !s.cible;
        if (s.cible) Object.entries(s.cible.r).forEach(([k, v]) => { fantome.style[k] = v + 'px'; });
    }
    function finir(annule) {
        const s = geste;
        if (!s) return;
        geste = null;
        clearInterval(s.minuteur);
        ['pointermove', 'pointerup', 'pointercancel', 'keydown'].forEach(t => removeEventListener(t, ecouteurs[t], true));
        document.body.classList.remove('dispo-deplace', 'dispo-tire');
        s.b.el.classList.remove('en-mouvement');
        fantome.hidden = etiquette.hidden = true;
        if (!s.actif) return;
        // Le clic qui suit le relâchement ne doit pas replier le bloc
        const stop = e => { e.stopPropagation(); e.preventDefault(); };
        addEventListener('click', stop, { capture: true, once: true });
        setTimeout(() => removeEventListener('click', stop, true), 0);
        if (annule) restaurer(s.avant);
        else if (s.type === 'tirer') valider();
        else if (s.cible) deposer(s.b, s.cible);
    }
    const ecouteurs = {
        pointermove: suivre,
        pointerup: e => { if (geste && e.pointerId === geste.id) finir(false); },
        pointercancel: e => { if (geste && e.pointerId === geste.id) finir(true); },
        keydown: e => { if (e.key === 'Escape') { e.preventDefault(); finir(true); } }
    };
    function commencer(e, s) {
        if (e.button !== 0 || e.pointerType === 'touch' || geste) return;
        geste = { ...s, id: e.pointerId, x0: e.clientX, y0: e.clientY + scrollY, avant: photo(), ht: s.b.ht, dernier: e };
        Object.entries(ecouteurs).forEach(([t, f]) => addEventListener(t, f, true));
        // Près du haut ou du bas de l'écran, la page défile
        geste.minuteur = setInterval(() => {
            const g = geste;
            if (!g || !g.actif) return;
            const y = g.dernier.clientY, v = y < 60 ? -14 : y > innerHeight - 60 ? 14 : 0, avant = scrollY;
            if (!v) return;
            scrollBy({ top: v, behavior: 'instant' });
            if (scrollY !== avant) suivre(g.dernier);
        }, 16);
    }

    /* ---------- Menu ⧉ ---------- */
    function fermerMenu(rendreFocus) {
        if (!menu) return;
        const { el, bouton } = menu;
        menu = null;
        el.remove();
        bouton.setAttribute('aria-expanded', 'false');
        if (rendreFocus) bouton.focus();
    }
    function monter(b, sens) {
        const croise = a => a !== b && col(a).x < col(b).x + col(b).w && col(b).x < col(a).x + col(a).w;
        const voisins = blocs.filter(a => croise(a) && (sens < 0 ? a.y < b.y : a.y > b.y));
        if (!voisins.length) return;
        const y = sens < 0 ? Math.max(...voisins.map(a => a.y)) : Math.min(...voisins.map(a => a.y));
        const rang = blocs.filter(a => a !== b && a.y === y);
        blocs = blocs.filter(a => a !== b);
        blocs.splice(sens < 0 ? blocs.indexOf(rang[0]) : blocs.indexOf(rang[rang.length - 1]) + 1, 0, b);
        valider();
    }
    function ouvrirMenu(b, bouton) {
        if (menu && menu.bouton === bouton) return fermerMenu(true);
        fermerMenu();
        const el = creer('div', 'dispo-menu');
        el.setAttribute('role', 'group');
        el.setAttribute('aria-label', 'Disposition de « ' + titre(b) + ' »');
        const ajouter = (parent, texte, action, actif) => {
            const o = creer('button', '', texte);
            o.type = 'button';
            if (actif !== undefined) o.setAttribute('aria-pressed', String(actif));
            o.addEventListener('click', () => { fermerMenu(true); action(); b.el.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); });
            parent.appendChild(o);
        };
        if (!etroit()) {
            const grille = creer('div', 'dispo-ancrages');
            [['Toute la largeur', 0, 12], ['Moitié gauche', 0, 6], ['Moitié droite', 6, 6], ['⅓ gauche', 0, 4], ['⅓ centre', 4, 4], ['⅓ droite', 8, 4], ['⅔ gauche', 0, 8], ['⅔ droite', 4, 8]]
                .filter(([, , w]) => w >= min())
                .forEach(([nom, x, w]) => {
                    ajouter(grille, nom, () => { b.x = x; b.w = w; valider(); }, b.x === x && b.w === w);
                    const vue = creer('i', ''), o = grille.lastChild;
                    vue.setAttribute('aria-hidden', 'true');
                    vue.style.setProperty('--x', x / COLS * 100 + '%');
                    vue.style.setProperty('--w', w / COLS * 100 + '%');
                    o.prepend(vue);
                });
            el.appendChild(grille);
        }
        ajouter(el, '↑ Monter', () => monter(b, -1));
        ajouter(el, '↓ Descendre', () => monter(b, 1));
        if (b.h) ajouter(el, '↕ Hauteur automatique', () => { b.h = null; valider(); });
        document.body.appendChild(el);
        const r = bouton.getBoundingClientRect();
        el.style.left = borne(r.right - el.offsetWidth, 8, Math.max(8, document.documentElement.clientWidth - el.offsetWidth - 8)) + 'px';
        el.style.top = (r.bottom + 6 + el.offsetHeight > innerHeight ? Math.max(8, r.top - el.offsetHeight - 6) : r.bottom + 6) + 'px';
        bouton.setAttribute('aria-expanded', 'true');
        menu = { el, bouton };
        el.querySelector('button').focus({ preventScroll: true });
    }
    document.addEventListener('pointerdown', e => { if (menu && !menu.el.contains(e.target) && !menu.bouton.contains(e.target)) fermerMenu(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && menu) fermerMenu(true); });
    addEventListener('scroll', () => fermerMenu(), { passive: true });

    /* ---------- Barre au-dessus des blocs ---------- */
    /** Répartit les blocs en n colonnes, chacun dans la colonne la plus courte ; la synthèse reste en haut. */
    function enColonnes(n) {
        const w = COLS / n, bas = Array(n).fill(0);
        blocs = defaut.slice();
        blocs.forEach(b => { b.h = null; b.x = 0; b.w = b.id === 'synthese' ? COLS : w; });
        placer();
        blocs.forEach(b => {
            if (b.w === COLS) return;
            const i = bas.indexOf(Math.min(...bas));
            b.x = i * w;
            bas[i] += b.ht + ECART;
        });
        valider();
    }
    const barre = creer('div', 'dispo-barre');
    barre.appendChild(creer('span', 'dispo-aide', 'Glissez un bandeau pour déplacer un bloc, tirez ses bords pour l\'agrandir.'));
    const outil = (texte, aide, action) => {
        const o = creer('button', 'btn-small', texte);
        o.type = 'button'; o.title = aide;
        o.addEventListener('click', action);
        barre.appendChild(o);
        return o;
    };
    const colonnes = [2, 3].map(n => [n, outil(n + ' colonnes', 'Répartir les blocs sur ' + n + ' colonnes', () => enColonnes(n))]);
    outil('↺ Par défaut', 'Revenir à la disposition d\'origine', () => {
        try { localStorage.removeItem(cle); } catch { /* rien */ }
        blocs = defaut.slice();
        blocs.forEach(b => { b.x = 0; b.w = COLS; b.h = null; });
        perso = false;
        ranger();
    });
    const majBarre = () => {
        barre.classList.toggle('etroite', etroit());
        colonnes.forEach(([n, o]) => { o.hidden = etroit() || COLS / n < min(); });
    };
    zone.before(barre);

    /* ---------- Mise en place ---------- */
    defaut.forEach(b => {
        const tete = b.el.querySelector('.bloc-tete');
        const bouton = creer('button', 'bloc-bouton bloc-disposer', '⧉');
        bouton.type = 'button';
        bouton.title = 'Disposition du bloc';
        bouton.setAttribute('aria-label', 'Disposition du bloc « ' + titre(b) + ' »');
        bouton.setAttribute('aria-expanded', 'false');
        bouton.addEventListener('click', () => ouvrirMenu(b, bouton));
        b.el.querySelector('.bloc-boutons').prepend(bouton);
        tete.addEventListener('pointerdown', e => {
            if (!e.target.closest('button, a, select, input, label, textarea')) commencer(e, { type: 'deplacer', b });
        });
        ['o', 'e', 's', 'so', 'se'].forEach(cote => {
            const p = creer('div', 'dispo-poignee ' + cote);
            p.addEventListener('pointerdown', e => {
                e.preventDefault();
                const horizontal = cote.endsWith('e') ? 'e' : cote.endsWith('o') ? 'o' : '';
                commencer(e, { type: 'tirer', b, vertical: cote[0] === 's' && !plie(b), bord: horizontal && !etroit() ? bordure(b, horizontal) : null });
            });
            if (cote === 's') p.addEventListener('dblclick', () => { b.h = null; valider(); });
            b.el.appendChild(p);
        });
    });
    zone.append(fantome);
    document.body.append(etiquette);
    zone.classList.add('dispo');
    charger();
    majBarre();
    ranger();
    const observateur = new ResizeObserver(() => { majBarre(); replacer(); });
    observateur.observe(zone);
    defaut.forEach(b => observateur.observe(b.el));     // contenu chargé, bloc replié ou déplié
}
