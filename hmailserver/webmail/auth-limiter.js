const defaultWindowMs = 15 * 60 * 1000;

export function createAuthLimiter({ windowMs = defaultWindowMs, maxFailures = 8, maxIpAttempts = 120,
  maxIpInFlight = 4, maxPrincipalInFlight = 1, maxTotalInFlight = 32,
  maxTrustedFailures = 3, maxTrustedInFlight = 1, maxTrustedTotalInFlight = 4,
  maxTrackedIps = 10000, maxTrackedPrincipals = 50000,
  maxTrackedTrusted = 10000, now = Date.now } = {}) {
  const ips = new Map();
  const principals = new Map();
  const trusted = new Map();
  let totalInFlight = 0;
  let trustedTotalInFlight = 0;

  function prune() {
    const time = now();
    for (const [key, state] of ips) if (!state.inFlight && state.until <= time) ips.delete(key);
    for (const [key, state] of principals) if (!state.inFlight && (state.until <= time || !state.failures)) principals.delete(key);
    for (const [key, state] of trusted) if (!state.inFlight && (state.until <= time || !state.failures)) trusted.delete(key);
  }

  function oldestIdleKey(map, maximum) {
    if (map.size < maximum) return null;
    for (const [key, state] of map) if (!state.inFlight) return key;
    return undefined;
  }

  function enter(ip, realm, principal, { trustedKey } = {}) {
    const address = String(ip || 'unknown').slice(0, 128);
    const subjectKey = JSON.stringify([realm, String(principal || '').trim().toLowerCase().slice(0, 254)]);
    const key = JSON.stringify([address, subjectKey]);
    const time = now();
    let ipState = ips.get(address);
    if (ipState && !ipState.inFlight && ipState.until <= time) { ips.delete(address); ipState = undefined; }
    let principalState = principals.get(key);
    if (principalState && !principalState.inFlight && principalState.until <= time) { principals.delete(key); principalState = undefined; }
    const trustedSubjectKey = trustedKey ? JSON.stringify([trustedKey, subjectKey]) : undefined;
    let trustedState = trustedSubjectKey ? trusted.get(trustedSubjectKey) : undefined;
    if (trustedState && !trustedState.inFlight && trustedState.until <= time) {
      trusted.delete(trustedSubjectKey);
      trustedState = undefined;
    }
    let useTrusted = Boolean(trustedSubjectKey && (trustedState?.failures || 0) < maxTrustedFailures);
    if (useTrusted && !trustedState && trusted.size >= maxTrackedTrusted) {
      prune();
      if (trusted.size >= maxTrackedTrusted) useTrusted = false;
    }
    if (!useTrusted && ((ipState?.attempts || 0) >= maxIpAttempts || (principalState?.failures || 0) >= maxFailures)) return { allowed: false, reason: 'limit' };
    if ((totalInFlight >= maxTotalInFlight && !useTrusted) ||
        (useTrusted && trustedTotalInFlight >= maxTrustedTotalInFlight) ||
        (!useTrusted && (ipState?.inFlight || 0) >= maxIpInFlight) ||
        (useTrusted ? (trustedState?.inFlight || 0) >= maxTrustedInFlight : (principalState?.inFlight || 0) >= maxPrincipalInFlight)) return { allowed: false, reason: 'busy' };
    if (!useTrusted) {
      const oldIp = ipState ? null : oldestIdleKey(ips, maxTrackedIps);
      const oldPrincipal = principalState ? null : oldestIdleKey(principals, maxTrackedPrincipals);
      if (oldIp === undefined || oldPrincipal === undefined) return { allowed: false, reason: 'busy' };
      if (oldIp !== null) ips.delete(oldIp);
      if (oldPrincipal !== null) principals.delete(oldPrincipal);
    }
    if (useTrusted) {
      trustedState ||= { failures: 0, inFlight: 0, until: time + windowMs };
      trusted.set(trustedSubjectKey, trustedState);
      trustedState.inFlight++;
      trustedTotalInFlight++;
    } else {
      ipState ||= { attempts: 0, inFlight: 0, until: time + windowMs };
      principalState ||= { failures: 0, inFlight: 0, until: time + windowMs };
      ips.set(address, ipState);
      principals.set(key, principalState);
      ipState.attempts++;
      ipState.inFlight++;
      principalState.inFlight++;
    }
    totalInFlight++;
    return { allowed: true, ipState, principalState, trustedState, trustedSubjectKey, usedTrusted: useTrusted,
      key, released: false, outcome: false };
  }

  function fail(token) {
    if (!token?.allowed || token.outcome) return;
    token.outcome = true;
    if (token.usedTrusted) { token.trustedState.failures++; token.trustedState.until = now() + windowMs; }
    else { token.principalState.failures++; token.principalState.until = now() + windowMs; }
  }

  function succeed(token) {
    if (!token?.allowed || token.outcome) return;
    token.outcome = true;
    if (!token.usedTrusted) token.principalState.failures = 0;
    if (token.trustedState) token.trustedState.failures = 0;
  }

  function release(token) {
    if (!token?.allowed || token.released) return;
    token.released = true;
    if (token.usedTrusted) { token.trustedState.inFlight--; trustedTotalInFlight--; }
    else {
      token.ipState.inFlight--;
      token.principalState.inFlight--;
    }
    totalInFlight--;
    if (!token.usedTrusted && !token.principalState.inFlight && !token.principalState.failures) principals.delete(token.key);
    if (token.trustedState && !token.trustedState.inFlight && !token.trustedState.failures) trusted.delete(token.trustedSubjectKey);
  }

  return { enter, fail, succeed, release, prune };
}
