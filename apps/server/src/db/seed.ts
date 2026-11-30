/**
 * Idempotent development fixtures, chosen by `BOUNCE_SEED_PROFILE`. There are no tables to
 * fill yet, so every profile leaves the database alone.
 */
const profile = process.env.BOUNCE_SEED_PROFILE ?? 'none';

if (!['none', 'basic', 'demo'].includes(profile)) {
  throw new Error(`Unknown BOUNCE_SEED_PROFILE "${profile}". Use none, basic or demo.`);
}
console.log(`Nothing to seed for the ${profile} profile yet`);
