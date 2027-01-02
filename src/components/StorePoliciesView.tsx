import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  Mail,
  MessageCircle,
  Package,
  RefreshCcw,
  Shield,
  FileText,
  HelpCircle,
  Info,
} from 'lucide-react';

export type PolicySection =
  | 'about'
  | 'shipping'
  | 'returns'
  | 'faq'
  | 'privacy'
  | 'terms';

interface StorePoliciesViewProps {
  initialSection?: PolicySection;
  onBackToShop: () => void;
  onOpenOrders: () => void;
  onOpenMessages: () => void;
  onOpenFeedback: () => void;
  onClearLocalData?: () => void;
}

const SECTION_TABS: { key: PolicySection; label: string; Icon: React.ElementType }[] = [
  { key: 'about', label: 'About Brintol', Icon: Info },
  { key: 'shipping', label: 'Shipping & Delivery', Icon: Package },
  { key: 'returns', label: 'Returns & Cancellations', Icon: RefreshCcw },
  { key: 'faq', label: 'FAQ', Icon: HelpCircle },
  { key: 'privacy', label: 'Privacy Policy', Icon: Shield },
  { key: 'terms', label: 'Terms of Service', Icon: FileText },
];

export const STORE_FAQS: { question: string; answer: string }[] = [
  {
    question: 'How do I know my order was received?',
    answer:
      'Every placed order is immediately assigned a unique 11-digit order number and appears in your Orders page under "Not Placed" while the store owner confirms details and prepares your item.',
  },
  {
    question: 'Can I cancel my order after placing it?',
    answer:
      'Yes. Before your order is dispatched, open your Orders page and click "Request Cancellation." You can include an optional reason, and the store owner will review and approve or decline the request directly.',
  },
  {
    question: 'When will I receive a tracking number?',
    answer:
      'Orders are reviewed and prepared within 2–3 business days. Once your parcel is ready for courier handover, the store owner updates your order stage and sends your tracking number when available.',
  },
  {
    question: 'How can I contact customer support?',
    answer:
      'You can reach the store owner directly on WhatsApp at 03190147735, send an email to ranawasif0039@gmail.com, or start a conversation inside the Messages tab when signed in.',
  },
  {
    question: 'Do I need an account just to browse items?',
    answer:
      'No. You can browse all listings, inspect product details, compare currencies, and read every store policy without signing in. Sign-in is only required when placing an order, tracking your purchases, messaging the store, or posting feedback.',
  },
  {
    question: 'How do multi-currency prices work?',
    answer:
      'You can switch display currencies at any time to preview converted estimates based on USD reference rates. Each order records the currency selected at checkout alongside its USD total for transparency.',
  },
];

