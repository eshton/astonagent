import type { SiteDocument } from "@astonagent/rag";

/**
 * The site's own content, as the agent sees it.
 *
 * Written out as literals here to keep the example self-contained. On a real
 * Astro site this comes from the content collection or `import.meta.glob` over
 * the same markdown the pages render, so the agent and the visitor are always
 * reading the same source of truth.
 */
export const SITE_CONTENT: SiteDocument[] = [
  {
    id: "services",
    title: "Services",
    url: "/services",
    text: `# Services

Acme Electrical is a two-person electrical contractor working in Szeged and
the surrounding villages.

## Domestic work

Socket and lighting installation, consumer unit replacement, fault finding,
and rewiring for houses and flats.

## Commercial work

Small shops and offices: lighting, testing, and periodic inspection. We do not
take on industrial sites.

## What we do not do

We do not install or service solar panels, and we do not do gas work.`,
  },
  {
    id: "pricing",
    title: "Pricing",
    url: "/pricing",
    text: `# Pricing

## Callout fee

The standard callout fee is 12,000 HUF including VAT, which covers the first
hour on site.

## Emergency callouts

Outside business hours, at weekends, and on public holidays the callout fee is
20,000 HUF including VAT.

## Quotes

Larger jobs are quoted in writing after a site visit. The visit is free within
Szeged.`,
  },
  {
    id: "contact",
    title: "Contact and opening hours",
    url: "/contact",
    text: `# Contact and opening hours

## Opening hours

Weekdays 8:00 to 17:00. Closed at weekends except for emergency callouts.

## Getting in touch

Email hello@acme-electrical.example, or use the contact form on this site.
For an emergency outside working hours, call the number on the contact page.

## Area covered

Szeged and villages within roughly 30km. Further afield by arrangement.`,
  },
];
