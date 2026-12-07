import { defineSite, type Product } from '@shipwords/core/site';

// All config for this site. Prices are in the smallest currency unit (cents). Do not change id after launch.
export default defineSite({
  id: 'jewelrytryon',
  name: 'Jewelry Try-On Studio',
  url: 'https://tryonstudio.online',
  locales: ['en'],
  defaultLocale: 'en',
  products: [
    // No paid products at launch: free quota only, Stripe keys stay dummy (see .env.example).
  ] as Product[],
  signup: { bonusCredits: 0, bonusExpiresDays: null, bonusPerIpDaily: 0, bonusSiteDaily: 0 },
  // Free studio quota only: 3 batches per visitor, no sign-in. Mirrors the verified
  // jewelry-tryon flow (cookie quota + server budget cap in src/lib/studio/*).
  guest: { dailyPerDevice: 3, dailyPerIp: 12, dailySiteBudget: 120, minRecaptchaScore: 0.5 },
  billing: { provider: 'stripe', automaticTax: false },
  analytics: {},
});
