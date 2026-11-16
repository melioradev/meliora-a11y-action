document.getElementById('clickable-card').addEventListener('click', () => alert('clicked'));
document.getElementById('trap').addEventListener('keydown', e => { if (e.key === 'Tab') e.preventDefault(); });
