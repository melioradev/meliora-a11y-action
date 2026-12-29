// Reports are uploaded as artifacts and pasted into issues, and GitHub masks secrets only in logs and job summaries.
// So everything that goes into a report passes through here first: what a form field holds, user names and passwords
// in addresses, and query parameters or attributes whose name says they are a key.
const SECRET = '[\\w.-]*(?:token|secret|passw|pwd|api[_-]?key|auth(?!or)|signature|credential|session|jwt)[\\w.-]*|(?:[\\w.-]*[_.-])?(?:key|sig|sid|code)';
const PARAMETER = new RegExp(`([?&;](?:${SECRET})=)[^&#;\\s"'<>)\\]]+`, 'gi');
const ATTRIBUTE = new RegExp(`(\\s(?:${SECRET})=")[^"]*`, 'gi');
const LOGIN = /(\bhttps?:\/\/)[^\s/?#@"'<>]+@/gi;
// The value of these inputs is a label or a state, not something a person or the site filled in.
const LABELLED = /\stype="?(?:submit|button|reset|checkbox|radio|image)\b/i;

const inputValue = tag => (LABELLED.test(tag) ? tag : tag.replace(/(\svalue=")[^"]*/gi, '$1***'));

export function hideSecrets(value) {
  if (typeof value === 'string') {
    return value.replace(LOGIN, '$1***@').replace(PARAMETER, '$1***')
      .replace(/<[a-z][^>]*/gi, tag => {
        const clean = tag.replace(ATTRIBUTE, '$1***');
        return /^<input\b/i.test(tag) ? inputValue(clean) : clean;
      })
      .replace(/(<textarea\b[^>]*>)[^<]+/gi, '$1***');
  }
  if (Array.isArray(value)) return value.map(hideSecrets);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, hideSecrets(v)]));
  return value;
}

// axe names some elements by their value: input[value="…"].
export function hideFieldValue(target, html) {
  return /^<input\b/i.test(html) && !LABELLED.test(html) ? target.replace(/(\[value[$^*]?=")(?:[^"\\]|\\.)*/g, '$1***') : target;
}
