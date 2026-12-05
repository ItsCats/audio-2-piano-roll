/**
 * schema.org structured data (JSON-LD) for the public pages: tells Google and AI assistants what the
 * site is (a free web app), what each page answers (FAQ, steps) and where it sits (breadcrumbs).
 * Plain data, see types.ts.
 */
import type { Faq, LandingPage, Step } from './types';

export const CANONICAL_ORIGIN = 'https://piano2vision.com';
export const YOUTUBE_CHANNEL = 'https://www.youtube.com/@Piano2Vision';
export const SOURCE_REPO = 'https://github.com/ItsCats/audio-2-piano-roll';

type Json = Record<string, unknown>;

export const abs = (path: string): string => (path === '/' ? `${CANONICAL_ORIGIN}/` : `${CANONICAL_ORIGIN}${path}`);

export function websiteLd(): Json {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${CANONICAL_ORIGIN}/#website`,
    name: 'Piano2Vision',
    url: abs('/'),
    publisher: { '@id': `${CANONICAL_ORIGIN}/#org` },
  };
}

export function organizationLd(): Json {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${CANONICAL_ORIGIN}/#org`,
    name: 'Piano2Vision',
    url: abs('/'),
    logo: abs('/icon-512.png'),
    sameAs: [YOUTUBE_CHANNEL, SOURCE_REPO],
  };
}

export function appLd(description: string, features: string[]): Json {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    '@id': `${CANONICAL_ORIGIN}/#app`,
    name: 'Piano2Vision',
    url: abs('/'),
    description,
    applicationCategory: 'MultimediaApplication',
    applicationSubCategory: 'Music transcription',
    operatingSystem: 'Any (runs in a web browser: Chrome, Edge, Firefox, Safari, including iPhone and Android)',
    browserRequirements: 'Requires JavaScript and WebAssembly',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    featureList: features,
    image: abs('/og-image.png'),
    screenshot: abs('/og-image.png'),
    sameAs: [YOUTUBE_CHANNEL, SOURCE_REPO],
    publisher: { '@id': `${CANONICAL_ORIGIN}/#org` },
  };
}

export function faqLd(faqs: Faq[]): Json {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  };
}

export function howToLd(name: string, steps: Step[], path: string): Json {
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name,
    url: abs(path),
    totalTime: 'PT5M',
    estimatedCost: { '@type': 'MonetaryAmount', currency: 'USD', value: '0' },
    tool: [{ '@type': 'HowToTool', name: 'Piano2Vision (free, in the browser)' }],
    step: steps.map((s, i) => ({ '@type': 'HowToStep', position: i + 1, name: s.name, text: s.text, url: `${abs(path)}#step-${i + 1}` })),
  };
}

export function breadcrumbLd(trail: { name: string; path: string }[]): Json {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((t, i) => ({ '@type': 'ListItem', position: i + 1, name: t.name, item: abs(t.path) })),
  };
}

export function landingLd(p: LandingPage): Json[] {
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      '@id': `${abs(p.path)}#page`,
      url: abs(p.path),
      name: p.title,
      description: p.description,
      isPartOf: { '@id': `${CANONICAL_ORIGIN}/#website` },
      about: { '@id': `${CANONICAL_ORIGIN}/#app` },
      inLanguage: 'en-US',
    },
    breadcrumbLd([
      { name: 'Piano2Vision', path: '/' },
      { name: p.nav, path: p.path },
    ]),
    howToLd(p.stepsTitle, p.steps, p.path),
    faqLd(p.faqs),
  ];
}
