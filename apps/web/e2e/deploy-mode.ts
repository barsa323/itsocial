/**
 * Imported first by playwright.deploy.config.ts. Marks the run as one against a deployment:
 * tests that send their own X-Forwarded-For skip themselves (the proxy replaces it), and the base
 * config keeps the deployment's own DATABASE_URL and REDIS_URL instead of the local e2e stores.
 */
process.env.E2E_BEHIND_PROXY = '1';
