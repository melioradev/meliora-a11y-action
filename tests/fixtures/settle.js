// Like a page that waits for its config before it is usable: ready 1.2s after load, with no network request to wait for.
setTimeout(() => { document.documentElement.dataset.ready = 'true'; }, 1200);
