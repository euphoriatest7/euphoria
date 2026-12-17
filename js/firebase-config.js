/* EuphorIA — configuration Firebase (V3 : espace client)
   ------------------------------------------------------------------
   À remplir avec les valeurs de : Console Firebase → ⚙️ Paramètres du
   projet → Vos applications → Application Web → « Configuration SDK ».
   Ces valeurs ne sont pas secrètes : elles identifient le projet, la
   sécurité est assurée par les règles Firestore.

   Tant que apiKey est vide, les pages s'ouvrent en MODE APERÇU
   (données fictives) : connexion.html?apercu, espace.html?apercu=agence,
   espace.html?apercu=admin, admin.html?apercu=admin.
*/
export const firebaseConfig = {
    apiKey: "AIzaSyBTWkF6IHEnXm5vHf-vR4v-FJsS5jpy67E",
    authDomain: "euphoria-f9755.firebaseapp.com",
    projectId: "euphoria-f9755",
    appId: "1:827799606451:web:fffbc7997437b84568ccc6"
};

// Fournisseurs de connexion affichés sur connexion.html : 'google', 'microsoft'.
// Microsoft demande une application Microsoft Entra reliée à Firebase (Authentication → Méthode de connexion → Microsoft).
// Pour retirer un bouton, enlever son nom de la liste.
export const FOURNISSEURS = ['google', 'microsoft'];

// Google Apps Script qui envoie un e-mail à l'admin à chaque nouvelle demande d'agence
// (adresse « /exec » de l'application web publiée ; vide = pas d'e-mail, la demande reste dans l'admin).
export const NOTIFICATIONS_URL = 'https://script.google.com/macros/s/AKfycbwxxlXAs_wt5rGoMxLpJpc0BDTkKU-9uKva472E5DhfQSx68TCv3Kx_2oz82o529fBo7Q/exec';

// Adresse affichée pour le support et le contact.
export const CONTACT_EMAIL = 'goran_walravens@outlook.com';
