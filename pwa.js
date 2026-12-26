(function () {
  const installButton = document.getElementById('pwa_install_button');
  let installPrompt = null;
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const isAppleMobile = /iphone|ipad|ipod/i.test(window.navigator.userAgent);

  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => {
      const hadController = Boolean(navigator.serviceWorker.controller);
      let refreshing = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || refreshing) return;
        refreshing = true;
        window.location.reload();
      });

      navigator.serviceWorker.register('./service-worker.js', { scope: './', updateViaCache: 'none' })
        .then(registration => {
          const activateUpdate = worker => worker && worker.postMessage('SKIP_WAITING');
          activateUpdate(registration.waiting);
          registration.addEventListener('updatefound', () => {
            const installing = registration.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                activateUpdate(registration.waiting);
              }
            });
          });

          registration.update().catch(() => {});
          window.addEventListener('focus', () => registration.update().catch(() => {}));
          window.setInterval(() => registration.update().catch(() => {}), 60 * 60 * 1000);
        })
        .catch(error => console.info('PWA service worker is unavailable on this host.', error));
    }, { once: true });
  }

  if (!installButton || standalone) return;

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    installButton.hidden = false;
  });

  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    installButton.hidden = true;
  });

  if (isAppleMobile) installButton.hidden = false;

  installButton.addEventListener('click', async () => {
    if (installPrompt) {
      installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice?.outcome === 'accepted') installButton.hidden = true;
      installPrompt = null;
      return;
    }

    if (isAppleMobile) {
      Swal.fire({
        title: 'Pasang di iPhone/iPad',
        html: 'Tekan tombol <strong>Bagikan</strong> di Safari, lalu pilih <strong>Tambah ke Layar Utama</strong>.',
        icon: 'info',
        confirmButtonText: 'Mengerti'
      });
      return;
    }

    Swal.fire({
      title: 'Pasang aplikasi',
      text: 'Buka menu browser lalu pilih “Install app” atau “Tambahkan ke layar utama”.',
      icon: 'info',
      confirmButtonText: 'Mengerti'
    });
  });
})();
