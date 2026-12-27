export function validate(path, data) {
  if (!data || typeof data !== 'object') return null;
  if (path === '/email') {
    const email = typeof data.email === 'string' && data.email.trim();
    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
    return {email};
  }
  const {query, outcome, photoCount} = data;
  if (path !== '/search' || typeof query !== 'string' || !query.trim() ||
      query.length > 200 || /[\u0000-\u001f]/.test(query) ||
      !['found','not_found','search_error','archive_error'].includes(outcome)) return null;
  if (outcome === 'found' ? !Number.isSafeInteger(photoCount) || photoCount < 0 || photoCount > 1000000 : photoCount !== null) return null;
  return {query:query.trim(), outcome, photoCount};
}

export function issue(record) {
  const email = Boolean(record.email);
  const data = email ? record : {timestamp:new Date().toISOString(), ...record};
  // Indented code prevents Markdown mentions and markup from submitted text.
  return {title:email ? 'Optional contact' : 'Place search', body:'    '+JSON.stringify(data)};
}