export function StorePoliciesView({
  initialSection = 'about',
  onBackToShop,
  onOpenOrders,
  onOpenMessages,
  onOpenFeedback,
  onClearLocalData,
}: StorePoliciesViewProps) {
  const [section, setSection] = useState<PolicySection>(initialSection);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [localDataCleared, setLocalDataCleared] = useState(false);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  return (
    <div className="bg-[#F5EFE6] text-[#231108] px-5 sm:px-8 lg:px-10 py-10 sm:py-14">
      <div className="max-w-5xl mx-auto space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[#DFD3C3]">
          <div className="space-y-2">
            <button
              type="button"
              onClick={onBackToShop}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#624B3B] hover:text-[#231108] transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Shop</span>
            </button>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] text-[#231108]">
              Help Center &amp; Store Policies
            </h1>
            <p className="text-sm text-[#624B3B] max-w-2xl">
              Clear, plain-language information on how Brintol handles orders, cancellations before
              dispatch, shipping updates, privacy, and customer support.
            </p>
          </div>

          <a
            href="https://wa.me/923190147735"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] bg-[#1F7A3E] hover:bg-[#196432] text-white text-xs font-semibold rounded-[4px] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MessageCircle className="w-4 h-4" />
            <span>WhatsApp 03190147735</span>
          </a>
        </div>

        {/* Section Tabs */}
        <div
          role="tablist"
          aria-label="Store policy sections"
          className="flex items-center gap-1.5 overflow-x-auto pb-1"
        >
          {SECTION_TABS.map(({ key, label, Icon }) => {
            const active = section === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSection(key)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[40px] rounded-[4px] text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#4A2310] text-white'
                    : 'bg-[#FFFDF9] border border-[#D4C5B2] text-[#624B3B] hover:text-[#231108] hover:border-[#4A2310]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Active Policy Content */}
        <article className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-lg p-6 sm:p-10 space-y-8">
          {section === 'about' && (
            <div className="space-y-6">
              <div className="space-y-3 max-w-2xl">
                <h2 className="text-xl sm:text-2xl font-bold text-[#231108]">About Brintol</h2>
                <p className="text-sm sm:text-[15px] text-[#4A3527] leading-relaxed">
                  Brintol is an independent online storefront offering curated lighting, audio,
                  horology, ceramics, travel carry, and home objects. Every order is reviewed
                  personally by the store owner rather than routed through an anonymous automated
                  queue.
                </p>
                <p className="text-sm sm:text-[15px] text-[#4A3527] leading-relaxed">
                  We believe online shopping should feel straightforward: browse freely without
                  creating an account, get a unique 11-digit order number on every purchase,
                  request cancellation anytime before dispatch, and message the store directly if
                  you have a question.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-6 border-t border-[#EAE0D3]">
                <div className="space-y-1.5">
                  <h3 className="text-sm font-bold text-[#231108]">Transparent Order Flow</h3>
                  <p className="text-xs sm:text-sm text-[#624B3B] leading-relaxed">
                    New orders start in <strong>Not Placed</strong> until the store owner verifies
                    details and moves the order forward to <strong>Dispatched</strong>,{' '}
                    <strong>In Transit</strong>, and <strong>Delivered</strong>.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-sm font-bold text-[#231108]">Unique 11-Digit References</h3>
                  <p className="text-xs sm:text-sm text-[#624B3B] leading-relaxed">
                    Every saved and placed order receives its own 11-digit number so you can refer
                    to it easily when tracking status or contacting support.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-sm font-bold text-[#231108]">Direct Owner Contact</h3>
                  <p className="text-xs sm:text-sm text-[#624B3B] leading-relaxed">
                    No ticketing maze or bots. Reach us on WhatsApp at{' '}
                    <a
                      href="https://wa.me/923190147735"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#B85312] underline underline-offset-2 font-medium"
                    >
                      03190147735
                    </a>{' '}
                    or email{' '}
                    <a
                      href="mailto:ranawasif0039@gmail.com"
                      className="text-[#B85312] underline underline-offset-2 font-medium"
                    >
                      ranawasif0039@gmail.com
                    </a>
                    .
                  </p>
                </div>
              </div>
            </div>
          )}

          {section === 'shipping' && (
            <div className="space-y-6 max-w-2xl">
              <div className="space-y-2">
                <h2 className="text-xl sm:text-2xl font-bold text-[#231108]">
                  Shipping &amp; Delivery Policy
                </h2>
                <p className="text-xs text-[#624B3B]">
                  Last updated January 2027 · Applies to all orders placed through Brintol
                </p>
              </div>

              <div className="space-y-5 text-sm text-[#4A3527] leading-relaxed">
                <section className="space-y-1.5">
                  <h3 className="text-base font-bold text-[#231108]">1. Order Verification</h3>
                  <p>
                    After checkout, every order receives a unique 11-digit order number and enters
                    the <strong>Not Placed</strong> queue. The store owner reviews your recipient
                    address, item availability, and shipping destination before moving it to{' '}
                    <strong>Dispatched</strong>.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-base font-bold text-[#231108]">
                    2. Processing &amp; Tracking Window
                  </h3>
                  <p>
                    Orders are typically processed within <strong>2–3 business days</strong>. When
                    dispatched with a courier, your tracking number is issued directly by the store
                    owner and appears inside your <strong>Orders</strong> page. Some local or
                    in-progress orders may move to <strong>In Transit</strong> before a courier
                    tracking code is attached.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-base font-bold text-[#231108]">
                    3. Shipping Estimates &amp; Destinations
                  </h3>
                  <p>
                    Delivery estimates and shipping fees depend on the destination country selected
                    at checkout and are shown clearly before you confirm your order. International
                    deliveries may occasionally be delayed by customs inspections outside our
                    control.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-base font-bold text-[#231108]">
                    4. Address Corrections &amp; Delivery Help
                  </h3>
                  <p>
                    If you notice a typo in your delivery address before dispatch, please send a
                    cancellation request or contact us immediately on WhatsApp at{' '}
                    <a
                      href="https://wa.me/923190147735"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#B85312] underline underline-offset-2 font-medium"
                    >
                      03190147735
                    </a>{' '}
                    with your 11-digit order number.
                  </p>
                </section>
              </div>
            </div>
          )}

          {section === 'returns' && (
            <div className="space-y-6 max-w-2xl">
              <div className="space-y-2">
                <h2 className="text-xl sm:text-2xl font-bold text-[#231108]">
                  Returns &amp; Cancellation Policy
                </h2>
                <p className="text-xs text-[#624B3B]">
                  Last updated January 2027 · Clear cancellation requests before dispatch
                </p>
              </div>

              <div className="space-y-5 text-sm text-[#4A3527] leading-relaxed">
                <section className="space-y-1.5">
                  <h3 className="text-base font-bold text-[#231108]">
                    1. Cancelling Before Dispatch
                  </h3>
                  <p>
                    You can send a cancellation request anytime while your order is still in{' '}
                    <strong>Not Placed</strong> (before dispatch). Open your{' '}
                    <button
                      type="button"
                      onClick={onOpenOrders}
                      className="text-[#B85312] underline underline-offset-2 font-medium cursor-pointer"
                    >
                      Orders page
                    </button>
                    , click <strong>Request Cancellation</strong>, and optionally enter a short
                    reason.
                  </p>
                  <p>
                    Once submitted, the store owner reviews your request and updates the order as
                    either <strong>Approved &amp; Cancelled</strong> or{' '}
                    <strong>Declined</strong>. You will see the updated status directly on your
                    order card.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-base font-bold text-[#231108]">
                    2. After an Order Is Dispatched
                  </h3>
                  <p>
                    Once an order moves to <strong>Dispatched</strong>, <strong>In Transit</strong>,
                    or later stages, in-app cancellation requests are closed because the parcel has
                    already been handed off for delivery. Please contact us on WhatsApp at{' '}
                    <a
                      href="https://wa.me/923190147735"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#B85312] underline underline-offset-2 font-medium"
                    >
                      03190147735
                    </a>{' '}
                    for urgent delivery inquiries.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-base font-bold text-[#231108]">
                    3. Damaged, Wrong, or Missing Items
                  </h3>
                  <p>
                    If your item arrives damaged or does not match what you ordered, contact us
                    within 7 days of delivery with your 11-digit order number and a clear photo of
                    the item and packaging. Email{' '}
                    <a
                      href="mailto:ranawasif0039@gmail.com"
                      className="text-[#B85312] underline underline-offset-2 font-medium"
                    >
                      ranawasif0039@gmail.com
                    </a>{' '}
                    or message WhatsApp{' '}
                    <a
                      href="https://wa.me/923190147735"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#B85312] underline underline-offset-2 font-medium"
                    >
                      03190147735
                    </a>
                    , and we will work with you directly to resolve it.
                  </p>
                </section>
              </div>
            </div>
          )}

          {section === 'faq' && (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <h2 className="text-xl sm:text-2xl font-bold text-[#231108]">
                  Frequently Asked Questions
                </h2>
                <p className="text-sm text-[#624B3B]">
                  Quick answers about browsing, ordering, cancelling, and reaching support.
                </p>
              </div>

              <div className="divide-y divide-[#EAE0D3] border-y border-[#EAE0D3]">
                {STORE_FAQS.map((item, index) => {
                  const isOpen = openFaqIndex === index;
                  return (
                    <div key={item.question}>
                      <button
                        type="button"
                        onClick={() => setOpenFaqIndex(isOpen ? null : index)}
                        aria-expanded={isOpen}
                        className="w-full py-4 flex items-center justify-between gap-4 text-left cursor-pointer"
                      >
                        <span className="text-sm sm:text-[15px] font-semibold text-[#231108]">
                          {item.question}
                        </span>
                        <ChevronDown
                          className={`w-4 h-4 text-[#624B3B] shrink-0 transition-transform duration-200 ${
                            isOpen ? 'rotate-180 text-[#B85312]' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <p className="pb-4 pr-6 text-sm text-[#4A3527] leading-relaxed">
                          {item.answer}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {section === 'privacy' && (
            <div className="space-y-6 max-w-3xl">
              <div className="space-y-2">
                <h2 className="text-xl sm:text-2xl font-bold text-[#231108]">Privacy Policy</h2>
                <p className="text-xs text-[#624B3B]">
                  Last updated January 2027 · How Brintol collects, uses, and protects your data
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-5 py-5 border-y border-[#EAE0D3]">
                <div className="space-y-1">
                  <h3 className="text-xs font-bold text-[#231108]">What We Store</h3>
                  <p className="text-xs text-[#624B3B] leading-relaxed">
                    Only essential browser preferences (bag, currency, destination) plus your
                    account email and shipping address when you place an order.
                  </p>
                </div>
                <div className="space-y-1">
                  <h3 className="text-xs font-bold text-[#231108]">What We Never Do</h3>
                  <p className="text-xs text-[#624B3B] leading-relaxed">
                    No advertising trackers, no hidden billing, no selling or renting your contact
                    details, and no storing your Google password.
                  </p>
                </div>
                <div className="space-y-1">
                  <h3 className="text-xs font-bold text-[#231108]">Your Control</h3>
                  <p className="text-xs text-[#624B3B] leading-relaxed">
                    Browse without signing in, clear your local browser data anytime below, or
                    email us to update or delete account records.
                  </p>
                </div>
              </div>

              <div className="space-y-5 text-sm text-[#4A3527] leading-relaxed">
                <section className="space-y-1.5">
                  <h3 className="text-base font-bold text-[#231108]">1. Information You Provide</h3>
                  <p>
                    When you sign in with Google to place an order, send a message, or leave
                    feedback, we store your account email, display name, and any shipping details
                    you enter (recipient name, city, address, postal code, and country) solely to
                    fulfill and support your orders.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-base font-bold text-[#231108]">2. Order &amp; Chat Records</h3>
                  <p>
                    Each order record is accessible only to the buyer who placed it and the store
                    owner. Product reviews and store feedback are linked to verified orders to
                    prevent spam and keep feedback authentic.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-base font-bold text-[#231108]">3. Essential Browser Storage Only</h3>
                  <p>
                    Brintol does not sell, rent, or trade your personal contact details or shipping
                    addresses to third-party advertisers. Local browser storage is used only for
                    essential preferences such as selected currency, destination country, recently
                    viewed items, and items in your bag.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-base font-bold text-[#231108]">4. Data Requests &amp; Controls</h3>
                  <p>
                    To request correction or deletion of your account or order contact details,
                    email{' '}
                    <a
                      href="mailto:ranawasif0039@gmail.com"
                      className="text-[#B85312] underline underline-offset-2 font-medium"
                    >
                      ranawasif0039@gmail.com
                    </a>{' '}
                    from the email address associated with your account.
                  </p>
                  {onClearLocalData && (
                    <div className="pt-3 flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          onClearLocalData();
                          setLocalDataCleared(true);
                        }}
                        className="px-4 py-2.5 min-h-[40px] bg-[#F5EFE6] border border-[#D4C5B2] hover:border-[#4A2310] text-xs font-semibold text-[#231108] rounded-[4px] transition-colors cursor-pointer"
                      >
                        Clear Saved Browser Data
                      </button>
                      {localDataCleared && (
                        <span className="text-xs font-medium text-[#196432]">
                          Local bag, viewed history, and display preferences cleared.
                        </span>
                      )}
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {section === 'terms' && (
            <div className="space-y-6 max-w-2xl">
              <div className="space-y-2">
                <h2 className="text-xl sm:text-2xl font-bold text-[#231108]">Terms of Service</h2>
                <p className="text-xs text-[#624B3B]">
                  Last updated January 2027 · Plain terms for browsing and ordering on Brintol
                </p>
              </div>

              <div className="space-y-5 text-sm text-[#4A3527] leading-relaxed">
                <section className="space-y-1.5">
                  <h3 className="text-base font-bold text-[#231108]">1. Orders &amp; Acceptance</h3>
                  <p>
                    Placing an order assigns a unique 11-digit reference number and submits the
                    order to the store owner&apos;s <strong>Not Placed</strong> queue. An order is
                    confirmed once reviewed and moved to <strong>Dispatched</strong> or a later
                    fulfillment stage.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-base font-bold text-[#231108]">
                    2. Pricing, Currency &amp; Availability
                  </h3>
                  <p>
                    Catalog prices are listed based on USD reference values with live display
                    conversions for convenience. Stock availability is checked at checkout; if an
                    item becomes unavailable after submission, the store owner will contact you
                    directly via email or WhatsApp.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-base font-bold text-[#231108]">
                    3. Account Use &amp; Fair Feedback
                  </h3>
                  <p>
                    You agree to provide accurate delivery information when placing an order and
                    to keep product reviews and messages respectful and honest. Verified purchase
                    reviews require an eligible non-cancelled order on your account.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-base font-bold text-[#231108]">4. Contact &amp; Disputes</h3>
                  <p>
                    If you ever have an issue with an order, delivery, or listing description,
                    please contact us first via WhatsApp at{' '}
                    <a
                      href="https://wa.me/923190147735"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#B85312] underline underline-offset-2 font-medium"
                    >
                      03190147735
                    </a>{' '}
                    or email{' '}
                    <a
                      href="mailto:ranawasif0039@gmail.com"
                      className="text-[#B85312] underline underline-offset-2 font-medium"
                    >
                      ranawasif0039@gmail.com
                    </a>{' '}
                    with your 11-digit order number.
                  </p>
                </section>
              </div>
            </div>
          )}
        </article>

        {/* Direct Support Strip */}
        <section className="pt-4 grid grid-cols-1 md:grid-cols-3 gap-6 border-t border-[#DFD3C3]">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-[#B85312] flex items-center gap-1.5">
              <MessageCircle className="w-3.5 h-3.5" />
              <span>WhatsApp Support</span>
            </p>
            <a
              href="https://wa.me/923190147735"
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm font-semibold text-[#231108] hover:text-[#B85312] underline underline-offset-2 tabular-nums"
            >
              03190147735
            </a>
            <p className="text-xs text-[#624B3B]">
              Fastest way to ask about stock, delivery, or an order number.
            </p>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-[#B85312] flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5" />
              <span>Email Support</span>
            </p>
            <a
              href="mailto:ranawasif0039@gmail.com"
              className="text-sm font-semibold text-[#231108] hover:text-[#B85312] underline underline-offset-2 break-all"
            >
              ranawasif0039@gmail.com
            </a>
            <p className="text-xs text-[#624B3B]">
              Include your 11-digit order number for faster help.
            </p>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-[#B85312]">In-App Tools</p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs font-medium text-[#231108]">
              <button
                type="button"
                onClick={onOpenOrders}
                className="underline underline-offset-2 hover:text-[#B85312] cursor-pointer"
              >
                Track Orders
              </button>
              <button
                type="button"
                onClick={onOpenMessages}
                className="underline underline-offset-2 hover:text-[#B85312] cursor-pointer"
              >
                Messages
              </button>
              <button
                type="button"
                onClick={onOpenFeedback}
                className="underline underline-offset-2 hover:text-[#B85312] cursor-pointer"
              >
                Send Feedback
              </button>
            </div>
            <p className="text-xs text-[#624B3B]">
              Manage orders, request cancellations before dispatch, and message the store directly.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
