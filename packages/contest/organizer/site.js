'use strict';
// A sandboxed organizer never receives site cookies, the account marker or a
// desktop token. Only this document can receive the host's one-time port.
globalThis.creatorLabSite = (() => {
  let connection;
  const ready = new Promise((resolve) => {
    function connect(event) {
      if (event.source !== parent || event.data?.type !== 'creator-lab:organizer' || !event.ports[0]) return;
      window.removeEventListener('message', connect);
      connection = event.ports[0];
      const path = event.data.catalog;
      const catalog = typeof path === 'string' && /^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(path)
        ? event.origin + path
        : undefined;
      resolve({ id: event.data.id, catalog });
    }
    window.addEventListener('message', connect);
  });
  async function send(operation, fields = {}) {
    await ready;
    return new Promise((resolve, reject) => {
      const pair = new MessageChannel();
      const close = () => {
        clearTimeout(timeout);
        pair.port1.close();
      };
      const timeout = setTimeout(() => {
        close();
        reject(Error('The organizer did not respond. Refresh before trying again.'));
      }, 120000);
      pair.port1.onmessage = ({ data }) => {
        close();
        if (data.error) reject(Error(data.error));
        else resolve(data.value);
      };
      connection.postMessage({ operation, ...fields }, [pair.port2]);
    });
  }
  // Keep only the current cover. Replacing the image issues a new file ID.
  let currentCover;
  function cover(id, file) {
    if (currentCover?.id !== id || currentCover.file !== file) {
      const result = send('cover', { id }).catch((error) => {
        if (currentCover?.result === result) currentCover = undefined;
        throw error;
      });
      currentCover = { id, file, result };
    }
    return currentCover.result;
  }
  // Delegate navigation to the host. Links never replace the isolated document.
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (!link) return;
    event.preventDefault();
    send('visit', { url: link.href }).catch((e) => notice(e.message, true));
  });
  return { ready, send, cover, artwork: document.getElementById('artwork').content.textContent };
})();
