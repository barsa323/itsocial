import dns from 'node:dns';

/**
 * Browsers resolve every *.localhost name to this computer by themselves; Node on Windows does
 * not. The local production stack serves files from files.localhost, and some tests talk to it
 * from Node, so names under .localhost resolve like "localhost" here. Loaded only by
 * playwright.deploy.config.ts (testing a stack on this computer).
 */
type Lookup = (hostname: string, ...rest: unknown[]) => void;
const original = dns.lookup as unknown as Lookup;
(dns as unknown as { lookup: Lookup }).lookup = (hostname, ...rest) =>
  original(hostname.endsWith('.localhost') ? 'localhost' : hostname, ...rest);
