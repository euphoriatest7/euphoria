/* EuphorIA — scripts de la page d'accueil (index.html) */

// Envoi du formulaire sans quitter la page, puis affichage du message de confirmation.
// Si le script échoue, le formulaire reste envoyé normalement vers Formspree.
(function () {
    var form = document.getElementById('rdv-form');
    var success = document.getElementById('rdv-success');
    if (!form || !success || !window.fetch) return;
    var button = form.querySelector('button[type="submit"]');
    var label = button.textContent;

    form.addEventListener('submit', function (event) {
        event.preventDefault();
        button.disabled = true;
        button.textContent = 'Envoi en cours…';

        fetch(form.action, {
            method: 'POST',
            body: new FormData(form),
            headers: { 'Accept': 'application/json' }
        }).then(function (response) {
            if (!response.ok) throw new Error('Envoi refusé');
            form.reset();
            form.style.display = 'none';
            success.style.display = 'block';
            requestAnimationFrame(function () { success.classList.add('show'); });
            success.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }).catch(function () {
            button.disabled = false;
            button.textContent = label;
            var error = form.querySelector('.form-error');
            if (!error) {
                error = document.createElement('p');
                error.className = 'form-error';
                error.setAttribute('role', 'alert');
                form.appendChild(error);
            }
            error.textContent = 'Le message n’a pas pu être envoyé. Réessayez ou écrivez-nous à goran_walravens@outlook.com.';
        });
    });
})();
