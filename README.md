# Brintol

A worldwide curated marketplace with multi-currency checkout, saved payment cards, global shipping tracking, vendor storefronts, messaging, and verified reviews.

## Features

- **Marketplace & Product Discovery** — Browse curated listings, view detailed product pages, and see product recommendations.
- **Multi-Currency Cart & Checkout** — Add items to your cart, manage saved payment cards, and check out across supported currencies.
- **Orders & Global Tracking** — View order history and track shipments using tracking numbers issued by the store owner after the 2–3 day fulfillment window.
- **Vendor Hub & Payouts** — List and edit products, manage storefronts, fulfill orders, and configure payout settings.
- **Creator Studio** — Passcode-protected admin access that lets the owner manage admin permissions and update the passcode at any time.
- **Messages & Verified Reviews** — Communicate directly with sellers/buyers and submit feedback and verified reviews.
- **Account & Email Verification** — Firebase Authentication with an email/SMTP verification gate.
- **Progressive Web App (PWA)** — Installable web app with offline status indicator and asset caching.

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS 4, Lucide Icons, Motion
- **Backend:** Express (`server.ts`), Nodemailer
- **Database & Auth:** Firebase Authentication & Cloud Firestore
- **PWA:** `vite-plugin-pwa`

## Getting Started

### Prerequisites

- Node.js 22+
- A Firebase project with Authentication and Cloud Firestore enabled

### Installation

```bash
npm install
