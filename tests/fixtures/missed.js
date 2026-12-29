document.getElementById('drops-focus').addEventListener('focus', e => e.target.blur());
// The last element on the page keeps Tab for itself, in both directions.
document.getElementById('editor').addEventListener('keydown', e => { if (e.key === 'Tab') e.preventDefault(); });
