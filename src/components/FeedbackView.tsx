import React, { useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { CheckCircle2, Lock, MessageSquare, ShoppingBag, Star } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { FeedbackTopic, OrderRecord, WebsiteFeedback } from '../types/marketplace';
import { useMarketplaceAuth } from './FirebaseProvider';

const FEEDBACK_TOPICS: FeedbackTopic[] = [
  'Shopping Experience',
  'Multi-Currency & Payments',
  'Global Shipping',
  'Vendor Tools',
  'Feature Suggestion',
];

interface FeedbackViewProps {
  onBackToShop?: () => void;
}

function getCreatedAtSeconds(ts: unknown): number {
  if (ts !== null && typeof ts === 'object' && Object.prototype.hasOwnProperty.call(ts, 'seconds')) {
    return Number((ts as { seconds?: unknown }).seconds) || 0;
  }
  return 0;
}

export function FeedbackView({ onBackToShop }: FeedbackViewProps) {
  const { authReady, firebaseUser, isAdmin, signInWithGoogle } = useMarketplaceAuth();
  const [topic, setTopic] = useState<FeedbackTopic>('Shopping Experience');
  const [rating, setRating] = useState(5);
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [feedbackList, setFeedbackList] = useState<WebsiteFeedback[]>([]);
  const [loadingList, setLoadingList] = useState(false);

  const [verifiedOrders, setVerifiedOrders] = useState<OrderRecord[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState('');

  useEffect(() => {
    if (!authReady || !firebaseUser) {
      setFeedbackList([]);
      setVerifiedOrders([]);
      setSelectedOrderId('');
      return;
    }

    let active = true;

    const loadFeedbackAndPurchases = async () => {
      setLoadingList(true);
      setOrdersLoading(true);
      try {
        const feedbackQuery = isAdmin
          ? query(collection(db, 'feedback'), orderBy('createdAt', 'desc'), limit(40))
          : query(
              collection(db, 'feedback'),
              where('authorId', '==', firebaseUser.uid),
              limit(20)
            );

        const ordersQuery = query(
          collection(db, 'orders'),
          where('buyerId', '==', firebaseUser.uid),
          limit(25)
        );

        const [feedbackSnap, ordersSnap] = await Promise.all([
          getDocs(feedbackQuery),
          getDocs(ordersQuery),
        ]);

        if (!active) return;

        const rows = feedbackSnap.docs.map((d) => ({
          ...(d.data() as Omit<WebsiteFeedback, 'id'>),
          id: d.id,
        }));
        rows.sort((a, b) => getCreatedAtSeconds(b.createdAt) - getCreatedAtSeconds(a.createdAt));
        setFeedbackList(rows);

        const qualifyingOrders = ordersSnap.docs
          .map((d) => ({
            ...(d.data() as Omit<OrderRecord, 'id'>),
            id: d.id,
          }))
          .filter((order) => order.status !== 'cancelled' && order.items.length > 0);
        qualifyingOrders.sort(
          (a, b) => getCreatedAtSeconds(b.createdAt) - getCreatedAtSeconds(a.createdAt)
        );
        setVerifiedOrders(qualifyingOrders);
        setSelectedOrderId((prev) =>
          qualifyingOrders.some((o) => o.id === prev) ? prev : qualifyingOrders[0]?.id || ''
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, 'feedback');
      } finally {
        if (active) {
          setLoadingList(false);
          setOrdersLoading(false);
        }
      }
    };

    void loadFeedbackAndPurchases();
    return () => {
      active = false;
    };
  }, [authReady, firebaseUser, isAdmin]);

  const hasPurchased = verifiedOrders.length > 0;
  const activeOrderId = selectedOrderId || verifiedOrders[0]?.id || '';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) {
      await signInWithGoogle();
      return;
    }
    if (!hasPurchased || !activeOrderId) {
      setNotice('Only buyers who have purchased at least one item from the store can submit feedback.');
      return;
    }
    if (message.trim().length < 5) {
      setNotice('Please share at least 5 characters of feedback.');
      return;
    }

    setSubmitting(true);
    setNotice(null);
    try {
      const payload = {
        authorId: firebaseUser.uid,
        authorEmail: firebaseUser.email || 'member@gmail.com',
        authorName: firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Member',
        topic,
        rating,
        message: message.trim().slice(0, 1000),
        orderId: activeOrderId,
        status: 'new' as const,
        createdAt: serverTimestamp(),
      };
      const docRef = await addDoc(collection(db, 'feedback'), payload);
      setFeedbackList((prev) => [{ ...payload, id: docRef.id }, ...prev]);
      setMessage('');
      setRating(5);
      setNotice('Thank you—your verified buyer feedback has been received.');
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'feedback');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkReviewed = async (id: string) => {
    if (!isAdmin) return;
    const path = `feedback/${id}`;
    try {
      await updateDoc(doc(db, 'feedback', id), { status: 'reviewed' });
      setFeedbackList((prev) =>
        prev.map((item) => (item.id === id ? { ...item, status: 'reviewed' } : item))
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  };

  return (
    <section className="max-w-5xl mx-auto px-5 sm:px-6 py-12 space-y-10">
      <div className="pb-8 border-b border-white/10">
        <p className="text-xs tracking-[0.14em] uppercase text-[#86EFAC]">
          Verified Buyers Only · Store Feedback
        </p>
        <h1 className="mt-2 text-3xl md:text-4xl font-semibold text-[#F5F3EE]">
          Send Website Feedback
        </h1>
        <p className="mt-2 text-sm text-[#B8B5AE] max-w-xl">
          Feedback is reserved exclusively for customers who have purchased an item from our store.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-6 bg-[#121933] border border-white/10 rounded-3xl p-6 md:p-8 h-fit shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
          {!firebaseUser ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <Lock className="w-5 h-5 text-[#86EFAC]" />
                <h2 className="text-lg font-semibold text-[#F5F3EE]">Verified Buyer Sign-In</h2>
              </div>
              <p className="text-sm text-[#B8B5AE] leading-relaxed">
                Sign in with the Gmail account you used to place an order so we can verify your store purchase before submitting feedback.
              </p>
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                className="w-full py-3 px-5 min-h-[44px] bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] transition-colors cursor-pointer"
              >
                Sign in with Gmail
              </button>
            </div>
          ) : ordersLoading ? (
            <div className="py-6 space-y-2">
              <p className="text-sm font-medium text-[#F5F3EE]">Verifying your store purchases...</p>
              <p className="text-xs text-[#B8B5AE]">
                Checking your order history to confirm buyer eligibility.
              </p>
            </div>
          ) : !hasPurchased ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2.5">
                <Lock className="w-5 h-5 text-[#86EFAC]" />
                <h2 className="text-lg font-semibold text-[#F5F3EE]">Purchase Required for Feedback</h2>
              </div>
              <p className="text-sm text-[#D8D4CC] leading-relaxed">
                Only buyers who have purchased at least one item from our store can send feedback. We could not find an active order on this account yet.
              </p>
              <p className="text-xs text-[#B8B5AE] leading-relaxed">
                Once you complete an order in the Shop, this form will unlock automatically for your verified purchase.
              </p>
              {onBackToShop && (
                <button
                  type="button"
                  onClick={onBackToShop}
                  className="w-full py-3 px-5 min-h-[44px] inline-flex items-center justify-center gap-2 bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] transition-colors cursor-pointer"
                >
                  <ShoppingBag className="w-4 h-4" />
                  <span>Browse Store Items</span>
                </button>
              )}
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <MessageSquare className="w-5 h-5 text-[#86EFAC]" />
                  <h2 className="text-lg font-semibold text-[#F5F3EE]">Share Your Experience</h2>
                </div>
                <span className="text-[11px] font-medium text-[#86EFAC] inline-flex items-center gap-1 whitespace-nowrap">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Verified Buyer
                </span>
              </div>

              <div>
                <label htmlFor="feedback-order" className="block text-xs text-[#B8B5AE] mb-1.5">
                  Verified Purchase
                </label>
                {verifiedOrders.length === 1 ? (
                  <div className="px-3.5 py-2.5 text-xs text-[#F5F3EE] bg-[#0B1020] border border-white/15 rounded-xl flex items-center justify-between gap-2">
                    <span className="font-mono-data truncate">{verifiedOrders[0].id}</span>
                    <span className="text-[#B8B5AE] truncate">
                      {verifiedOrders[0].items.map((i) => i.title).join(', ')}
                    </span>
                  </div>
                ) : (
                  <select
                    id="feedback-order"
                    value={activeOrderId}
                    onChange={(e) => setSelectedOrderId(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm text-[#F5F3EE] bg-[#0B1020] border border-white/15 rounded-xl"
                  >
                    {verifiedOrders.map((order) => (
                      <option
                        key={order.id}
                        value={order.id}
                        className="bg-[#121933] text-[#F5F3EE]"
                      >
                        {order.id} · {order.items.map((i) => i.title).join(', ').slice(0, 48)}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label className="block text-xs text-[#B8B5AE] mb-1.5">Topic</label>
                <select
                  value={topic}
                  onChange={(e) => setTopic(e.target.value as FeedbackTopic)}
                  className="w-full px-3 py-2.5 text-sm text-[#F5F3EE] bg-[#0B1020] border border-white/15 rounded-xl"
                >
                  {FEEDBACK_TOPICS.map((t) => (
                    <option key={t} value={t} className="bg-[#121933] text-[#F5F3EE]">
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-[#B8B5AE] mb-1.5">Overall Rating</label>
                <div className="flex items-center gap-2">
                  {[1, 2, 3, 4, 5].map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setRating(val)}
                      className="p-1 cursor-pointer"
                      aria-label={`Rate ${val} out of 5`}
                    >
                      <Star
                        className={`w-5 h-5 ${
                          val <= rating ? 'fill-[#6EE7B7] text-[#6EE7B7]' : 'text-[#5A5D6E]'
                        }`}
                      />
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="site-feedback" className="block text-xs text-[#B8B5AE] mb-1.5">
                  Message
                </label>
                <textarea
                  id="site-feedback"
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Share feedback about your purchased item, delivery, or checkout experience..."
                  className="w-full px-3 py-2.5 text-sm text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#0B1020] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
                />
              </div>

              {notice && (
                <p className="text-xs text-[#86EFAC] flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{notice}</span>
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 px-5 min-h-[44px] bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.98] disabled:opacity-50 transition-all cursor-pointer"
              >
                {submitting ? 'Sending Feedback...' : 'Submit Verified Feedback'}
              </button>
            </form>
          )}
        </div>

        <div className="lg:col-span-6 space-y-4">
          <h2 className="text-xl font-semibold text-[#F5F3EE]">
            {isAdmin ? 'All Verified Customer Feedback' : 'Your Submitted Feedback'}
          </h2>

          {!firebaseUser ? (
            <div className="p-6 bg-[#121933] border border-white/10 rounded-2xl text-sm text-[#B8B5AE]">
              Sign in with your Google / Gmail account to view your submitted feedback history.
            </div>
          ) : loadingList ? (
            <p className="text-sm text-[#B8B5AE]">Loading feedback...</p>
          ) : feedbackList.length === 0 ? (
            <div className="p-6 bg-[#121933] border border-white/10 rounded-2xl text-sm text-[#B8B5AE]">
              No feedback submissions yet.
            </div>
          ) : (
            <div className="space-y-3">
              {feedbackList.map((fb) => (
                <div key={fb.id} className="bg-[#121933] border border-white/10 rounded-2xl p-5 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs text-[#B8B5AE]">
                    <span>
                      <strong className="text-[#F5F3EE]">{fb.topic}</strong> · {fb.authorName}
                      {fb.orderId && (
                        <>
                          {' '}
                          · <span className="font-mono-data text-[#86EFAC]">{fb.orderId}</span>
                        </>
                      )}
                    </span>
                    <span className="tabular-nums font-mono-data">{fb.rating}/5</span>
                  </div>
                  <p className="text-sm text-[#D8D4CC] leading-relaxed">{fb.message}</p>
                  <div className="pt-2 flex items-center justify-between text-xs">
                    <span className="text-[#86EFAC] font-medium">
                      {fb.status === 'reviewed' ? 'Reviewed by Team' : 'Submitted'}
                    </span>
                    {isAdmin && fb.status === 'new' && (
                      <button
                        type="button"
                        onClick={() => void handleMarkReviewed(fb.id)}
                        className="text-xs font-medium text-[#F5F3EE] hover:text-[#86EFAC] hover:underline cursor-pointer"
                      >
                        Mark Reviewed
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
