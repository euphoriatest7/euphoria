/* EuphorIA — pages légales : le bouton « Retour » ramène à la page d'où l'on vient.
   Venu de l'espace client (ou de l'admin, de la démo…), on y retourne directement, sans repasser par
   l'accueil ni se reconnecter. Arrivé directement (lien externe, favori), il ramène à l'accueil. */
(function () {
    let precedente = null;
    try {
        const ref = document.referrer ? new URL(document.referrer) : null;
        if (ref && ref.origin === location.origin && ref.pathname !== location.pathname) precedente = ref;
    } catch { /* adresse illisible : retour à l'accueil */ }
    if (!precedente) return;

    const page = precedente.pathname.split('/').pop() || 'index.html';
    const libelle = /^(espace|agent|statistiques|documents|demandes|informations)\.html$/.test(page) ? '← Retour à mon espace'
        : /^(admin|publications)\.html$/.test(page) ? '← Retour à l\'admin'
        : page === 'connexion.html' ? '← Retour à la connexion'
        : page === 'demo.html' ? '← Retour à la démo'
        : page === 'index.html' ? '← Retour à l\'accueil'
        : '← Retour à la page précédente';

    document.querySelectorAll('.legal-back').forEach(a => {
        a.textContent = libelle;
        a.href = precedente.href;
        // history.back() garde la page telle qu'on l'a laissée (position, discussion ouverte…)
        a.addEventListener('click', e => {
            if (history.length > 1) { e.preventDefault(); history.back(); }
        });
    });
})();
