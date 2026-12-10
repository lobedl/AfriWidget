/**
 * AfriWidget Unified Productivity Results UI (productivity-results.js)
 *
 * Renders the approved, single-source results layout across all
 * AfriWidget Productivity tools and future utilities:
 *   0. Back to Productivity Tools (/productivity)
 *   1. Main Result Card (yellow badge, navy title, primary output / visual preview,
 *      essential supporting facts in right column, optional preserved interactive output slot)
 *   2. What This Means (concise yellow explanation card)
 *   3. What Next? (Share Your Result, Download Your Result, View History, Get AI Insight)
 *   4. Keep AfriWidget Free & Independent (compact contribution card)
 *
 * Includes:
 * - Self-contained strictly-ASCII vector PDF report generator (zero popups, mobile-safe)
 * - Clean file download helpers (.txt, .json, .html, .xml, .csv, .png, .pdf)
 * - In-browser localStorage history modal (afri_productivity_history_v1)
 *
 * Constraints:
 * - Vanilla HTML/CSS/JS only (Zero Tailwind, Zero Frameworks, Zero Emojis)
 * - Scoped styles (.afri-pr-*) preserving inputs, validation, copy/download & SEO
 */
(function () {
  'use strict';

  var STYLES_ID = 'afriwidget-productivity-results-styles';
  var HISTORY_STORAGE_KEY = 'afri_productivity_history_v1';
  var MAX_HISTORY_PER_TOOL = 25;

  var ICONS = {
    back: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg>',
    chevron: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 6 15 12 9 18"/></svg>',
    info: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="7.5" r="1.55" fill="#FFD500"/><path d="M12 11.2v5.8" stroke="#FFD500" stroke-width="2.6" stroke-linecap="round"/></svg>',
    share: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="2.6" fill="#0A1128"/><circle cx="6" cy="12" r="2.6" fill="#0A1128"/><circle cx="18" cy="19" r="2.6" fill="#0A1128"/><line x1="8.3" y1="13.3" x2="15.7" y2="17.7"/><line x1="15.7" y1="6.3" x2="8.3" y2="10.7"/></svg>',
    download: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    history: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>',
    ai: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M10.5 3.5L12.3 8.2L17 10L12.3 11.8L10.5 16.5L8.7 11.8L4 10L8.7 8.2L10.5 3.5Z" fill="#FFD500" stroke="#0A1128" stroke-width="1.6" stroke-linejoin="round"/><path d="M18.2 14.2L19 16.4L21.2 17.2L19 18L18.2 20.2L17.4 18L15.2 17.2L17.4 16.4L18.2 14.2Z" fill="#FFD500" stroke="#0A1128" stroke-width="1.4" stroke-linejoin="round"/></svg>',
    heart: '<svg width="34" height="34" viewBox="0 0 24 24" fill="#FFD500" stroke="#0A1128" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>',
    close: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg>',
    trash: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>',
    randomConnect: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>',
    publicRoom: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    createRoom: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>',
    // Supporting fact icons (rendered inside 44px #F1F5F9 circular containers matching spec)
    check: '<svg width="20" height="20" viewBox="0 0 24 24" fill="#0A1128" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M8.5 12.4l2.4 2.4 4.8-5" fill="none" stroke="#FFFFFF" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    link: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
    grid: '<svg width="20" height="20" viewBox="0 0 24 24" fill="#0A1128" aria-hidden="true"><rect x="3.5" y="3.5" width="7.2" height="7.2" rx="1.5"/><rect x="13.3" y="3.5" width="7.2" height="7.2" rx="1.5"/><rect x="3.5" y="13.3" width="7.2" height="7.2" rx="1.5"/><rect x="13.3" y="13.3" width="7.2" height="7.2" rx="1.5"/></svg>',
    file: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
    clock: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><polyline points="12 7.5 12 12 15.5 14"/></svg>',
    shield: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7.5 3v5.5c0 4.8-3.2 8.9-7.5 10.5-4.3-1.6-7.5-5.7-7.5-10.5V6L12 3z"/><path d="M9.5 12l2 2 3.5-3.5"/></svg>',
    code: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
    sliders: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="9" cy="7" r="2" fill="#0A1128"/><circle cx="15" cy="12" r="2" fill="#0A1128"/><circle cx="11" cy="17" r="2" fill="#0A1128"/></svg>',
    tag: '<svg width="20" height="20" viewBox="0 0 24 24" fill="#0A1128" aria-hidden="true"><path d="M3.5 11.2V4.8A1.3 1.3 0 0 1 4.8 3.5h6.4a1.5 1.5 0 0 1 1.06.44l7.8 7.8a1.5 1.5 0 0 1 0 2.12l-6.2 6.2a1.5 1.5 0 0 1-2.12 0l-7.8-7.8A1.5 1.5 0 0 1 3.5 11.2z"/><circle cx="8" cy="8" r="1.4" fill="#FFFFFF"/></svg>',
    chart: '<svg width="20" height="20" viewBox="0 0 24 24" fill="#0A1128" aria-hidden="true"><rect x="3.5" y="13.5" width="4" height="6.5" rx="1"/><rect x="10" y="9.5" width="4" height="10.5" rx="1"/><rect x="16.5" y="4.5" width="4" height="15.5" rx="1"/></svg>',
    exchange: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="17 3 21 7 17 11"/><line x1="3" y1="7" x2="21" y2="7"/><polyline points="7 21 3 17 7 13"/><line x1="21" y1="17" x2="3" y2="17"/></svg>',
    payMarks:
      '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M7.2 20H4.5a.6.6 0 0 1-.6-.7L6.3 4.6a.8.8 0 0 1 .8-.7h5.8c2.9 0 4.6 1.4 4.1 4-.5 3-2.6 4.5-5.6 4.5H9.1l-1 6.9a.7.7 0 0 1-.9.7z" fill="#003087"/><path d="M18.6 8.3c-.4 2.7-2.4 4.3-5.4 4.3h-2.1l-.9 5.9a.5.5 0 0 0 .5.6h2.4a.7.7 0 0 0 .7-.6l.6-4.1h1.7c2.4 0 4-1.2 4.4-3.4.3-1.4-.2-2.3-1.9-2.7z" fill="#0079C1"/></svg>' +
      '<svg width="32" height="16" viewBox="0 0 48 24" aria-hidden="true"><rect width="48" height="24" rx="4" fill="#1A1F71"/><text x="24" y="16.2" text-anchor="middle" fill="#FFFFFF" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif" font-size="11.5" font-weight="800" font-style="italic" letter-spacing="0.4">VISA</text></svg>' +
      '<svg width="26" height="16" viewBox="0 0 36 22" aria-hidden="true"><circle cx="13" cy="11" r="8.5" fill="#EB001B"/><circle cx="23" cy="11" r="8.5" fill="#F79E1B" fill-opacity="0.9"/></svg>' +
      '<span class="afri-pr-paypal-wordmark">PayPal</span>'
  };

  function getSlugFromPath() {
    var path = window.location.pathname.replace(/^\/|\/$/g, '');
    if (!path) return '';
    return path.replace(/\.html$/, '');
  }

  function getPrLang() {
    var raw = (typeof document !== 'undefined' && document.documentElement.lang || '').toLowerCase();
    var code = raw.split('-')[0];
    return (code === 'fr' || code === 'es' || code === 'pt' || code === 'de') ? code : 'en';
  }

  var PR_I18N = {
    en: {
      backToTools: 'Back to Productivity Tools',
      defaultBadge: 'Result',
      defaultHistoryBadge: 'Productivity Result',
      defaultTitle: 'Your Result is Ready',
      whatThisMeans: 'What This Means',
      whatNext: 'What Next?',
      shareTitle: 'Share Your Result',
      shareSub: 'Share this result with others.',
      downloadTitle: 'Download Your Result',
      downloadSub: 'Download a copy for your records.',
      historyTitle: 'View History',
      historySub: 'Check your past results.',
      aiTitle: 'Get AI Insight',
      aiSub: 'Get simple insights and tips.',
      commAria: 'Community Discussions',
      randomConnect: 'Try Random Connect',
      publicRoom: 'Join Public Room',
      createRoom: 'Create Room',
      donateAria: 'Support AfriWidget',
      donateTitle: 'Keep AfriWidget Free &amp; Independent',
      donateSub: 'Your support helps us maintain and improve our tools.',
      donateBtn: 'Donate / Contribute',
      histModalTitle: 'Result History',
      histModalSub: 'stored privately in your browser',
      histCloseAria: 'Close history',
      histEmpty: 'No saved results for this tool yet. Run the tool and your past summaries will appear here privately in your browser.',
      histClearConfirm: 'Click again to clear',
      histClear: 'Clear History',
      histClose: 'Close',
      histDeleteAria: 'Delete saved result',
      statusNoResult: 'Generate a result first before downloading.',
      statusNothing: 'Nothing to download yet. Run the tool first.',
      statusDownloadStarted: 'Download started.',
      statusPdfStarted: 'PDF download started.'
    },
    fr: {
      backToTools: 'Retour aux outils de productivité',
      defaultBadge: 'Résultat',
      defaultHistoryBadge: 'Outil de productivité',
      defaultTitle: 'Votre fichier est prêt',
      whatThisMeans: 'Ce que cela signifie',
      whatNext: 'Et ensuite ?',
      shareTitle: 'Partager votre résultat',
      shareSub: 'Partagez ce résultat avec d’autres personnes.',
      downloadTitle: 'Télécharger votre fichier',
      downloadSub: 'Enregistrez une copie sur votre appareil.',
      historyTitle: 'Voir l’historique',
      historySub: 'Consultez vos conversions précédentes.',
      aiTitle: 'Obtenir une analyse IA',
      aiSub: 'Obtenez des conseils simples et pratiques.',
      commAria: 'Discussions communautaires',
      randomConnect: 'Essayer Random Connect',
      publicRoom: 'Rejoindre un salon public',
      createRoom: 'Créer un salon',
      donateAria: 'Soutenir AfriWidget',
      donateTitle: 'Garder AfriWidget gratuit et indépendant',
      donateSub: 'Votre soutien nous aide à maintenir et améliorer nos outils.',
      donateBtn: 'Faire un don / Soutenir',
      histModalTitle: 'Historique des résultats',
      histModalSub: 'enregistré en toute confidentialité dans votre navigateur',
      histCloseAria: 'Fermer l’historique',
      histEmpty: 'Aucun résultat enregistré pour cet outil. Lancez une conversion pour afficher votre historique local ici.',
      histClearConfirm: 'Cliquer à nouveau pour effacer',
      histClear: 'Effacer l’historique',
      histClose: 'Fermer',
      histDeleteAria: 'Supprimer le résultat enregistré',
      statusNoResult: 'Générez d’abord un résultat avant de télécharger.',
      statusNothing: 'Rien à télécharger pour l’instant. Lancez l’outil d’abord.',
      statusDownloadStarted: 'Téléchargement démarré.',
      statusPdfStarted: 'Téléchargement du PDF démarré.'
    },
    es: {
      backToTools: 'Volver a herramientas de productividad',
      defaultBadge: 'Resultado',
      defaultHistoryBadge: 'Herramienta de productividad',
      defaultTitle: 'Tu archivo está listo',
      whatThisMeans: 'Qué significa esto',
      whatNext: '¿Qué sigue?',
      shareTitle: 'Compartir tu resultado',
      shareSub: 'Comparte este resultado con otras personas.',
      downloadTitle: 'Descargar tu archivo',
      downloadSub: 'Guarda una copia en tu dispositivo.',
      historyTitle: 'Ver historial',
      historySub: 'Consulta tus conversiones anteriores.',
      aiTitle: 'Obtener análisis de IA',
      aiSub: 'Obtén explicaciones y consejos prácticos.',
      commAria: 'Debates de la comunidad',
      randomConnect: 'Probar Random Connect',
      publicRoom: 'Unirse a sala pública',
      createRoom: 'Crear sala',
      donateAria: 'Apoyar a AfriWidget',
      donateTitle: 'Mantén AfriWidget gratuito e independiente',
      donateSub: 'Tu apoyo nos ayuda a mantener y mejorar nuestras herramientas.',
      donateBtn: 'Donar / Contribuir',
      histModalTitle: 'Historial de resultados',
      histModalSub: 'guardado de forma privada en tu navegador',
      histCloseAria: 'Cerrar historial',
      histEmpty: 'Aún no hay resultados guardados para esta herramienta. Realiza una conversión para ver tu historial privado aquí.',
      histClearConfirm: 'Pulsa de nuevo para borrar',
      histClear: 'Borrar historial',
      histClose: 'Cerrar',
      histDeleteAria: 'Eliminar resultado guardado',
      statusNoResult: 'Genera un resultado primero antes de descargar.',
      statusNothing: 'Nada para descargar todavía. Ejecuta la herramienta primero.',
      statusDownloadStarted: 'Descarga iniciada.',
      statusPdfStarted: 'Descarga del PDF iniciada.'
    },
    pt: {
      backToTools: 'Voltar às ferramentas de produtividade',
      defaultBadge: 'Resultado',
      defaultHistoryBadge: 'Ferramenta de produtividade',
      defaultTitle: 'O seu ficheiro está pronto',
      whatThisMeans: 'O que isto significa',
      whatNext: 'O que fazer a seguir?',
      shareTitle: 'Partilhar o seu resultado',
      shareSub: 'Partilhe este resultado com outras pessoas.',
      downloadTitle: 'Transferir o seu ficheiro',
      downloadSub: 'Guarde uma cópia no seu dispositivo.',
      historyTitle: 'Ver histórico',
      historySub: 'Consulte as suas conversões anteriores.',
      aiTitle: 'Obter análise de IA',
      aiSub: 'Obtenha explicações simples e dicas úteis.',
      commAria: 'Discussões da comunidade',
      randomConnect: 'Experimentar Random Connect',
      publicRoom: 'Entrar na sala pública',
      createRoom: 'Criar sala',
      donateAria: 'Apoiar o AfriWidget',
      donateTitle: 'Mantenha o AfriWidget gratuito e independente',
      donateSub: 'O seu apoio ajuda-nos a manter e melhorar as nossas ferramentas.',
      donateBtn: 'Doar / Contribuir',
      histModalTitle: 'Histórico de resultados',
      histModalSub: 'guardado em privado no seu navegador',
      histCloseAria: 'Fechar histórico',
      histEmpty: 'Ainda não existem resultados guardados para esta ferramenta. Execute uma conversão para ver o histórico local aqui.',
      histClearConfirm: 'Clique novamente para limpar',
      histClear: 'Limpar histórico',
      histClose: 'Fechar',
      histDeleteAria: 'Eliminar resultado guardado',
      statusNoResult: 'Gere primeiro um resultado antes de transferir.',
      statusNothing: 'Nada para transferir ainda. Execute a ferramenta primeiro.',
      statusDownloadStarted: 'Transferência iniciada.',
      statusPdfStarted: 'Transferência do PDF iniciada.'
    },
    de: {
      backToTools: 'Zurück zu den Produktivitätstools',
      defaultBadge: 'Ergebnis',
      defaultHistoryBadge: 'Produktivitätstool',
      defaultTitle: 'Ihr Ergebnis ist bereit',
      whatThisMeans: 'Was das bedeutet',
      whatNext: 'Nächste Schritte',
      shareTitle: 'Ergebnis teilen',
      shareSub: 'Dieses Ergebnis mit anderen teilen.',
      downloadTitle: 'Ergebnis herunterladen',
      downloadSub: 'Kopie auf Ihrem Gerät speichern.',
      historyTitle: 'Verlauf ansehen',
      historySub: 'Frühere Ergebnisse prüfen.',
      aiTitle: 'KI-Einschätzung abrufen',
      aiSub: 'Einfache Einordnung und Tipps erhalten.',
      commAria: 'Community-Diskussionen',
      randomConnect: 'Random Connect testen',
      publicRoom: 'Öffentlichen Raum betreten',
      createRoom: 'Raum erstellen',
      donateAria: 'AfriWidget unterstützen',
      donateTitle: 'AfriWidget kostenlos &amp; unabhängig halten',
      donateSub: 'Ihre Unterstützung hilft uns, unsere Tools zu pflegen und zu verbessern.',
      donateBtn: 'Unterstützen / Spenden',
      histModalTitle: 'Ergebnisverlauf',
      histModalSub: 'privat in Ihrem Browser gespeichert',
      histCloseAria: 'Verlauf schließen',
      histEmpty: 'Noch keine gespeicherten Ergebnisse vorhanden.',
      histClearConfirm: 'Erneut klicken zum Löschen',
      histClear: 'Verlauf löschen',
      histClose: 'Schließen',
      histDeleteAria: 'Gespeichertes Ergebnis löschen',
      statusNoResult: 'Erstellen Sie zuerst ein Ergebnis.',
      statusNothing: 'Noch nichts zum Herunterladen vorhanden.',
      statusDownloadStarted: 'Download gestartet.',
      statusPdfStarted: 'PDF-Download gestartet.'
    }
  };
  function getPrT() {
    return PR_I18N[getPrLang()] || PR_I18N.en;
  }

  function injectStyles() {
    if (document.getElementById(STYLES_ID)) return;
    var style = document.createElement('style');
    style.id = STYLES_ID;
    style.textContent = `
      #results[data-afri-productivity-results] {
        display: none;
        margin-top: 1.25rem;
      }
      #results[data-afri-productivity-results].visible {
        display: block;
      }
      #results.results {
        scroll-margin-top: 5.25rem;
      }
      .afri-pr-section {
        font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
        color: #0A1128;
        box-sizing: border-box;
      }
      .afri-pr-section *,
      .afri-pr-section *::before,
      .afri-pr-section *::after {
        box-sizing: border-box;
      }
      .afri-pr-back {
        display: inline-flex;
        align-items: center;
        gap: 0.5rem;
        font-size: 0.9375rem;
        font-weight: 600;
        color: #0A1128;
        text-decoration: none;
        padding: 0.375rem 0;
        min-height: 44px;
        margin-bottom: 0.5rem;
        transition: color 0.15s ease;
      }
      .afri-pr-back:hover {
        color: #1E293B;
        text-decoration: underline;
        text-underline-offset: 3px;
      }

      /* 1. Main Result Card */
      .afri-pr-main-card {
        background: #FFFFFF;
        border: 1px solid #E2E8F0;
        border-radius: 16px;
        padding: 1.375rem 1.25rem;
        box-shadow: 0 2px 12px rgba(15, 23, 42, 0.04);
      }
      @media (min-width: 640px) {
        .afri-pr-main-card {
          padding: 1.75rem 2rem;
        }
      }
      .afri-pr-main-grid {
        display: grid;
        grid-template-columns: 1fr;
        gap: 1.375rem;
      }
      @media (min-width: 680px) {
        .afri-pr-main-grid {
          grid-template-columns: minmax(0, 1.1fr) minmax(0, 0.9fr);
          gap: 0;
          align-items: center;
        }
      }
      .afri-pr-main-grid.is-single-col {
        grid-template-columns: 1fr;
      }
      .afri-pr-primary-col {
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        min-width: 0;
      }
      @media (min-width: 680px) {
        .afri-pr-main-grid:not(.is-single-col) .afri-pr-primary-col {
          padding-right: 1.75rem;
        }
      }
      .afri-pr-badge {
        align-self: flex-start;
        display: inline-flex;
        align-items: center;
        background: #FFD500;
        color: #0A1128;
        font-size: 0.8125rem;
        font-weight: 700;
        line-height: 1.2;
        padding: 0.375rem 1rem;
        border-radius: 9999px;
        margin-bottom: 0.875rem;
      }
      .afri-pr-title {
        font-size: 1.1875rem;
        font-weight: 700;
        color: #0A1128;
        line-height: 1.3;
        margin: 0 0 0.75rem;
        letter-spacing: -0.015em;
      }
      @media (min-width: 640px) {
        .afri-pr-title {
          font-size: 1.3125rem;
        }
      }
      .afri-pr-value {
        font-size: clamp(2.125rem, 6vw, 3.25rem);
        font-weight: 800;
        color: #0A1128;
        line-height: 1.1;
        letter-spacing: -0.03em;
        margin: 0.125rem 0 0.5rem;
        font-variant-numeric: tabular-nums;
        max-width: 100%;
        overflow-wrap: break-word;
      }
      .afri-pr-value.is-medium {
        font-size: clamp(1.625rem, 4.5vw, 2.375rem);
      }
      .afri-pr-value.is-compact {
        font-size: clamp(1.25rem, 3.6vw, 1.75rem);
        line-height: 1.22;
      }
      .afri-pr-status-pill {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: #FFD500;
        color: #0A1128;
        font-size: 0.9375rem;
        font-weight: 700;
        line-height: 1.25;
        padding: 0.45rem 1.35rem;
        border-radius: 9999px;
        margin-top: 0.25rem;
        max-width: 100%;
        text-align: center;
      }
      .afri-pr-subnote {
        font-size: 0.875rem;
        color: #475569;
        line-height: 1.45;
        margin: 0.5rem auto 0;
        max-width: 24rem;
      }

      /* Visual Frame inside Left Column (for QR canvas / Resized image) */
      .afri-pr-visual-frame {
        display: inline-flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        background: #FFFFFF;
        border: 1px solid #E2E8F0;
        border-radius: 14px;
        padding: 0.875rem;
        max-width: 100%;
        box-shadow: 0 1px 4px rgba(15, 23, 42, 0.03);
      }
      .afri-pr-visual-frame canvas,
      .afri-pr-visual-frame img {
        display: block;
        max-width: 100%;
        width: auto;
        max-height: 220px;
        height: auto;
        border-radius: 6px;
      }

      /* Right Supporting Column */
      .afri-pr-support-col {
        display: flex;
        flex-direction: column;
        justify-content: center;
        border-top: 1px solid #E2E8F0;
        padding-top: 1rem;
        min-width: 0;
      }
      @media (min-width: 680px) {
        .afri-pr-support-col {
          border-top: none;
          border-left: 1px solid #E2E8F0;
          padding-top: 0;
          padding-left: 1.75rem;
        }
      }
      .afri-pr-support-item {
        display: flex;
        align-items: center;
        gap: 0.875rem;
        padding: 0.75rem 0;
        min-width: 0;
      }
      .afri-pr-support-item:first-child {
        padding-top: 0.25rem;
      }
      .afri-pr-support-item:last-child {
        padding-bottom: 0.25rem;
      }
      .afri-pr-support-item + .afri-pr-support-item {
        border-top: 1px solid #F1F5F9;
      }
      .afri-pr-support-icon {
        width: 44px;
        height: 44px;
        border-radius: 50%;
        background: #F1F5F9;
        color: #0A1128;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      .afri-pr-support-meta {
        min-width: 0;
        flex: 1;
      }
      .afri-pr-support-label {
        display: block;
        font-size: 0.8125rem;
        font-weight: 500;
        color: #475569;
        line-height: 1.3;
        margin-bottom: 0.125rem;
      }
      .afri-pr-support-val {
        display: block;
        font-size: 1rem;
        font-weight: 700;
        color: #0A1128;
        line-height: 1.3;
        font-variant-numeric: tabular-nums;
        overflow-wrap: anywhere;
        word-break: break-word;
      }

      /* Integrated Output Workspace Slot (inside Main Card when tool generates text/code/files/preview) */
      .afri-pr-output-slot {
        margin-top: 1.25rem;
        padding-top: 1.125rem;
        border-top: 1px solid #E2E8F0;
        min-width: 0;
      }
      .afri-pr-output-slot-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.75rem;
        flex-wrap: wrap;
        margin-bottom: 0.625rem;
      }
      .afri-pr-output-slot-label {
        font-size: 0.8125rem;
        font-weight: 700;
        color: #0A1128;
      }
      .afri-pr-inline-copy-btn {
        display: inline-flex;
        align-items: center;
        gap: 0.375rem;
        padding: 0.4375rem 0.875rem;
        min-height: 36px;
        border-radius: 9999px;
        background: #FFD500;
        color: #0A1128;
        font-size: 0.8125rem;
        font-weight: 700;
        border: none;
        cursor: pointer;
        font-family: inherit;
        transition: background-color 0.15s ease;
      }
      .afri-pr-inline-copy-btn:hover {
        background: #FACC15;
      }
      .afri-pr-output-slot pre,
      .afri-pr-output-slot textarea.afri-pr-code,
      .afri-pr-output-slot .afri-pr-text-box {
        width: 100%;
        background: #F8FAFC;
        border: 1px solid #E2E8F0;
        border-radius: 10px;
        padding: 0.875rem 1rem;
        font-size: 0.875rem;
        line-height: 1.55;
        color: #0A1128;
        max-height: 260px;
        overflow: auto;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }

      /* 2. What This Means */
      .afri-pr-means-card {
        margin-top: 1rem;
        background: #FEF9C3;
        border: 1px solid #FDE047;
        border-radius: 14px;
        padding: 1.125rem 1.25rem;
        display: flex;
        align-items: flex-start;
        gap: 0.9375rem;
      }
      @media (min-width: 640px) {
        .afri-pr-means-card {
          padding: 1.25rem 1.5rem;
        }
      }
      .afri-pr-means-icon {
        width: 36px;
        height: 36px;
        border-radius: 50%;
        background: #0A1128;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        margin-top: 0.1rem;
      }
      .afri-pr-means-body {
        min-width: 0;
        flex: 1;
      }
      .afri-pr-means-title {
        font-size: 1.0625rem;
        font-weight: 700;
        color: #0A1128;
        line-height: 1.3;
        margin: 0 0 0.25rem;
      }
      .afri-pr-means-text {
        font-size: 0.9375rem;
        color: #1E293B;
        line-height: 1.55;
        margin: 0;
      }

      /* 3. What Next? */
      .afri-pr-next-section {
        margin-top: 1.375rem;
      }
      .afri-pr-next-head {
        display: flex;
        align-items: center;
        gap: 0.625rem;
        margin-bottom: 0.875rem;
      }
      .afri-pr-next-bar {
        width: 5px;
        height: 24px;
        border-radius: 3px;
        background: #FFD500;
        flex-shrink: 0;
      }
      .afri-pr-next-title {
        font-size: 1.3125rem;
        font-weight: 800;
        color: #0A1128;
        letter-spacing: -0.02em;
        margin: 0;
        line-height: 1.2;
      }
      .afri-pr-next-list {
        display: flex;
        flex-direction: column;
        gap: 0.75rem;
      }
      .afri-pr-action-row {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.875rem;
        background: #FFFFFF;
        border: 1px solid #E2E8F0;
        border-radius: 14px;
        padding: 0.875rem 1.125rem;
        text-align: left;
        cursor: pointer;
        min-height: 68px;
        box-shadow: 0 1px 4px rgba(15, 23, 42, 0.03);
        transition: border-color 0.15s ease, box-shadow 0.15s ease, background-color 0.15s ease;
        font-family: inherit;
      }
      .afri-pr-action-row:hover {
        border-color: #CBD5E1;
        background-color: #F8FAFC;
        box-shadow: 0 3px 10px rgba(15, 23, 42, 0.05);
      }
      .afri-pr-action-row:focus-visible {
        outline: 2px solid #0A1128;
        outline-offset: 2px;
      }
      .afri-pr-action-row:disabled {
        opacity: 0.78;
        cursor: wait;
      }
      .afri-pr-action-left {
        display: flex;
        align-items: center;
        gap: 0.9375rem;
        min-width: 0;
        flex: 1;
      }
      .afri-pr-action-icon {
        width: 44px;
        height: 44px;
        border-radius: 50%;
        background: #F1F5F9;
        color: #0A1128;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      .afri-pr-action-icon.is-ai {
        background: #FEF9C3;
      }
      .afri-pr-action-icon.is-ai svg.spinner {
        animation: afriPrPulse 1s ease-in-out infinite;
      }
      @keyframes afriPrPulse {
        0%, 100% { transform: scale(1); opacity: 1; }
        50% { transform: scale(1.1); opacity: 0.65; }
      }
      .afri-pr-action-text {
        min-width: 0;
        flex: 1;
      }
      .afri-pr-action-title {
        display: block;
        font-size: 1rem;
        font-weight: 700;
        color: #0A1128;
        line-height: 1.3;
      }
      .afri-pr-action-sub {
        display: block;
        font-size: 0.875rem;
        font-weight: 400;
        color: #475569;
        line-height: 1.4;
        margin-top: 0.125rem;
      }
      .afri-pr-action-chevron {
        color: #0A1128;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .afri-pr-disc-links {
        display: grid;
        grid-template-columns: 1fr;
        gap: 0.5rem;
        margin-top: 0.75rem;
      }
      @media (min-width: 640px) {
        .afri-pr-disc-links {
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 0.625rem;
        }
      }
      .afri-pr-disc-link {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        min-height: 46px;
        padding: 0.5rem 0.75rem;
        background: #FFFFFF;
        border: 1px solid #E2E8F0;
        border-radius: 12px;
        color: #0A1128;
        text-decoration: none;
        box-shadow: 0 1px 3px rgba(15, 23, 42, 0.03);
        transition: border-color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
        min-width: 0;
      }
      .afri-pr-disc-link:hover {
        border-color: #EAB308;
        background-color: #FFFEF5;
        box-shadow: 0 2px 8px rgba(15, 23, 42, 0.05);
      }
      .afri-pr-disc-link:focus-visible {
        outline: 2px solid #0A1128;
        outline-offset: 2px;
      }
      .afri-pr-disc-left {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        min-width: 0;
      }
      .afri-pr-disc-icon {
        width: 30px;
        height: 30px;
        border-radius: 50%;
        background: #FEF9C3;
        color: #0A1128;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      .afri-pr-disc-label {
        font-size: 0.84375rem;
        font-weight: 700;
        color: #0A1128;
        line-height: 1.25;
      }
      .afri-pr-disc-chevron {
        color: #64748B;
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        transition: transform 0.15s ease, color 0.15s ease;
      }
      .afri-pr-disc-link:hover .afri-pr-disc-chevron {
        color: #0A1128;
        transform: translateX(2px);
      }
      .afri-pr-ai-wrap {
        width: 100%;
      }
      #results .afri-pr-ai-output.ai-output {
        display: none;
        margin-top: 0.625rem;
        background: #FFFFFF !important;
        border: 1px solid #E2E8F0 !important;
        border-radius: 12px !important;
        padding: 1rem 1.25rem !important;
        font-size: 0.9375rem !important;
        color: #1E293B !important;
        line-height: 1.65 !important;
        box-shadow: 0 1px 4px rgba(15, 23, 42, 0.03);
      }
      #results .afri-pr-ai-output.ai-output.visible {
        display: block;
      }
      #results .afri-pr-ai-output.ai-output.error {
        background: #FFFBEB !important;
        border-color: #FDE047 !important;
      }
      #results .afri-pr-ai-output.ai-output p {
        margin: 0 0 0.5rem 0;
      }
      #results .afri-pr-ai-output.ai-output p:last-child {
        margin-bottom: 0;
      }

      /* 4. Keep AfriWidget Free & Independent */
      .afri-pr-donate-card {
        margin-top: 1.25rem;
        background: #FEF9C3;
        border: 1px solid #FDE047;
        border-radius: 14px;
        padding: 1.125rem 1.25rem;
        display: flex;
        flex-direction: column;
        gap: 1rem;
      }
      @media (min-width: 640px) {
        .afri-pr-donate-card {
          flex-direction: row;
          align-items: center;
          justify-content: space-between;
          padding: 1.25rem 1.5rem;
          gap: 1.25rem;
        }
      }
      .afri-pr-donate-left {
        display: flex;
        align-items: center;
        gap: 0.9375rem;
        min-width: 0;
        flex: 1;
      }
      .afri-pr-donate-heart {
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .afri-pr-donate-title {
        font-size: 1rem;
        font-weight: 700;
        color: #0A1128;
        line-height: 1.3;
        margin: 0 0 0.2rem;
      }
      .afri-pr-donate-sub {
        font-size: 0.875rem;
        color: #334155;
        line-height: 1.45;
        margin: 0;
      }
      .afri-pr-donate-card .afri-pr-donate-form {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 0.45rem;
        margin: 0;
        padding: 0;
        flex-shrink: 0;
      }
      @media (min-width: 640px) {
        .afri-pr-donate-card .afri-pr-donate-form {
          align-items: center;
        }
      }
      .afri-pr-donate-card .afri-pr-donate-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: #FFD500;
        color: #0A1128;
        font-size: 0.9375rem;
        font-weight: 700;
        font-family: inherit;
        border: none;
        border-radius: 9999px;
        padding: 0.625rem 1.625rem;
        height: auto;
        min-height: 44px;
        cursor: pointer;
        white-space: nowrap;
        transition: background-color 0.15s ease, transform 0.1s ease;
      }
      .afri-pr-donate-card .afri-pr-donate-btn:hover {
        background: #FACC15;
      }
      .afri-pr-donate-card .afri-pr-donate-btn:active {
        transform: scale(0.98);
      }
      .afri-pr-pay-marks {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 0.45rem;
        flex-wrap: wrap;
      }
      .afri-pr-paypal-wordmark {
        font-size: 0.8125rem;
        font-weight: 800;
        font-style: italic;
        color: #003087;
        letter-spacing: -0.02em;
        line-height: 1;
      }

      /* History Modal */
      .afri-pr-modal-overlay {
        position: fixed;
        inset: 0;
        z-index: 10000;
        background: rgba(10, 17, 40, 0.6);
        backdrop-filter: blur(2px);
        display: none;
        align-items: center;
        justify-content: center;
        padding: 1rem;
        font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      }
      .afri-pr-modal-overlay.is-open {
        display: flex;
      }
      .afri-pr-modal {
        background: #FFFFFF;
        border: 1px solid #E2E8F0;
        border-radius: 16px;
        width: 100%;
        max-width: 540px;
        max-height: 85vh;
        display: flex;
        flex-direction: column;
        box-shadow: 0 20px 50px rgba(10, 17, 40, 0.25);
        overflow: hidden;
        color: #0A1128;
      }
      .afri-pr-modal-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
        padding: 1.125rem 1.25rem;
        border-bottom: 1px solid #E2E8F0;
      }
      .afri-pr-modal-title {
        font-size: 1.125rem;
        font-weight: 800;
        margin: 0;
        color: #0A1128;
      }
      .afri-pr-modal-sub {
        font-size: 0.8125rem;
        color: #475569;
        margin: 0.15rem 0 0;
      }
      .afri-pr-modal-close {
        width: 38px;
        height: 38px;
        border-radius: 50%;
        border: 1px solid #E2E8F0;
        background: #F8FAFC;
        color: #0A1128;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        flex-shrink: 0;
      }
      .afri-pr-modal-close:hover {
        background: #F1F5F9;
      }
      .afri-pr-modal-body {
        padding: 1rem 1.25rem;
        overflow-y: auto;
        flex: 1;
      }
      .afri-pr-history-empty {
        text-align: center;
        padding: 2rem 1rem;
        color: #475569;
        font-size: 0.9375rem;
      }
      .afri-pr-history-list {
        display: flex;
        flex-direction: column;
        gap: 0.75rem;
      }
      .afri-pr-history-item {
        border: 1px solid #E2E8F0;
        border-radius: 12px;
        padding: 0.875rem 1rem;
        background: #FFFFFF;
      }
      .afri-pr-history-top {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 0.75rem;
      }
      .afri-pr-history-val {
        font-size: 1.125rem;
        font-weight: 800;
        color: #0A1128;
        font-variant-numeric: tabular-nums;
        overflow-wrap: anywhere;
      }
      .afri-pr-history-label {
        font-size: 0.8125rem;
        font-weight: 600;
        color: #475569;
        margin-top: 0.125rem;
      }
      .afri-pr-history-date {
        font-size: 0.75rem;
        color: #64748B;
        white-space: nowrap;
      }
      .afri-pr-history-meta {
        display: flex;
        flex-wrap: wrap;
        gap: 0.375rem 0.875rem;
        margin-top: 0.5rem;
        padding-top: 0.5rem;
        border-top: 1px solid #F1F5F9;
        font-size: 0.8125rem;
        color: #334155;
      }
      .afri-pr-history-meta strong {
        color: #0A1128;
      }
      .afri-pr-history-del {
        border: none;
        background: transparent;
        color: #64748B;
        cursor: pointer;
        padding: 0.25rem;
        border-radius: 6px;
        display: inline-flex;
        align-items: center;
      }
      .afri-pr-history-del:hover {
        color: #DC2626;
        background: #FEF2F2;
      }
      .afri-pr-modal-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.75rem;
        padding: 0.875rem 1.25rem;
        border-top: 1px solid #E2E8F0;
        background: #F8FAFC;
      }
      .afri-pr-clear-btn {
        border: 1px solid #E2E8F0;
        background: #FFFFFF;
        color: #0A1128;
        font-size: 0.8125rem;
        font-weight: 700;
        padding: 0.5rem 0.875rem;
        border-radius: 8px;
        cursor: pointer;
        font-family: inherit;
      }
      .afri-pr-clear-btn.is-confirm {
        background: #DC2626;
        border-color: #B91C1C;
        color: #FFFFFF;
      }
      .afri-pr-done-btn {
        border: none;
        background: #FFD500;
        color: #0A1128;
        font-size: 0.875rem;
        font-weight: 700;
        padding: 0.55rem 1.25rem;
        border-radius: 9999px;
        cursor: pointer;
        font-family: inherit;
      }

      @media print {
        .afri-pr-next-section,
        .afri-pr-donate-card,
        .afri-pr-back,
        .afri-pr-inline-copy-btn {
          display: none !important;
        }
      }
    `;
    document.head.appendChild(style);
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toAscii(str) {
    return String(str == null ? '' : str)
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2013\u2014]/g, '-')
      .replace(/\u2022/g, '*')
      .replace(/\u00D7/g, 'x')
      .replace(/\u20B5/g, 'GHS ')
      .replace(/\u20A6/g, 'NGN ')
      .replace(/\u20AC/g, 'EUR ')
      .replace(/\u00A3/g, 'GBP ')
      .replace(/\u20B9/g, 'INR ')
      .replace(/[^\x20-\x7E\n]/g, ' ')
      .trim();
  }

  function pdfEscape(str) {
    return toAscii(str)
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');
  }

  function wrapLines(text, maxChars) {
    var clean = toAscii(text);
    if (!clean) return [];
    var paragraphs = clean.split(/\n+/);
    var out = [];
    paragraphs.forEach(function (para) {
      var words = para.split(/\s+/).filter(Boolean);
      var line = '';
      words.forEach(function (w) {
        if (w.length > maxChars) {
          if (line) { out.push(line); line = ''; }
          for (var i = 0; i < w.length; i += maxChars) {
            out.push(w.slice(i, i + maxChars));
          }
        } else if (!line) {
          line = w;
        } else if ((line.length + 1 + w.length) <= maxChars) {
          line += ' ' + w;
        } else {
          out.push(line);
          line = w;
        }
      });
      if (line) out.push(line);
    });
    return out;
  }

  function triggerBlobDownload(filename, blob) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  function downloadTextFile(filename, content, mimeType) {
    var blob = new Blob([String(content == null ? '' : content)], {
      type: (mimeType || 'text/plain;charset=utf-8')
    });
    triggerBlobDownload(filename || 'afriwidget-result.txt', blob);
  }

  /**
   * Builds a clean, multi-page strictly-ASCII vector A4 PDF with valid xref table.
   * Zero dependencies, zero popups, reliable on desktop and mobile.
   */
  function downloadPdfReport(opts) {
    opts = opts || {};
    var pageWidth = 595;
    var pageHeight = 842;
    var margin = 48;
    var pages = [[]];

    function curStream() {
      return pages[pages.length - 1];
    }

    var y = pageHeight - 54;
    function newPage() {
      pages.push([]);
      y = pageHeight - 54;
    }
    function ensureSpace(need) {
      if (y - need < 58) newPage();
    }
    function drawText(text, x, posY, font, size, rgb) {
      var c = rgb || '0.04 0.07 0.16';
      curStream().push('BT /' + font + ' ' + size + ' Tf ' + c + ' rg ' + x + ' ' + posY + ' Td (' + pdfEscape(text) + ') Tj ET');
    }
    function drawRect(x, rectY, w, h, fillRgb) {
      curStream().push(fillRgb + ' rg ' + x + ' ' + rectY + ' ' + w + ' ' + h + ' re f');
    }
    function drawLine(x1, y1, x2, y2, strokeRgb) {
      curStream().push((strokeRgb || '0.88 0.90 0.94') + ' RG 0.8 w ' + x1 + ' ' + y1 + ' m ' + x2 + ' ' + y2 + ' l S');
    }

    // Header brand strip
    drawRect(margin, y - 4, 5, 24, '1.0 0.835 0.0');
    drawText('AfriWidget', margin + 14, y + 6, 'F2', 18, '0.04 0.07 0.16');
    drawText(opts.badge || 'Productivity Result', margin + 14, y - 9, 'F1', 10, '0.35 0.40 0.48');
    var dateStr = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    drawText(dateStr, pageWidth - margin - 72, y + 6, 'F1', 9.5, '0.42 0.46 0.52');
    y -= 24;
    drawLine(margin, y, pageWidth - margin, y, '0.88 0.90 0.94');
    y -= 26;

    // Title & Primary Result
    drawText(opts.title || 'Result Summary', margin, y, 'F2', 14, '0.04 0.07 0.16');
    y -= 24;

    var primaryLines = wrapLines(opts.primaryValue || 'Completed', 56);
    primaryLines.forEach(function (line) {
      ensureSpace(22);
      drawText(line, margin, y, 'F2', 19, '0.04 0.07 0.16');
      y -= 23;
    });
    if (opts.subnote) {
      y -= 2;
      wrapLines(opts.subnote, 86).forEach(function (line) {
        ensureSpace(15);
        drawText(line, margin, y, 'F1', 10, '0.35 0.40 0.48');
        y -= 14;
      });
    }
    y -= 12;

    // Supporting Key-Value Details
    var supporting = Array.isArray(opts.supporting) ? opts.supporting : [];
    if (supporting.length > 0) {
      drawLine(margin, y, pageWidth - margin, y, '0.88 0.90 0.94');
      y -= 18;
      drawText('Key Details', margin, y, 'F2', 11.5, '0.04 0.07 0.16');
      y -= 16;
      supporting.forEach(function (item) {
        ensureSpace(28);
        var lbl = toAscii(item.label || '');
        var valLines = wrapLines(item.value || '-', 54);
        drawText(lbl, margin, y, 'F2', 10, '0.28 0.33 0.41');
        valLines.forEach(function (vl, idx) {
          drawText(vl, margin + 175, y - (idx * 13), 'F1', 10, '0.04 0.07 0.16');
        });
        y -= Math.max(17, valLines.length * 13 + 5);
      });
      y -= 8;
    }

    // What This Means
    if (opts.whatThisMeans) {
      ensureSpace(44);
      drawLine(margin, y, pageWidth - margin, y, '0.88 0.90 0.94');
      y -= 18;
      drawText('What This Means', margin, y, 'F2', 11.5, '0.04 0.07 0.16');
      y -= 16;
      wrapLines(opts.whatThisMeans, 84).forEach(function (line) {
        ensureSpace(16);
        drawText(line, margin, y, 'F1', 10.5, '0.18 0.22 0.28');
        y -= 15;
      });
      y -= 10;
    }

    // Optional Extra Sections / Lines (e.g. checklist items, table rows, breakdown)
    var sections = Array.isArray(opts.sections) ? opts.sections : [];
    sections.forEach(function (sec) {
      if (!sec || (!sec.lines && !sec.text)) return;
      ensureSpace(36);
      drawLine(margin, y, pageWidth - margin, y, '0.88 0.90 0.94');
      y -= 18;
      if (sec.heading) {
        drawText(sec.heading, margin, y, 'F2', 11.5, '0.04 0.07 0.16');
        y -= 16;
      }
      var rawLines = Array.isArray(sec.lines) ? sec.lines : wrapLines(sec.text || '', 84);
      rawLines.forEach(function (rawLine) {
        wrapLines(rawLine, 84).forEach(function (wl) {
          ensureSpace(15);
          drawText(wl, margin, y, 'F1', 9.5, '0.20 0.25 0.33');
          y -= 14;
        });
      });
      y -= 8;
    });

    // Footer on last page
    drawLine(margin, 44, pageWidth - margin, 44, '0.88 0.90 0.94');
    drawText('Generated privately in your browser by AfriWidget (afriwidget.com)', margin, 30, 'F1', 8.5, '0.45 0.50 0.58');

    // Assemble PDF objects
    var objs = [];
    function addObj(body) {
      objs.push(body);
      return objs.length;
    }

    var font1 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    var font2 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
    var pagesObjId = objs.length + 1;
    var pageIds = [];
    var contentIds = [];

    // Reserve pages object slot
    addObj('');

    pages.forEach(function (cmds) {
      var streamStr = cmds.join('\n');
      var cId = addObj('<< /Length ' + streamStr.length + ' >>\nstream\n' + streamStr + '\nendstream');
      contentIds.push(cId);
      var pId = addObj(
        '<< /Type /Page /Parent ' + pagesObjId + ' 0 R /MediaBox [0 0 ' + pageWidth + ' ' + pageHeight + '] ' +
        '/Resources << /Font << /F1 ' + font1 + ' 0 R /F2 ' + font2 + ' 0 R >> >> ' +
        '/Contents ' + cId + ' 0 R >>'
      );
      pageIds.push(pId);
    });

    objs[pagesObjId - 1] = '<< /Type /Pages /Kids [' + pageIds.map(function (id) { return id + ' 0 R'; }).join(' ') + '] /Count ' + pageIds.length + ' >>';
    var catalogId = addObj('<< /Type /Catalog /Pages ' + pagesObjId + ' 0 R >>');

    var pdf = '%PDF-1.4\n';
    var offsets = [0];
    for (var i = 0; i < objs.length; i++) {
      offsets.push(pdf.length);
      pdf += (i + 1) + ' 0 obj\n' + objs[i] + '\nendobj\n';
    }
    var xrefOffset = pdf.length;
    pdf += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n';
    for (var j = 1; j < offsets.length; j++) {
      pdf += String(offsets[j]).padStart(10, '0') + ' 00000 n \n';
    }
    pdf += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root ' + catalogId + ' 0 R >>\nstartxref\n' + xrefOffset + '\n%%EOF';

    var filename = opts.filename || ((getSlugFromPath() || 'afriwidget') + '-result.pdf');
    triggerBlobDownload(filename, new Blob([pdf], { type: 'application/pdf' }));
  }

  function readHistoryStore() {
    try {
      var raw = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function writeHistoryStore(store) {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(store));
    } catch (e) {}
  }

  function recordHistoryEntry(config) {
    var slug = config.slug || getSlugFromPath() || 'productivity-tool';
    var store = readHistoryStore();
    var list = Array.isArray(store[slug]) ? store[slug] : [];

    var supportingSnap = Array.isArray(config.supporting)
      ? config.supporting.map(function (item) {
          return { label: String(item.label || ''), value: String(item.value || '') };
        })
      : [];

    var primaryStr = String(config.primaryValue == null ? (config.title || 'Completed') : config.primaryValue);
    var sig = String(config.title || '') + '|' + primaryStr + '|' + JSON.stringify(supportingSnap);
    if (list.length > 0 && list[0].sig === sig) {
      list[0].timestamp = Date.now();
      writeHistoryStore(store);
      return;
    }

    list.unshift({
      id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      sig: sig,
      badge: config.badge || 'Productivity Result',
      title: config.title || 'Result',
      primaryValue: primaryStr,
      supporting: supportingSnap,
      timestamp: Date.now()
    });

    if (list.length > MAX_HISTORY_PER_TOOL) {
      list = list.slice(0, MAX_HISTORY_PER_TOOL);
    }
    store[slug] = list;
    writeHistoryStore(store);
  }

  function formatHistoryDate(ts) {
    try {
      return new Date(ts).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (e) {
      return '';
    }
  }

  function openHistoryModal(slug, badgeTitle) {
    injectStyles();
    var t = getPrT();
    var targetSlug = slug || window.__afriProdCurrentSlug || getSlugFromPath() || 'productivity-tool';
    var titleLabel = badgeTitle || window.__afriProdCurrentBadge || t.histModalTitle;

    var overlay = document.getElementById('afriPrHistoryModal');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'afriPrHistoryModal';
      overlay.className = 'afri-pr-modal-overlay';
      document.body.appendChild(overlay);
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) overlay.classList.remove('is-open');
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && overlay.classList.contains('is-open')) {
          overlay.classList.remove('is-open');
        }
      });
    }

    var clearConfirming = false;

    function renderModalContent() {
      var store = readHistoryStore();
      var list = Array.isArray(store[targetSlug]) ? store[targetSlug] : [];
      var bodyHtml = '';

      if (list.length === 0) {
        bodyHtml = '<div class="afri-pr-history-empty">' + escapeHtml(t.histEmpty) + '</div>';
      } else {
        bodyHtml = '<div class="afri-pr-history-list">' + list.map(function (entry) {
          var metaHtml = (entry.supporting || []).map(function (s) {
            return '<span>' + escapeHtml(s.label) + ': <strong>' + escapeHtml(s.value) + '</strong></span>';
          }).join('');
          return (
            '<div class="afri-pr-history-item" data-entry-id="' + escapeHtml(entry.id) + '">' +
              '<div class="afri-pr-history-top">' +
                '<div style="min-width:0;flex:1;">' +
                  '<div class="afri-pr-history-val">' + escapeHtml(entry.primaryValue) + '</div>' +
                  '<div class="afri-pr-history-label">' + escapeHtml(entry.title) + '</div>' +
                '</div>' +
                '<div style="display:flex;align-items:center;gap:0.35rem;flex-shrink:0;">' +
                  '<span class="afri-pr-history-date">' + escapeHtml(formatHistoryDate(entry.timestamp)) + '</span>' +
                  '<button type="button" class="afri-pr-history-del" data-del-id="' + escapeHtml(entry.id) + '" aria-label="' + escapeHtml(t.histDeleteAria) + '">' + ICONS.trash + '</button>' +
                '</div>' +
              '</div>' +
              (metaHtml ? '<div class="afri-pr-history-meta">' + metaHtml + '</div>' : '') +
            '</div>'
          );
        }).join('') + '</div>';
      }

      overlay.innerHTML =
        '<div class="afri-pr-modal" role="dialog" aria-modal="true" aria-labelledby="afriPrHistoryTitle">' +
          '<div class="afri-pr-modal-head">' +
            '<div>' +
              '<h2 id="afriPrHistoryTitle" class="afri-pr-modal-title">' + escapeHtml(t.histModalTitle) + '</h2>' +
              '<p class="afri-pr-modal-sub">' + escapeHtml(titleLabel) + ' — ' + escapeHtml(t.histModalSub) + '</p>' +
            '</div>' +
            '<button type="button" class="afri-pr-modal-close" id="afriPrHistoryClose" aria-label="' + escapeHtml(t.histCloseAria) + '">' + ICONS.close + '</button>' +
          '</div>' +
          '<div class="afri-pr-modal-body">' + bodyHtml + '</div>' +
          '<div class="afri-pr-modal-foot">' +
            (list.length > 0
              ? '<button type="button" class="afri-pr-clear-btn' + (clearConfirming ? ' is-confirm' : '') + '" id="afriPrHistoryClear">' + escapeHtml(clearConfirming ? t.histClearConfirm : t.histClear) + '</button>'
              : '<span></span>') +
            '<button type="button" class="afri-pr-done-btn" id="afriPrHistoryDone">' + escapeHtml(t.histClose) + '</button>' +
          '</div>' +
        '</div>';

      var closeBtn = overlay.querySelector('#afriPrHistoryClose');
      var doneBtn = overlay.querySelector('#afriPrHistoryDone');
      if (closeBtn) closeBtn.addEventListener('click', function () { overlay.classList.remove('is-open'); });
      if (doneBtn) doneBtn.addEventListener('click', function () { overlay.classList.remove('is-open'); });

      overlay.querySelectorAll('[data-del-id]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var id = btn.getAttribute('data-del-id');
          var s = readHistoryStore();
          s[targetSlug] = (s[targetSlug] || []).filter(function (item) { return item.id !== id; });
          writeHistoryStore(s);
          clearConfirming = false;
          renderModalContent();
        });
      });

      var clearBtn = overlay.querySelector('#afriPrHistoryClear');
      if (clearBtn) {
        clearBtn.addEventListener('click', function () {
          if (!clearConfirming) {
            clearConfirming = true;
            renderModalContent();
            return;
          }
          var s = readHistoryStore();
          delete s[targetSlug];
          writeHistoryStore(s);
          clearConfirming = false;
          renderModalContent();
        });
      }
    }

    renderModalContent();
    overlay.classList.add('is-open');
  }

  window.afriOpenProductivityHistory = openHistoryModal;

  function showInlineStatus(msg) {
    var st = document.getElementById('actionStatus');
    if (st) st.textContent = msg;
    if (typeof window.showAfriToast === 'function' && msg) {
      window.showAfriToast(msg);
    }
  }

  function defaultDownloadAction() {
    var t = getPrT();
    var cfg = window.__afriProdCurrentConfig;
    if (!cfg) {
      showInlineStatus(t.statusNoResult);
      return;
    }
    if (typeof cfg.onDownload === 'function') {
      cfg.onDownload();
      return;
    }
    if (cfg.downloadFile && typeof cfg.downloadFile.getContent === 'function') {
      var content = cfg.downloadFile.getContent();
      if (!content) {
        showInlineStatus(t.statusNothing);
        return;
      }
      downloadTextFile(
        cfg.downloadFile.filename || 'result.txt',
        content,
        cfg.downloadFile.mimeType || 'text/plain;charset=utf-8'
      );
      showInlineStatus(t.statusDownloadStarted);
      return;
    }
    downloadPdfReport({
      filename: (cfg.slug || getSlugFromPath() || 'afriwidget') + '-result.pdf',
      badge: cfg.badge || t.defaultHistoryBadge,
      title: cfg.title || 'Result Summary',
      primaryValue: cfg.primaryValue || 'Ready',
      subnote: cfg.subnote || '',
      supporting: cfg.supporting || [],
      whatThisMeans: cfg.whatThisMeans || '',
      sections: typeof cfg.getPdfSections === 'function' ? cfg.getPdfSections() : (cfg.pdfSections || [])
    });
    showInlineStatus(t.statusPdfStarted);
  }

  function ensureScaffold(container, opts) {
    if (!container) return null;
    injectStyles();

    var existing = container.querySelector('.afri-pr-section');
    if (existing) return existing;

    var t = getPrT();

    // Rescue any preserved nodes inside container (e.g., #qrCanvas, #outputPreview, #outputPanel, etc.)
    var preserveSelectors = (opts && opts.preserveSelectors) || [];
    var stashedNodes = [];
    preserveSelectors.forEach(function (sel) {
      var el = container.querySelector(sel);
      if (el) stashedNodes.push(el);
    });

    container.innerHTML =
      '<div class="afri-pr-section">' +
        '<a href="/productivity" class="afri-pr-back" data-pr-back>' + ICONS.back + '<span data-pr-back-label>' + escapeHtml(t.backToTools) + '</span></a>' +
        '<div class="afri-pr-main-card">' +
          '<div class="afri-pr-main-grid" data-pr-grid>' +
            '<div class="afri-pr-primary-col">' +
              '<span class="afri-pr-badge" data-pr-badge>' + escapeHtml(t.defaultBadge) + '</span>' +
              '<h2 class="afri-pr-title" data-pr-title>' + escapeHtml(t.defaultTitle) + '</h2>' +
              '<div class="afri-pr-value" data-pr-value style="display:none;">—</div>' +
              '<div class="afri-pr-visual-frame" data-pr-visual style="display:none;"></div>' +
              '<div class="afri-pr-status-pill" data-pr-status style="display:none;">—</div>' +
              '<p class="afri-pr-subnote" data-pr-subnote style="display:none;"></p>' +
            '</div>' +
            '<div class="afri-pr-support-col" data-pr-support></div>' +
          '</div>' +
          '<div class="afri-pr-output-slot" data-pr-output-slot style="display:none;"></div>' +
        '</div>' +
        '<div class="afri-pr-means-card">' +
          '<div class="afri-pr-means-icon">' + ICONS.info + '</div>' +
          '<div class="afri-pr-means-body">' +
            '<h3 class="afri-pr-means-title">' + escapeHtml(t.whatThisMeans) + '</h3>' +
            '<p class="afri-pr-means-text" id="interpretation" data-pr-means>—</p>' +
          '</div>' +
        '</div>' +
        '<div class="afri-pr-next-section">' +
          '<div class="afri-pr-next-head">' +
            '<span class="afri-pr-next-bar" aria-hidden="true"></span>' +
            '<h3 class="afri-pr-next-title">' + escapeHtml(t.whatNext) + '</h3>' +
          '</div>' +
          '<div class="afri-pr-next-list">' +
            '<button type="button" class="afri-pr-action-row" id="afriPrShareBtn">' +
              '<span class="afri-pr-action-left">' +
                '<span class="afri-pr-action-icon">' + ICONS.share + '</span>' +
                '<span class="afri-pr-action-text">' +
                  '<span class="afri-pr-action-title">' + escapeHtml(t.shareTitle) + '</span>' +
                  '<span class="afri-pr-action-sub" data-pr-share-sub>' + escapeHtml(t.shareSub) + '</span>' +
                '</span>' +
              '</span>' +
              '<span class="afri-pr-action-chevron">' + ICONS.chevron + '</span>' +
            '</button>' +
            '<button type="button" class="afri-pr-action-row" id="afriPrDownloadBtn">' +
              '<span class="afri-pr-action-left">' +
                '<span class="afri-pr-action-icon">' + ICONS.download + '</span>' +
                '<span class="afri-pr-action-text">' +
                  '<span class="afri-pr-action-title">' + escapeHtml(t.downloadTitle) + '</span>' +
                  '<span class="afri-pr-action-sub" data-pr-download-sub>' + escapeHtml(t.downloadSub) + '</span>' +
                '</span>' +
              '</span>' +
              '<span class="afri-pr-action-chevron">' + ICONS.chevron + '</span>' +
            '</button>' +
            '<button type="button" class="afri-pr-action-row" id="afriPrHistoryBtn">' +
              '<span class="afri-pr-action-left">' +
                '<span class="afri-pr-action-icon">' + ICONS.history + '</span>' +
                '<span class="afri-pr-action-text">' +
                  '<span class="afri-pr-action-title">' + escapeHtml(t.historyTitle) + '</span>' +
                  '<span class="afri-pr-action-sub" data-pr-history-sub>' + escapeHtml(t.historySub) + '</span>' +
                '</span>' +
              '</span>' +
              '<span class="afri-pr-action-chevron">' + ICONS.chevron + '</span>' +
            '</button>' +
            '<div class="afri-pr-ai-wrap">' +
              '<button type="button" class="afri-pr-action-row" id="aiBtn">' +
                '<span class="afri-pr-action-left">' +
                  '<span class="afri-pr-action-icon is-ai">' + ICONS.ai + '</span>' +
                  '<span class="afri-pr-action-text">' +
                    '<span class="afri-pr-action-title">' + escapeHtml(t.aiTitle) + '</span>' +
                    '<span class="afri-pr-action-sub" id="aiBtnText">' + escapeHtml(t.aiSub) + '</span>' +
                  '</span>' +
                '</span>' +
                '<span class="afri-pr-action-chevron">' + ICONS.chevron + '</span>' +
              '</button>' +
              '<div id="aiOutput" class="ai-output afri-pr-ai-output" aria-live="polite"></div>' +
            '</div>' +
          '</div>' +
          '<nav class="afri-pr-disc-links" aria-label="' + escapeHtml(t.commAria) + '">' +
            '<a href="/discussion/random-connect/" class="afri-pr-disc-link">' +
              '<span class="afri-pr-disc-left">' +
                '<span class="afri-pr-disc-icon">' + ICONS.randomConnect + '</span>' +
                '<span class="afri-pr-disc-label">' + escapeHtml(t.randomConnect) + '</span>' +
              '</span>' +
              '<span class="afri-pr-disc-chevron">' + ICONS.chevron + '</span>' +
            '</a>' +
            '<a href="/discussion/public-room/" class="afri-pr-disc-link">' +
              '<span class="afri-pr-disc-left">' +
                '<span class="afri-pr-disc-icon">' + ICONS.publicRoom + '</span>' +
                '<span class="afri-pr-disc-label">' + escapeHtml(t.publicRoom) + '</span>' +
              '</span>' +
              '<span class="afri-pr-disc-chevron">' + ICONS.chevron + '</span>' +
            '</a>' +
            '<a href="/discussion/rooms/" class="afri-pr-disc-link">' +
              '<span class="afri-pr-disc-left">' +
                '<span class="afri-pr-disc-icon">' + ICONS.createRoom + '</span>' +
                '<span class="afri-pr-disc-label">' + escapeHtml(t.createRoom) + '</span>' +
              '</span>' +
              '<span class="afri-pr-disc-chevron">' + ICONS.chevron + '</span>' +
            '</a>' +
          '</nav>' +
        '</div>' +
        '<section class="afri-pr-donate-card" aria-label="' + escapeHtml(t.donateAria) + '">' +
          '<div class="afri-pr-donate-left">' +
            '<span class="afri-pr-donate-heart">' + ICONS.heart + '</span>' +
            '<div>' +
              '<h3 class="afri-pr-donate-title">' + t.donateTitle + '</h3>' +
              '<p class="afri-pr-donate-sub">' + escapeHtml(t.donateSub) + '</p>' +
            '</div>' +
          '</div>' +
          '<form action="https://www.paypal.com/ncp/payment/VXH3B6743NDVE" method="post" target="_blank" class="afri-paypal-form afri-pr-donate-form">' +
            '<button type="submit" class="afri-pr-donate-btn pp-VXH3B6743NDVE">' + escapeHtml(t.donateBtn) + '</button>' +
            '<div class="afri-pr-pay-marks">' + ICONS.payMarks + '</div>' +
          '</form>' +
        '</section>' +
      '</div>';

    var root = container.querySelector('.afri-pr-section');

    // Attach rescued visual/output nodes cleanly if configured
    if (stashedNodes.length > 0 && opts && opts.onAttachPreserved) {
      opts.onAttachPreserved(root, stashedNodes);
    }

    var shareBtn = root.querySelector('#afriPrShareBtn');
    if (shareBtn) {
      shareBtn.addEventListener('click', function () {
        if (typeof window.afriOpenShareResult === 'function') {
          window.afriOpenShareResult();
        } else if (navigator.share) {
          navigator.share({ title: document.title, url: window.location.href }).catch(function () {});
        }
      });
    }

    var dlBtn = root.querySelector('#afriPrDownloadBtn');
    if (dlBtn) {
      dlBtn.addEventListener('click', function () {
        defaultDownloadAction();
      });
    }

    var histBtn = root.querySelector('#afriPrHistoryBtn');
    if (histBtn) {
      histBtn.addEventListener('click', function () {
        openHistoryModal(window.__afriProdCurrentSlug, window.__afriProdCurrentBadge);
      });
    }

    return root;
  }

  function render(containerOrId, config) {
    var container = typeof containerOrId === 'string'
      ? document.getElementById(containerOrId)
      : (containerOrId || document.getElementById('results'));

    if (!container || !config) return;

    var root = ensureScaffold(container, config.scaffoldOptions);
    if (!root) return;

    container.classList.add('visible');
    container.removeAttribute('hidden');
    if (container.style && container.style.display === 'none') {
      container.style.display = '';
    }

    var gridEl = root.querySelector('[data-pr-grid]');
    var badgeEl = root.querySelector('[data-pr-badge]');
    var titleEl = root.querySelector('[data-pr-title]');
    var valEl = root.querySelector('[data-pr-value]');
    var visualEl = root.querySelector('[data-pr-visual]');
    var statusEl = root.querySelector('[data-pr-status]');
    var subEl = root.querySelector('[data-pr-subnote]');
    var supportEl = root.querySelector('[data-pr-support]');
    var outputSlotEl = root.querySelector('[data-pr-output-slot]');
    var meansEl = root.querySelector('[data-pr-means]');
    var shareSubEl = root.querySelector('[data-pr-share-sub]');
    var dlSubEl = root.querySelector('[data-pr-download-sub]');
    var histSubEl = root.querySelector('[data-pr-history-sub]');

    if (badgeEl) badgeEl.textContent = config.badge || 'Result';
    if (titleEl) titleEl.textContent = config.title || 'Your Result is Ready';

    if (valEl) {
      if (config.hidePrimaryValue) {
        valEl.style.display = 'none';
      } else {
        var primaryStr = String(config.primaryValue == null ? '—' : config.primaryValue);
        valEl.textContent = primaryStr;
        valEl.style.display = '';
        valEl.classList.remove('is-medium', 'is-compact');
        if (primaryStr.length > 20) {
          valEl.classList.add('is-compact');
        } else if (primaryStr.length > 11) {
          valEl.classList.add('is-medium');
        }
        if (config.primaryValueId) {
          valEl.id = config.primaryValueId;
        }
      }
    }

    if (visualEl) {
      if (config.visualNode) {
        if (config.visualNode.parentNode !== visualEl) {
          visualEl.innerHTML = '';
          visualEl.appendChild(config.visualNode);
        }
        visualEl.style.display = '';
      } else if (config.showVisual && visualEl.childElementCount > 0) {
        visualEl.style.display = '';
      } else if (!config.keepVisualChildren) {
        visualEl.style.display = 'none';
      }
    }

    if (statusEl) {
      statusEl.textContent = config.status || '';
      statusEl.style.display = config.status ? '' : 'none';
    }

    if (subEl) {
      subEl.textContent = config.subnote || '';
      subEl.style.display = config.subnote ? '' : 'none';
    }

    var items = Array.isArray(config.supporting) ? config.supporting.slice(0, 4) : [];
    if (supportEl && gridEl) {
      if (items.length === 0) {
        supportEl.style.display = 'none';
        gridEl.classList.add('is-single-col');
      } else {
        supportEl.style.display = '';
        gridEl.classList.remove('is-single-col');
        supportEl.innerHTML = items.map(function (item) {
          var iconSvg = ICONS[item.icon] || ICONS.check;
          var valIdAttr = item.id ? ' id="' + escapeHtml(item.id) + '"' : '';
          return (
            '<div class="afri-pr-support-item">' +
              '<span class="afri-pr-support-icon">' + iconSvg + '</span>' +
              '<div class="afri-pr-support-meta">' +
                '<span class="afri-pr-support-label">' + escapeHtml(item.label || '') + '</span>' +
                '<span class="afri-pr-support-val"' + valIdAttr + '>' + escapeHtml(item.value == null ? '—' : item.value) + '</span>' +
              '</div>' +
            '</div>'
          );
        }).join('');
      }
    }

    if (outputSlotEl) {
      if (config.outputNode) {
        if (config.outputNode.parentNode !== outputSlotEl) {
          outputSlotEl.innerHTML = '';
          outputSlotEl.appendChild(config.outputNode);
        }
        outputSlotEl.style.display = '';
      } else if (config.showOutputSlot && outputSlotEl.childElementCount > 0) {
        outputSlotEl.style.display = '';
      } else if (!config.keepOutputSlotChildren) {
        outputSlotEl.style.display = 'none';
      }
    }

    if (meansEl) {
      meansEl.textContent = config.whatThisMeans || '—';
    }
    if (shareSubEl && config.shareSubtitle) {
      shareSubEl.textContent = config.shareSubtitle;
    }
    if (dlSubEl && config.downloadSubtitle) {
      dlSubEl.textContent = config.downloadSubtitle;
    }
    if (histSubEl && config.historySubtitle) {
      histSubEl.textContent = config.historySubtitle;
    }

    var activeSlug = config.slug || getSlugFromPath();
    window.__afriProdCurrentSlug = activeSlug;
    window.__afriProdCurrentBadge = config.badge || 'Productivity Result';
    window.__afriProdCurrentConfig = config;

    if (!config.skipHistory) {
      recordHistoryEntry({
        slug: activeSlug,
        badge: config.badge,
        title: config.title,
        primaryValue: config.historyValue || config.primaryValue || config.title,
        supporting: items
      });
    }
  }

  function resetAi(containerOrId) {
    var container = typeof containerOrId === 'string'
      ? document.getElementById(containerOrId)
      : (containerOrId || document.getElementById('results'));
    if (!container) return;
    var aiOut = container.querySelector('#aiOutput');
    if (aiOut) {
      aiOut.classList.remove('visible', 'error');
      aiOut.innerHTML = '';
    }
    var aiBtn = container.querySelector('#aiBtn');
    if (aiBtn) {
      aiBtn.disabled = false;
      var svg = aiBtn.querySelector('svg');
      if (svg) svg.classList.remove('spinner');
    }
    var aiBtnText = container.querySelector('#aiBtnText');
    if (aiBtnText) {
      aiBtnText.textContent = getPrT().aiSub;
    }
  }

  function clear(containerOrId) {
    var container = typeof containerOrId === 'string'
      ? document.getElementById(containerOrId)
      : (containerOrId || document.getElementById('results'));
    if (container) {
      container.classList.remove('visible');
      resetAi(container);
    }
  }

  function autoInit() {
    injectStyles();
    var res = document.getElementById('results');
    if (res && res.getAttribute('data-afri-productivity-results') !== null) {
      ensureScaffold(res);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoInit);
  } else {
    autoInit();
  }

  window.AfriProductivityResults = {
    scaffold: ensureScaffold,
    render: render,
    resetAi: resetAi,
    clear: clear,
    openHistory: openHistoryModal,
    downloadPdfReport: downloadPdfReport,
    downloadTextFile: downloadTextFile,
    triggerBlobDownload: triggerBlobDownload
  };
})();
