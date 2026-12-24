export interface TabDomainGrant {
  readonly tabId: number;
  readonly domain: string;
}

function normalizeHttpHostname(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    const host = parsed.hostname.toLowerCase();
    return host.length > 0 ? host : null;
  } catch {
    return null;
  }
}

/**
 * Tracks explicit, revocable per-tab + exact-hostname consent for the personal Chrome bridge.
 * Never grants wildcard domain or cross-tab cookie access.
 */
export class TabDomainConsentRegistry {
  readonly #grants = new Map<number, Set<string>>();

  grant(tabId: number, rawUrl: string): boolean {
    if (!Number.isSafeInteger(tabId) || tabId < 0) return false;
    const domain = normalizeHttpHostname(rawUrl);
    if (domain === null) return false;
    let domains = this.#grants.get(tabId);
    if (!domains) {
      domains = new Set<string>();
      this.#grants.set(tabId, domains);
    }
    domains.add(domain);
    return true;
  }

  isAllowed(tabId: number, rawUrl: string): boolean {
    const domains = this.#grants.get(tabId);
    if (!domains) return false;
    const domain = normalizeHttpHostname(rawUrl);
    return domain !== null && domains.has(domain);
  }

  revokeTab(tabId: number): void {
    this.#grants.delete(tabId);
  }

  revokeDomain(rawDomain: string): void {
    const target = rawDomain.trim().toLowerCase();
    if (target.length === 0) return;
    for (const [tabId, domains] of this.#grants) {
      domains.delete(target);
      if (domains.size === 0) this.#grants.delete(tabId);
    }
  }

  listGrants(): readonly TabDomainGrant[] {
    const result: TabDomainGrant[] = [];
    for (const [tabId, domains] of this.#grants) {
      for (const domain of domains) {
        result.push({ tabId, domain });
      }
    }
    return result;
  }
}
