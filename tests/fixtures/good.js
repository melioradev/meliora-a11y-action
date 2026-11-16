// The Send button fades from grey to blue over 1.5s after load: scanned mid-fade, its contrast fails.
requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.add('ready')));
