// A toolbar that passes focus on to its first button, and a component whose button is in its shadow tree.
document.getElementById('toolbar').addEventListener('focus', e => { if (e.target.id === 'toolbar') e.target.querySelector('button').focus(); });
customElements.define('fancy-button', class extends HTMLElement {
  constructor() { super(); this.attachShadow({mode: 'open', delegatesFocus: true}).innerHTML = '<button type="button">In a component</button>'; }
});
