/**
 * AdminSidebar — Integrated into New Site Template
 * Uses app's store/auth.ts, lib/supabase.ts, store/property.ts, types/index.ts
 */


import React, { useState, useEffect, useMemo, memo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { format, fromUnixTime, addDays } from 'date-fns';
import { ChevronRight, ChevronDown, X, LogOut, ExternalLink, Check, CreditCard as Edit2, Clock, CreditCard, AlertCircle, XCircle, CheckCircle, MapPin, Eye, EyeOff, Mail, Phone, User, MessageSquare, Home } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../store/auth';
import { useProperty } from '../store/property';
import type { Profile, Booking, Property } from '../types';
import { duplicateSiteAfterPayment } from '../services/siteDuplicationService';
import { EmailNotificationService } from '../services/emailService';
import { describeInvokeError, errorMessage } from '../utils/bookingErrors';
import { SeoSection, type SocialLinks } from './SeoSection';
import { WifiGuestsPanel } from '../components/WifiGuestsPanel';
import { WalkthroughPanel } from '../features/walkthrough/WalkthroughPanel';
import { WALKTHROUGH_ENABLED } from '../features/walkthrough/config';

// ─────────────────────────────────────────────
// SECTION 1 — Extended Profile (app type + services fields)
// ─────────────────────────────────────────────

export type BookingStatus = 'pending' | 'approved' | 'denied' | 'cancelled';
export type PaymentStatus = 'unpaid' | 'pending' | 'authorized' | 'paid' | 'refunded' | 'failed' | 'canceled';

// ─────────────────────────────────────────────
// SECTION 2 — AuthProvider (no-op — app's auth already initialises)
// ─────────────────────────────────────────────

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // App's store/auth.ts AuthProvider handles initialisation — do nothing here
  return <>{children}</>;
}

// ─────────────────────────────────────────────
// SECTION 3 — Shared UI primitives
// ─────────────────────────────────────────────

function Loader() {
  return (
    <div className="flex items-center justify-center py-6">
      <div className="flex gap-1.5">
        {[0, 1, 2].map(i => (
          <div key={i} className="h-2 w-2 rounded-full bg-gray-400 animate-bounce" style={{ animationDelay: `${i * 0.15}s` }} />
        ))}
      </div>
    </div>
  );
}

function InlineLoader() {
  return (
    <div className="flex gap-1">
      {[0, 1, 2].map(i => (
        <div key={i} className="h-1.5 w-1.5 rounded-full bg-gray-400 animate-bounce" style={{ animationDelay: `${i * 0.15}s` }} />
      ))}
    </div>
  );
}

function StatusDot({ ok }: { ok: boolean }) {
  return ok
    ? <CheckCircle className="h-4 w-4 text-green-500 flex-shrink-0" />
    : <XCircle className="h-4 w-4 text-red-500 flex-shrink-0" />;
}

// ─────────────────────────────────────────────
// SECTION 4 — UserBookings sub-component
// ─────────────────────────────────────────────

interface UserBookingsProps {
  bookings: (Booking & { property: Property; user: Profile })[];
  onUpdateStatus?: (bookingId: string, status: 'approved' | 'denied', reason?: string) => Promise<void>;
  onRefund?: (bookingId: string) => Promise<void>;
  onCancelBooking?: (bookingId: string) => Promise<void>;
  // True for platform staff OR the account that owns this property — lets a non-admin
  // owner see guest details and approve/deny/refund bookings on their own property,
  // instead of being shown the "my own bookings as a guest" view.
  canManageProperty?: boolean;
}

const UserBookings = memo(function UserBookings({ bookings, onUpdateStatus, onRefund, onCancelBooking, canManageProperty: canManagePropertyProp }: UserBookingsProps) {
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [denialReason, setDenialReason] = useState('');
  const [_isAccessDenied, _setIsAccessDenied] = useState(false);
  const [showDenialModal, setShowDenialModal] = useState<string | null>(null);
  const [_adminProfile, setAdminProfile] = useState<Profile | null>(null);
  const [guestProfile, _setGuestProfile] = useState<Profile | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const [isRefunding, setIsRefunding] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState<string | null>(null);
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  // Staff admin OR the property's owner — both should see guest details and manage bookings.
  const canManage = isAdmin || !!canManagePropertyProp;

    const handleStatusUpdate = async (bookingId: string, status: 'approved' | 'denied', reason?: string) => {
    if (!onUpdateStatus) return;
    setIsUpdating(true);
    try { await onUpdateStatus(bookingId, status, reason); }
    catch (e) { console.error(e); }
    finally { setIsUpdating(false); }
  };

  const handleRefund = async (bookingId: string) => {
    if (!onRefund) return;
    if (!confirm('Are you sure you want to refund this booking? This action cannot be undone.')) return;
    setIsRefunding(bookingId);
    try { await onRefund(bookingId); alert('Refund processed successfully'); }
    catch { alert('Failed to process refund. Please try again.'); }
    finally { setIsRefunding(null); }
  };

  const handleCancelBooking = async (bookingId: string) => {
    if (!onCancelBooking) return;
    if (!confirm("Cancel this booking? This frees up the dates but does NOT process a refund -- you'll need to refund the guest yourself if needed.")) return;
    setIsCancelling(bookingId);
    try { await onCancelBooking(bookingId); }
    catch { alert('Failed to cancel booking. Please try again.'); }
    finally { setIsCancelling(null); }
  };

  const filteredBookings = useMemo(() => {
    if (statusFilter === 'all') return bookings;
    return bookings.filter(b => b.status === statusFilter);
  }, [bookings, statusFilter]);

  const statusBadge = (status: string) => {
    const cfg: Record<string, { icon: any; bg: string; text: string }> = {
      approved: { icon: Check, bg: 'bg-green-100', text: 'text-green-800' },
      denied: { icon: X, bg: 'bg-red-100', text: 'text-red-800' },
      cancelled: { icon: X, bg: 'bg-gray-100', text: 'text-gray-800' },
      pending: { icon: Clock, bg: 'bg-yellow-100', text: 'text-yellow-800' },
    };
    const { icon: Icon, bg, text } = cfg[status] || cfg.pending;
    return <span className={`inline-flex items-center px-3 py-1.5 rounded-full text-sm font-medium ${bg} ${text}`}><Icon className="w-4 h-4 mr-1.5" />{status.charAt(0).toUpperCase() + status.slice(1)}</span>;
  };

  const paymentBadge = (ps: PaymentStatus) => {
    const cfg: Record<string, { icon: any; bg: string; text: string; label: string }> = {
      paid: { icon: Check, bg: 'bg-green-100', text: 'text-green-800', label: 'Paid' },
      pending: { icon: Clock, bg: 'bg-yellow-100', text: 'text-yellow-800', label: 'Payment Pending' },
      // David 2026-10-18: card authorized/held under the auth-hold flow --
      // not charged yet, awaiting the host's approve/deny decision.
      authorized: { icon: Clock, bg: 'bg-yellow-100', text: 'text-yellow-800', label: 'Card Held' },
      unpaid: { icon: AlertCircle, bg: 'bg-gray-100', text: 'text-gray-800', label: 'Unpaid' },
      refunded: { icon: CreditCard, bg: 'bg-blue-100', text: 'text-blue-800', label: 'Refunded' },
      failed: { icon: X, bg: 'bg-red-100', text: 'text-red-800', label: 'Payment Failed' },
      canceled: { icon: X, bg: 'bg-gray-100', text: 'text-gray-800', label: 'Hold Released' },
    };
    const { icon: Icon, bg, text, label } = cfg[ps] || cfg.unpaid;
    return <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium ${bg} ${text}`}><Icon className="w-3.5 h-3.5 mr-1" />{label}</span>;
  };

  if (!bookings.length) return <div className="text-center py-12"><p className="body-on-light">No bookings found.</p></div>;

  return (
    <div className="space-y-6">
      <div className="flex justify-center pt-6">
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="w-48 text-base border-gray-300 rounded-md shadow-sm bookings-filter-select">
          <option value="all">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="approved">Approved</option>
          <option value="denied">Denied</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>
      <div className="divide-y divide-gray-200">
        {filteredBookings.map(booking => (
          <div key={booking.id} className="py-4">
            <div className="flex justify-center items-center gap-2 mb-4 flex-wrap">
              {statusBadge(booking.status)}
              {paymentBadge(booking.payment_status)}
            </div>
            {canManage ? (
              <div className="space-y-2">
                <div className="flex items-center"><User className="h-4 w-4 text-gray-400 mr-2 flex-shrink-0" /><span className="font-medium booking-guest-contact">{booking.user?.full_name || 'Unknown User'}</span></div>
                <div className="flex items-center body-on-light booking-guest-contact"><Mail className="h-4 w-4 text-gray-400 mr-2 flex-shrink-0" />{booking.user?.email || 'No email'}</div>
                <div className="flex items-center body-on-light booking-guest-contact"><Phone className="h-4 w-4 text-gray-400 mr-2 flex-shrink-0" />{booking.user?.phone_number || 'No phone'}</div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center"><User className="h-4 w-4 text-gray-400 mr-2" /><span className="font-medium">{user?.full_name || user?.email || 'My Account'}</span></div>
                <div className="flex items-center body-on-light"><Mail className="h-4 w-4 text-gray-400 mr-2" />{user?.email || ''}</div>
                <div className="flex items-center body-on-light"><Phone className="h-4 w-4 text-gray-400 mr-2" />{guestProfile?.phone_number || user?.phone_number || ''}</div>
                {booking.property && <div className="flex items-center body-on-light"><Home className="h-4 w-4 text-gray-400 mr-2" />{booking.property?.title || 'Property'}</div>}
              </div>
            )}
            <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
              <div><dt className="font-medium text-gray-500">Check-in</dt><dd className="mt-1 text-gray-900">{format(new Date(booking.start_date), 'MMM d, yyyy')}<div className="text-xs text-gray-500">3:00 PM</div></dd></div>
              <div><dt className="font-medium text-gray-500">Check-out</dt><dd className="mt-1 text-gray-900">{format(addDays(new Date(booking.end_date), 1), 'MMM d, yyyy')}<div className="text-xs text-gray-500">11:00 AM</div></dd></div>
              <div><dt className="font-medium text-gray-500">Total</dt><dd className="mt-1 text-gray-900">${booking.total_price}<span className="text-gray-500 text-xs ml-1">({booking.guest_count} {booking.guest_count === 1 ? 'guest' : 'guests'})</span></dd></div>
              <div><dt className="font-medium text-gray-500">Amount Paid</dt><dd className="mt-1 text-gray-900">{booking.amount_paid ? `$${(booking.amount_paid / 100).toFixed(2)}` : '—'}</dd></div>
            </div>
            {booking.special_requests && (
              <div className="mt-4"><dt className="text-sm font-medium text-gray-500 flex items-center"><MessageSquare className="h-4 w-4 mr-1" />Special Requests</dt><dd className="mt-1 text-sm text-gray-900">{booking.special_requests}</dd></div>
            )}
            {canManage && booking.status === 'pending' && booking.payment_status !== 'authorized' && (
              // David/Claude 2026-10-29: a booking row is created the instant a
              // guest clicks "Book Now", before they've even seen the Stripe
              // card form -- so an abandoned checkout (popup opened, no card
              // ever entered) used to show up here identically to a real
              // pending-approval request with an actual card hold. Approve/Deny
              // only make sense once payment_status reaches 'authorized' (the
              // guest actually submitted a card and Stripe placed the hold) --
              // capture-booking-payment already refuses to capture anything
              // before that, so this was always a dead-end click, just a
              // confusing one. Below 'authorized', there's nothing to decide
              // yet, so no action buttons -- just a note of what's actually
              // happening.
              <div className="mt-4 flex justify-center">
                <p className="text-xs text-gray-500 italic">
                  Waiting on the guest to complete payment -- nothing to approve yet.
                  {booking.payment_status === 'unpaid' && ' (This checkout may have been abandoned.)'}
                </p>
              </div>
            )}
            {canManage && booking.status === 'pending' && booking.payment_status === 'authorized' && (
              <div className="mt-4">
                {/* David 2026-10-19: Deny used to open a fixed inset-0 modal --
                    this sidebar panel slides in/out with a CSS transform,
                    and a transform on an ancestor makes it the containing
                    block for any position:fixed descendant, so the "modal"
                    was being boxed into the sidebar's own width/position
                    instead of covering the screen -- it looked lost and
                    half cut off, exactly what David reported. Replaced with
                    an inline reveal right under the buttons instead: no
                    fixed positioning at all, so there's no containing-block
                    to fight, and it scrolls naturally with the rest of the
                    long sidebar instead of needing to float above it. */}
                {showDenialModal === booking.id ? (
                  <div className="rounded-md border border-red-200 bg-red-50 p-2 space-y-1.5">
                    {/* David 2026-10-19: dropped the separate label -- the
                        placeholder now carries "Reason for denial?" directly,
                        and David asked to keep this a small unit (less
                        padding/spacing all round) rather than a labeled block.
                        Was reusing the shared .edit-textarea class (meant for
                        the dark-overlay property-intro editors elsewhere in
                        this file) -- it forced color:#fff, invisible against
                        this box's light red background -- dropped that for a
                        plain light-themed input with its own scoped override
                        (.denial-reason-input in index.css) since a bare
                        input[type="text"] selector elsewhere also fights for
                        this element's color. Single-line <input>, not a
                        <textarea>, per David's earlier ask for something that
                        reads as "give a short reason" rather than inviting a
                        long one. */}
                    <input
                      type="text"
                      autoFocus
                      className="denial-reason-input block w-full rounded-md border border-gray-300 shadow-sm text-sm px-2 py-1"
                      placeholder="Reason for denial?"
                      value={denialReason}
                      onChange={e => setDenialReason(e.target.value)}
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        disabled={isUpdating}
                        className="inline-flex items-center px-2 py-1 rounded-md border border-gray-300 bg-white text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                        onClick={() => { setShowDenialModal(null); setDenialReason(''); }}
                      >
                        Cancel
                      </button>
                      <button
                        disabled={isUpdating}
                        className="inline-flex items-center px-2 py-1 rounded-md bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-50"
                        onClick={() => { handleStatusUpdate(booking.id, 'denied', denialReason); setShowDenialModal(null); setDenialReason(''); }}
                      >
                        {isUpdating ? 'Updating...' : 'Confirm Denial'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex justify-center space-x-3">
                    <button onClick={() => handleStatusUpdate(booking.id, 'approved')} disabled={isUpdating} className="inline-flex items-center px-4 py-2 rounded-md text-sm font-medium text-white bg-green-600 hover:bg-green-700 disabled:opacity-50"><Check className="h-4 w-4 mr-1" />{isUpdating ? 'Updating...' : 'Approve'}</button>
                    <button onClick={() => setShowDenialModal(booking.id)} disabled={isUpdating} className="inline-flex items-center px-4 py-2 rounded-md text-sm font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-50"><X className="h-4 w-4 mr-1" />Deny</button>
                  </div>
                )}
              </div>
            )}
            {/* David 2026-12-20: "You can have a refund button but only the admin
                gets that button." canManage also includes a property owner managing
                their own listing -- refunds (money movement) are restricted to the
                real platform admin; cancelling (below) stays available to hosts too. */}
            {isAdmin && booking.status === 'denied' && booking.payment_status === 'paid' && (
              <div className="mt-4 flex justify-center">
                <button onClick={() => handleRefund(booking.id)} disabled={isRefunding === booking.id} className="inline-flex items-center px-4 py-2 rounded-md text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50"><CreditCard className="h-4 w-4 mr-1" />{isRefunding === booking.id ? 'Processing...' : 'Process Refund'}</button>
              </div>
            )}
            {/* David/Claude 2026-12-20: cancelling an approved booking must NOT
                trigger a refund -- hosts handle refunds themselves. Just frees
                the dates (status -> 'cancelled'), never touches Stripe. Same
                red/X styling as the existing Deny button. */}
            {canManage && booking.status === 'approved' && (
              <div className="mt-4 flex justify-center">
                <button onClick={() => handleCancelBooking(booking.id)} disabled={isCancelling === booking.id} className="inline-flex items-center px-4 py-2 rounded-md text-sm font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-50"><X className="h-4 w-4 mr-1" />{isCancelling === booking.id ? 'Cancelling...' : 'Cancel Booking'}</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
});

// ─────────────────────────────────────────────

// SECTION 5 — Section sub-components
// ─────────────────────────────────────────────

interface StripeConnectData {
  account_id: string;
  charges_enabled: boolean;
  payouts_enabled: boolean;
  details_submitted: boolean;
  business_name: string;
  email: string;
  available_balance: number;
  pending_balance: number;
  currency: string;
  country?: string;
  bank_account?: { bank_name: string; last4: string; account_holder_name: string } | null;
}

// David/Claude 2026-10-24: hosts can now onboard as US or UK (Stripe's
// cross-border payouts supports any US/UK/EEA/Canada/Switzerland pairing
// between platform and connected account -- see stripe-connect/index.ts).
// Keyed by the Stripe account `country` code; extend alongside
// SUPPORTED_ACCOUNT_COUNTRIES on the backend as more regions are added.
const PAYOUT_COUNTRIES: { code: string; label: string; flag: string }[] = [
  { code: 'US', label: 'United States', flag: '🇺🇸' },
  { code: 'GB', label: 'United Kingdom', flag: '🇬🇧' },
];

interface SubscriptionData {
  id: string;
  status: string;
  plan: string;
  amount: number;
  interval: string;
  current_period_end: number | null;
  cancel_at_period_end: boolean;
}

// David 2026-09-22: this crashed the whole Subscription section (App ErrorBoundary, blank
// page) when current_period_end came back as something fromUnixTime() couldn't handle --
// see the matching fix + comment in supabase/functions/stripe-subscription/index.ts, which
// stops that from happening from this specific endpoint. This is the second layer: however
// current_period_end got here, a bad value should show '–' instead of taking the whole
// sidebar down with it.
function formatPeriodEnd(currentPeriodEnd: number | null): string {
  if (!currentPeriodEnd) return '–';
  try {
    const date = fromUnixTime(currentPeriodEnd);
    if (isNaN(date.getTime())) return '–';
    return format(date, 'MMM d, yyyy');
  } catch {
    return '–';
  }
}

function googleMapsUrl(address: string, lat: string, lng: string): string {
  if (lat && lng) return `https://www.google.com/maps?q=${lat},${lng}`;
  if (address) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
  return '';
}

function PropertySection({ imageCount, isEditing, fields, onChange }: {
  property: Property | null;
  imageCount: number;
  isEditing: boolean;
  fields: { title: string; property_headline: string; property_intro: string; address: string; latitude: string; longitude: string; location_type: 'address' | 'coordinates'; bedrooms: string; beds: string; baths: string; max_guests: string };
  onChange: React.Dispatch<React.SetStateAction<{ title: string; property_headline: string; property_intro: string; address: string; latitude: string; longitude: string; location_type: 'address' | 'coordinates'; bedrooms: string; beds: string; baths: string; max_guests: string }>>;
}) {
  const mapsUrl = googleMapsUrl(fields.address, fields.latitude, fields.longitude);
  // David 2026-10-23: location radios now drive which input shows beneath
  // them (was: Address input always shown, radios + lat/long below it,
  // regardless of which method was actually selected).
  const usingCoordinates = fields.location_type === 'coordinates';
  return (
    <div>
      <div className="sb-field-row">
        <h4 className="sb-h4-grey">Property headline</h4>
        {isEditing
          ? <input type="text" value={fields.property_headline} onChange={e => onChange(p => ({ ...p, property_headline: e.target.value }))} className="sb-input" placeholder="e.g. Luxury Beachfront Villa with Ocean Views" />
          : <p className="sb-field-value" style={{ whiteSpace: 'pre-wrap' }}>{fields.property_headline || '—'}</p>}
      </div>
      <div className="sb-field-row">
        <h4 className="sb-h4-grey">Hero teaser</h4>
        {isEditing
          ? <textarea value={fields.property_intro} onChange={e => onChange(p => ({ ...p, property_intro: e.target.value }))} className="sb-input" rows={3} placeholder="Short intro text shown under the hero image..." />
          // Truncate to 3 lines in view mode -- full text is only in edit mode.
          : <p className="sb-field-value" style={{ whiteSpace: 'pre-wrap', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden', textOverflow: 'ellipsis' }}>{fields.property_intro || '—'}</p>}
      </div>
      {isEditing ? (
        <>
          <div className="sb-field-row">
            <h4 className="sb-h4-grey">Location method</h4>
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="radio" value="address" checked={fields.location_type === 'address'} onChange={() => onChange(p => ({ ...p, location_type: 'address' }))} className="sb-radio" />
                <span className="text-xs text-gray-600">Address</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="radio" value="coordinates" checked={fields.location_type === 'coordinates'} onChange={() => onChange(p => ({ ...p, location_type: 'coordinates' }))} className="sb-radio" />
                <span className="text-xs text-gray-600">Coordinates</span>
              </label>
            </div>
          </div>
          {usingCoordinates ? (
            <>
              <div className="sb-field-row">
                <h4 className="sb-h4-grey">Latitude</h4>
                <input type="text" value={fields.latitude} onChange={e => onChange(p => ({ ...p, latitude: e.target.value }))} className="sb-input" />
              </div>
              <div className="sb-field-row">
                <h4 className="sb-h4-grey">Longitude</h4>
                <input type="text" value={fields.longitude} onChange={e => onChange(p => ({ ...p, longitude: e.target.value }))} className="sb-input" />
              </div>
            </>
          ) : (
            <div className="sb-field-row">
              <h4 className="sb-h4-grey">Address</h4>
              <input type="text" value={fields.address} onChange={e => onChange(p => ({ ...p, address: e.target.value }))} className="sb-input" placeholder="In your own words -- we'll verify it on Google Maps below" />
            </div>
          )}
          {mapsUrl && (
            <div className="sb-field-row" style={{ borderBottom: 'none' }}>
              <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="sb-change-pw-btn" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <MapPin className="h-3.5 w-3.5" />Verify on Google Maps<ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}
        </>
      ) : usingCoordinates && (fields.latitude || fields.longitude) ? (
        <div className="sb-field-row">
          <h4 className="sb-h4-grey">Coordinates</h4>
          <div className="flex items-center justify-between">
            <p className="sb-mono">{fields.latitude ? parseFloat(fields.latitude).toFixed(5) : '—'}, {fields.longitude ? parseFloat(fields.longitude).toFixed(5) : '—'}</p>
            {mapsUrl && <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="sb-change-pw-btn" style={{ display: 'flex', alignItems: 'center', gap: 4 }}><MapPin className="h-3.5 w-3.5" />Maps</a>}
          </div>
        </div>
      ) : (
        <div className="sb-field-row">
          <h4 className="sb-h4-grey">Address</h4>
          <p className="sb-field-value">{fields.address || '—'}</p>
        </div>
      )}
      {!isEditing && !usingCoordinates && fields.address && mapsUrl && (
        <div className="sb-field-row" style={{ borderBottom: 'none' }}>
          <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="sb-change-pw-btn" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <MapPin className="h-4 w-4" />Open in Google Maps<ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}
      <div className="sb-field-row" style={{ borderBottom: 'none', flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
        <h4 className="sb-h4-grey">Property stats</h4>
        {/* David 2026-10-23: dropped the pill/icon styling here -- "work on
            the page but not in the sidebar" -- kept the row layout
            (.sb-stats-grid is flex-row now, see index.css) and enlarged the
            digits since the icons no longer carry the meaning. */}
        <div className="sb-stats-grid">
          <span className="sb-stat-pill" title="Uploaded photos">
            <span className="sb-stat-pill-value">{imageCount}</span>
            <span className="sb-stat-pill-label">Photos</span>
          </span>
          <span className="sb-stat-pill" title="Bedrooms">
            {isEditing
              ? <input type="number" min="0" value={fields.bedrooms} onChange={e => onChange(p => ({ ...p, bedrooms: e.target.value }))} className="sb-stat-pill-input" />
              : <span className="sb-stat-pill-value">{fields.bedrooms || 0}</span>}
            <span className="sb-stat-pill-label">Bedrooms</span>
          </span>
          <span className="sb-stat-pill" title="Beds">
            {isEditing
              ? <input type="number" min="0" value={fields.beds} onChange={e => onChange(p => ({ ...p, beds: e.target.value }))} className="sb-stat-pill-input" />
              : <span className="sb-stat-pill-value">{fields.beds || 0}</span>}
            <span className="sb-stat-pill-label">Beds</span>
          </span>
          <span className="sb-stat-pill" title="Baths">
            {isEditing
              ? <input type="number" min="0" step="0.5" value={fields.baths} onChange={e => onChange(p => ({ ...p, baths: e.target.value }))} className="sb-stat-pill-input" />
              : <span className="sb-stat-pill-value">{fields.baths || 0}</span>}
            <span className="sb-stat-pill-label">Baths</span>
          </span>
          <span className="sb-stat-pill" title="Max guests">
            {isEditing
              ? <input type="number" min="1" value={fields.max_guests} onChange={e => onChange(p => ({ ...p, max_guests: e.target.value }))} className="sb-stat-pill-input" />
              : <span className="sb-stat-pill-value">{fields.max_guests || 0}</span>}
            <span className="sb-stat-pill-label">Guests</span>
          </span>
        </div>
      </div>
    </div>
  );
}

// David/Claude 2026-10-25: "Management" section -- pricing + cleaner contact,
// requested as a new sidebar section sitting right under Property.
type ManagementFields = {
  price_per_night: string; weekend_price: string; cleaning_fee: string;
  cleaner_email: string; cleaner_auto_notify: boolean;
  min_stay_nights: string; turnover_buffer: boolean;
};

function ManagementSection({ isEditing, fields, onChange, effectivePlan }: {
  isEditing: boolean;
  fields: ManagementFields;
  onChange: React.Dispatch<React.SetStateAction<ManagementFields>>;
  effectivePlan?: string;
}) {
  // Same Growth/Spotlight gate WebsiteSection uses for custom domains --
  // "AI agent" access is a Tier 2 (Growth) feature too.
  const hasTier2 = effectivePlan === 'growth' || effectivePlan === 'spotlight';
  return (
    <div>
      <div className="sb-field-row">
        <h4 className="sb-h4-grey">Price per night</h4>
        {isEditing
          ? <input type="number" min="0" step="0.01" value={fields.price_per_night} onChange={e => onChange(p => ({ ...p, price_per_night: e.target.value }))} className="sb-input" placeholder="e.g. 150" />
          : <p className="sb-field-value">{fields.price_per_night ? `$${fields.price_per_night}` : '—'}</p>}
      </div>
      <div className="sb-field-row">
        <h4 className="sb-h4-grey">Weekend price</h4>
        {isEditing
          ? <input type="number" min="0" step="0.01" value={fields.weekend_price} onChange={e => onChange(p => ({ ...p, weekend_price: e.target.value }))} className="sb-input" placeholder="Same as price per night" />
          : <p className="sb-field-value">{fields.weekend_price ? `$${fields.weekend_price}` : '—'}</p>}
      </div>
      <div className="sb-field-row">
        <h4 className="sb-h4-grey">Cleaning fee</h4>
        {isEditing
          ? <input type="number" min="0" step="0.01" value={fields.cleaning_fee} onChange={e => onChange(p => ({ ...p, cleaning_fee: e.target.value }))} className="sb-input" placeholder="e.g. 60" />
          : <p className="sb-field-value">{fields.cleaning_fee ? `$${fields.cleaning_fee}` : '—'}</p>}
      </div>
      {/* David/Claude 2026-12-26: stay rules -- minimum nights + a held cleaning day. */}
      <div className="sb-field-row">
        <h4 className="sb-h4-grey">Minimum stay (nights)</h4>
        {isEditing
          ? <input type="number" min="1" step="1" value={fields.min_stay_nights} onChange={e => onChange(p => ({ ...p, min_stay_nights: e.target.value }))} className="sb-input" placeholder="1" />
          : <p className="sb-field-value">{fields.min_stay_nights || '1'}</p>}
      </div>
      <div className="sb-toggle-row">
        <div className="seo-toggle-flex1">
          <p className="seo-toggle-label-sm">Leave a day after each stay for cleaning</p>
        </div>
        <div
          onClick={() => isEditing && onChange(p => ({ ...p, turnover_buffer: !p.turnover_buffer }))}
          className={`seo-toggle-track${fields.turnover_buffer ? ' on' : ''}`}
          style={!isEditing ? { opacity: 0.6, cursor: 'default' } : undefined}
        >
          <div className={`seo-toggle-thumb${fields.turnover_buffer ? ' on' : ''}`} />
        </div>
      </div>
      {fields.turnover_buffer && (
        <p style={{ fontSize: '0.7rem', color: '#9ca3af', marginTop: -4, marginBottom: 12 }}>
          The day after a guest checks out can't be booked as a check-in, so your cleaner has a full day.
        </p>
      )}
      <div className="sb-field-row">
        <h4 className="sb-h4-grey">Cleaner email</h4>
        {isEditing
          ? <input type="email" value={fields.cleaner_email} onChange={e => onChange(p => ({ ...p, cleaner_email: e.target.value }))} className="sb-input" placeholder="cleaner@example.com" />
          : <p className="sb-field-value">{fields.cleaner_email || '—'}</p>}
      </div>
      <div className="sb-toggle-row">
        <div className="seo-toggle-flex1">
          <p className="seo-toggle-label-sm">Send auto notifications to cleaner</p>
        </div>
        <div
          onClick={() => isEditing && onChange(p => ({ ...p, cleaner_auto_notify: !p.cleaner_auto_notify }))}
          className={`seo-toggle-track${fields.cleaner_auto_notify ? ' on' : ''}`}
          style={!isEditing ? { opacity: 0.6, cursor: 'default' } : undefined}
        >
          <div className={`seo-toggle-thumb${fields.cleaner_auto_notify ? ' on' : ''}`} />
        </div>
      </div>
      {fields.cleaner_auto_notify && (
        <p style={{ fontSize: '0.7rem', color: '#9ca3af', marginTop: -4, marginBottom: 12 }}>
          Sends a check-in/check-out reminder with the dates and guest count to the cleaner email above whenever a booking is confirmed.
        </p>
      )}

      {/* AI Secret Key -- "is this something we can wire up later" -- placeholder
          only for now, same disabled-button treatment as WebsiteSection's
          Growth upgrade prompt. */}
      <div className="sb-field-row" style={{ borderBottom: 'none', flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
        <h4 className="sb-h4-grey">AI Secret Key</h4>
        <p style={{ fontSize: '0.75rem', color: '#6b7280' }}>Let an AI agent run bookings, pricing and cleaner coordination for this property on your behalf.</p>
        <button
          type="button"
          disabled
          title="Not wired up yet"
          style={{ fontSize: '0.85rem', fontWeight: 600, color: '#9ca3af', background: '#f3f4f6', border: '1px solid #e5e7eb', borderRadius: 8, padding: '8px 14px', cursor: 'not-allowed' }}
        >
          {hasTier2 ? 'Tier 2 — Coming Soon' : 'Tier 2'}
        </button>
      </div>
    </div>
  );
}

// David/Claude 2026-10-25: "Promotion section ... closed for tier two
// subscription at the minute but users will be able to see that we are
// planning stuff." Visible, non-functional teaser -- no fields/state needed.
function PromotionSection({ effectivePlan }: { effectivePlan?: string }) {
  const hasTier2 = effectivePlan === 'growth' || effectivePlan === 'spotlight';
  return (
    <div style={{ paddingTop: 4, paddingBottom: 8 }}>
      {/* David 2026-12-13: WiFi guest capture moved back to its own "WiFi"
          nav tab -- it needs the sidebar's flat field-row design system
          applied directly (see WifiGuestsPanel.tsx), not nested a level
          deep inside another section. */}
      <p style={{ fontSize: '0.8rem', color: '#6b7280', marginBottom: 12 }}>
        Run discounts, last-minute deals and seasonal offers directly from your site. We're building this out now.
      </p>
      <div style={{ position: 'relative', border: '1px dashed #e5e7eb', borderRadius: 10, padding: 16, background: '#fafafa' }}>
        <div style={{ filter: 'blur(3px)', opacity: 0.6, pointerEvents: 'none', userSelect: 'none' }}>
          <div className="sb-field-row">
            <h4 className="sb-h4-grey">Promo code</h4>
            <p className="sb-field-value">SUMMER10</p>
          </div>
          <div className="sb-field-row" style={{ borderBottom: 'none' }}>
            <h4 className="sb-h4-grey">Discount</h4>
            <p className="sb-field-value">10% off, 3+ nights</p>
          </div>
        </div>
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <button
            type="button"
            disabled
            title="Not wired up yet"
            style={{ fontSize: '0.85rem', fontWeight: 600, color: '#9ca3af', background: '#f3f4f6', border: '1px solid #e5e7eb', borderRadius: 8, padding: '8px 14px', cursor: 'not-allowed' }}
          >
            {hasTier2 ? 'Tier 2 — Coming Soon' : 'Unlocks on Tier 2'}
          </button>
        </div>
      </div>
    </div>
  );
}

function WebsiteSection({ siteUrl, websiteName, propertySlug, propertyId, effectivePlan, customDomain, customDomainStatus, customDomainError }: {
  serverIp?: string | null;
  siteUrl?: string | null;
  websiteName?: string;
  propertySlug?: string;
  propertyId?: string;
  effectivePlan?: string;
  customDomain?: string | null;
  customDomainStatus?: string | null;
  customDomainError?: string | null;
}) {
  // Resolve property slug: prop > sessionStorage > websiteName
  const slug = propertySlug || sessionStorage.getItem('popup_website_name') || '';
  void slug; // kept for future use; the "Website hosting" row that read it was removed (David 2026-10-23)

  // Resolve current website URL: siteUrl prop > sessionStorage popup_site_url > window.location.origin (dev)
  const popupSiteUrl = sessionStorage.getItem('popup_site_url');
  const currentUrl = siteUrl || popupSiteUrl || (typeof window !== 'undefined' ? window.location.origin : null);

  // Domain search URL -- David/Claude 2026-12-12: was built from
  // liveWebsiteName/websiteName, which can be a full human-readable title
  // (or, for older properties, a raw "@handle" string) rather than a clean
  // domain-shaped name. propertySlug is already a clean, URL-safe slug for
  // every property, so it's the reliable source for "search Hostinger for
  // this site's name" -- falls back to the old sessionStorage-based guess
  // only if a slug genuinely isn't available yet.
  const liveWebsiteName = sessionStorage.getItem('popup_website_name') || websiteName || '';
  const domainBase = (propertySlug || liveWebsiteName.replace(/^@+/, '')).trim();
  const domainName = domainBase ? domainBase + '.com' : '';
  // David 2026-12-12 (round 3): "the hostinger link is still broken" --
  // verified live: /domain-search now 404s outright. Hostinger renamed the
  // path to /domain-name-search, which redirects straight to a results
  // page with the search already executed (confirmed live for
  // surfhousebaja.com -- shows "already taken" + alternative TLDs).
  const domainSearchUrl = domainName
    ? `https://www.hostinger.com/domain-name-search?domain=${encodeURIComponent(domainName)}`
    : 'https://www.hostinger.com/domain-name-search';

  // David 2026-10-23: custom domains are a Growth/Spotlight feature, not
  // just "any paid plan" -- a Starter subscriber is still on the "first
  // tier" and should see why to upgrade, not the live Hostinger link.
  const hasCustomDomainAccess = effectivePlan === 'growth' || effectivePlan === 'spotlight';
  // David 2026-10-23: dropped the explanatory paragraph -- "just have the
  // buttons" -- and the DNS row below is now hidden entirely rather than
  // showing this same button a second time until there's actually a
  // Growth/Spotlight subscription to show DNS instructions for.
  const upgradeButton = (
    <button
      type="button"
      disabled
      title="Plan upgrades aren't wired up yet"
      style={{ fontSize: '0.85rem', fontWeight: 600, color: '#9ca3af', background: '#f3f4f6', border: '1px solid #e5e7eb', borderRadius: 8, padding: '8px 14px', cursor: 'not-allowed' }}
    >
      Upgrade to Growth
    </button>
  );

  // David/Claude 2026-12-12: connect-domain flow. Lets an admin point their
  // own domain (e.g. surfhousebaja.com) at this property's site entirely
  // from here -- see manage-custom-domain edge function for what actually
  // happens (a Cloudflare zone + DNS records get created, and a generic
  // router on the shared Hostinger origin maps the domain to this property
  // by looking it up, no further server-side setup per domain ever again).
  const [domainInput, setDomainInput] = useState('');
  const [domainState, setDomainState] = useState<{
    status: string | null;
    name_servers?: string[];
    error?: string | null;
  } | null>(customDomain ? { status: customDomainStatus || null, error: customDomainError || null } : { status: null });
  const [domainLoading, setDomainLoading] = useState(false);
  const [domainActionError, setDomainActionError] = useState<string | null>(null);
  const [connectedDomain, setConnectedDomain] = useState<string | null>(customDomain || null);
  // David/Claude 2026-12-12 (round 5): "the check status button doesn't
  // give you any feedback so you think it is broken" -- checkDomainStatus
  // ran silently (no loading state, no confirmation of what it found), so
  // pressing it when the status genuinely hadn't changed yet looked
  // identical to it doing nothing at all. These two give it a visible
  // in-flight state and a short-lived result message.
  const [domainChecking, setDomainChecking] = useState(false);
  const [domainCheckMessage, setDomainCheckMessage] = useState<string | null>(null);

  const callDomainFn = async (action: 'connect' | 'status' | 'disconnect', extra: Record<string, unknown> = {}) => {
    if (!propertyId) throw new Error('No property loaded yet');
    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
    // The function only lets the property's owner act, so send their session token.
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error('Please sign in again');
    const res = await fetch(`${supabaseUrl}/functions/v1/manage-custom-domain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ action, property_id: propertyId, ...extra }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Something went wrong');
    return data;
  };

  const checkDomainStatus = async (opts: { manual?: boolean } = {}) => {
    const manual = opts.manual ?? false;
    if (manual) {
      setDomainChecking(true);
      setDomainCheckMessage(null);
    }
    try {
      const data = await callDomainFn('status');
      setDomainState(data);
      if (manual) {
        setDomainCheckMessage(
          data.status === 'active'
            ? 'Now live!'
            : data.status === 'error'
            ? (data.error || 'Something went wrong.')
            : 'Still waiting on DNS — checked just now.'
        );
      }
    } catch (err: any) {
      // Background (non-manual) checks fail quietly -- keep whatever we
      // last knew. A manual press surfaces it instead, since that's the
      // whole point of pressing the button.
      if (manual) setDomainCheckMessage(err.message || "Couldn't check status right now.");
    } finally {
      if (manual) setDomainChecking(false);
    }
  };

  // Pick up a live status (and the nameservers, which aren't stored in the
  // DB) whenever a connected domain for a different property scrolls into
  // view -- the state above only seeds the first paint.
  useEffect(() => {
    if (propertyId && customDomain) {
      checkDomainStatus();
    } else {
      setDomainState({ status: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propertyId, customDomain]);

  const handleConnectDomain = async () => {
    setDomainActionError(null);
    if (!domainInput.trim()) {
      setDomainActionError('Enter a domain first, e.g. yourdomain.com');
      return;
    }
    setDomainLoading(true);
    try {
      const data = await callDomainFn('connect', { domain: domainInput.trim() });
      setDomainState(data);
      setConnectedDomain(data.domain || domainInput.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, ''));
      setDomainInput('');
    } catch (err: any) {
      setDomainActionError(err.message || 'Could not connect that domain');
    } finally {
      setDomainLoading(false);
    }
  };

  const handleDisconnectDomain = async () => {
    if (!window.confirm('Disconnect this domain? Visitors will need to use your sidebooker.com link until you reconnect it.')) return;
    setDomainLoading(true);
    setDomainActionError(null);
    try {
      await callDomainFn('disconnect');
      setDomainState({ status: null });
      setConnectedDomain(null);
    } catch (err: any) {
      setDomainActionError(err.message || 'Could not disconnect');
    } finally {
      setDomainLoading(false);
    }
  };

  return (
    <div style={{ paddingTop: 4 }}>
      {/* 0. Website Name */}
      <div style={{ marginBottom: 16 }}>
        <h4 className="sb-h4-grey">Website name</h4>
        <p className="sb-field-value" style={{ fontWeight: 500 }}>
          {liveWebsiteName || websiteName || <span style={{ color: '#9ca3af', fontStyle: 'italic' }}>Not set yet</span>}
        </p>
      </div>

      {/* 0b. Database ID (was "Property Database ID", then "Website
          Database ID" -- David 2026-12-12: shortened to just "Database
          ID") */}
      <div style={{ marginBottom: 16 }}>
        <h4 className="sb-h4-grey">Database ID</h4>
        {propertyId ? (
          <code style={{ fontSize: '0.75rem', color: '#111827', background: '#f3f4f6', padding: '2px 6px', borderRadius: 4, fontFamily: 'ui-monospace, monospace' }}>{propertyId}</code>
        ) : (
          <p style={{ fontSize: '0.8rem', color: '#9ca3af' }}>No property created yet</p>
        )}
      </div>

      {/* 1. Website Files Location (was "Current website location" -- the
          ExternalLink icon next to it didn't do anything, removed) */}
      <div style={{ marginBottom: 16 }}>
        <h4 className="sb-h4-grey">Website Files Location</h4>
        {currentUrl ? (
          <a href={currentUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize: '0.85rem', color: '#111827', textDecoration: 'none', wordBreak: 'break-all' }}>{currentUrl}</a>
        ) : (
          <p style={{ fontSize: '0.85rem', color: '#9ca3af' }}>Not deployed yet</p>
        )}
      </div>

      {/* "Website hosting" (Y/N badge) and "File Path On Server" removed --
          David 2026-10-23: redundant with Website Files Location above. */}

      {/* 2. Get a custom domain -- link out to buy one, same as before */}
      <div style={{ marginBottom: 16 }}>
        <h4 className="sb-h4-grey">Get a custom domain</h4>
        {hasCustomDomainAccess
          ? <a href={domainSearchUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize: '0.85rem', color: '#2563eb', textDecoration: 'underline' }}>Hostinger</a>
          : upgradeButton}
      </div>

      {/* 3. Connect a custom domain -- David/Claude 2026-12-12: real
          connect/status/disconnect flow, replacing the old static
          "deploy to Hostinger first" placeholder text. Still gated behind
          Growth/Spotlight, same as before. */}
      {hasCustomDomainAccess && (
        <div style={{ marginBottom: 16 }}>
          <h4 className="sb-h4-grey">Connect your domain</h4>

          {/* David 2026-12-12 (round 3): "no reason for a yellow box...
              the only colors you should be using beyond black text on
              white is the val-col... don't even put the section in a box.
              Do not use bold text unless it's for the heading of the
              sidebar sections." Rebuilt flat: no background/border boxes,
              no bold, no status colors other than var(--brand) -- matches
              the plain field-label/field-value rhythm used by the rest of
              this component (Website name, Database ID, etc). */}
          {domainActionError && (
            <p style={{ fontSize: '0.8rem', color: '#000', marginBottom: 6 }}>{domainActionError}</p>
          )}

          {!connectedDomain ? (
            <>
              <p style={{ fontSize: '0.78rem', color: '#6b7280', lineHeight: 1.5, marginBottom: 8 }}>
                Once you have a domain enter it below and we give you two nameserver values to enter into your domain register so it points to your site.
              </p>
              {/* David 2026-12-12 (round 3): "the input field and the
                  top of the button are not lined up... use the same css
                  styles... never just make up an element styling." The
                  landing page's hero input+button row solves this the same
                  way: align-items: stretch (not flex-start) so both
                  controls take the row's full height instead of being
                  top-aligned at two different natural heights, plus
                  matching vertical padding/border so that height is the
                  same to begin with. */}
              <div style={{ display: 'flex', gap: 8, alignItems: 'stretch' }}>
                <input
                  type="text"
                  value={domainInput}
                  onChange={(e) => setDomainInput(e.target.value)}
                  placeholder="yourdomain.com"
                  disabled={domainLoading}
                  className="sb-input"
                  style={{ flex: 1, margin: 0 }}
                />
                <button
                  type="button"
                  onClick={handleConnectDomain}
                  disabled={domainLoading}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '0.85rem',
                    color: 'var(--brand)',
                    background: 'transparent',
                    border: '1px solid var(--brand)',
                    borderRadius: 6,
                    padding: '0 14px',
                    /* .sb-input carries `margin: 2px 0 !important`, which an
                       inline style can never beat -- matching that same
                       2px here is what actually makes the two boxes line
                       up under align-items:stretch (round 3's fix got the
                       stretch right but missed this). */
                    margin: '2px 0',
                    whiteSpace: 'nowrap',
                    cursor: domainLoading ? 'not-allowed' : 'pointer',
                    opacity: domainLoading ? 0.55 : 1,
                    boxSizing: 'border-box',
                  }}
                >
                  {domainLoading ? 'Connecting…' : 'Connect'}
                </button>
              </div>
            </>
          ) : (
            <>
              <p style={{ fontSize: '0.85rem', color: '#111827', wordBreak: 'break-all', marginBottom: 6 }}>{connectedDomain}</p>

              {domainState?.status === 'active' && (
                <p style={{ fontSize: '0.8rem', color: 'var(--brand)', margin: '2px 0 8px' }}>Live — points to this site</p>
              )}

              {(domainState?.status === 'pending_dns' || domainState?.status === 'connecting') && (
                <>
                  <p style={{ fontSize: '0.8rem', color: 'var(--brand)', margin: '2px 0 6px' }}>Waiting on DNS — one step left</p>
                  <p style={{ fontSize: '0.78rem', color: '#6b7280', lineHeight: 1.5, marginBottom: 6 }}>
                    Copy these two nameservers into {connectedDomain}'s registrar (where you bought/manage the domain — not here):
                  </p>
                  {(domainState.name_servers || []).map((ns) => (
                    <p key={ns} style={{ fontFamily: 'ui-monospace, monospace', fontSize: '0.8rem', color: '#111827', margin: '0 0 4px' }}>{ns}</p>
                  ))}
                  <p style={{ fontSize: '0.72rem', color: '#6b7280', lineHeight: 1.5, margin: '4px 0 8px' }}>
                    Wait 24 hours for it to update — nothing else to set up.
                  </p>
                  <button
                    type="button"
                    onClick={() => checkDomainStatus({ manual: true })}
                    disabled={domainLoading || domainChecking}
                    style={{ fontSize: '0.78rem', color: 'var(--brand)', background: 'transparent', border: '1px solid var(--brand)', borderRadius: 8, padding: '6px 12px', marginRight: 10, cursor: (domainLoading || domainChecking) ? 'not-allowed' : 'pointer' }}
                  >
                    {domainChecking ? 'Checking…' : 'Check status'}
                  </button>
                  {domainCheckMessage && (
                    <p style={{ fontSize: '0.78rem', color: '#6b7280', margin: '6px 0 0' }}>{domainCheckMessage}</p>
                  )}
                </>
              )}

              {domainState?.status === 'error' && (
                <p style={{ fontSize: '0.8rem', color: '#000', margin: '2px 0 8px' }}>
                  {domainState.error || 'Something went wrong connecting this domain.'}
                </p>
              )}

              <button
                type="button"
                onClick={handleDisconnectDomain}
                disabled={domainLoading}
                style={{ fontSize: '0.78rem', color: '#000', background: 'transparent', border: '1px solid rgba(0,0,0,0.2)', borderRadius: 8, padding: '6px 12px', cursor: domainLoading ? 'not-allowed' : 'pointer', marginTop: 8 }}
              >
                Disconnect
              </button>
            </>
          )}
        </div>
      )}

      {/* "Enable website developer updates" and "Dev Notifications" removed
          -- David 2026-10-23: asked to drop both outright. */}
    </div>
  );
}

function ContactSection({ user, isEditing, fields, onChange, userProperties, activeProperty, showPropertySwitcher, setShowPropertySwitcher, handleSwitchProperty }: {
  user: Profile; isEditing: boolean;
  fields: { full_name: string; email: string; phone_number: string };
  onChange: React.Dispatch<React.SetStateAction<{ full_name: string; email: string; phone_number: string }>>;
  userProperties: Property[]; activeProperty: Property | null;
  showPropertySwitcher: boolean; setShowPropertySwitcher: React.Dispatch<React.SetStateAction<boolean>>;
  handleSwitchProperty: (prop: Property) => void;
}) {
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showOld, setShowOld] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [pwSaving, setPwSaving] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState(false);

  useEffect(() => {
    if (!isEditing) { setShowPasswordForm(false); setOldPassword(''); setNewPassword(''); setPwError(null); setPwSuccess(false); }
  }, [isEditing]);

  const handlePasswordChange = async () => {
    if (!oldPassword || !newPassword) { setPwError('Both fields are required.'); return; }
    if (newPassword.length < 8) { setPwError('New password must be at least 8 characters.'); return; }
    setPwSaving(true); setPwError(null);
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({ email: user.email, password: oldPassword });
      if (signInError) throw new Error('Current password is incorrect.');
      const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
      if (updateError) throw updateError;
      setPwSuccess(true); setOldPassword(''); setNewPassword('');
      setTimeout(() => { setShowPasswordForm(false); setPwSuccess(false); }, 2500);
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Failed to update password.');
    } finally { setPwSaving(false); }
  };

  return (
    <div>
      <div className="py-3">
        <h4 className="sb-h4-grey">Role</h4>
        <p className="sb-field-value"><span className="font-bold">{user.role === 'admin' ? 'Super Host' : user.role === 'saas_admin' ? 'SaaS Admin' : 'Guest'}</span>{user.role === 'admin' && <span className="font-normal text-gray-500"> (New Site Admin)</span>}</p>
      </div>
      <div className="sb-field-row">
        <h4 className="sb-h4-grey">Name</h4>
        {isEditing
          ? <input type="text" value={fields.full_name} onChange={e => onChange(p => ({ ...p, full_name: e.target.value }))} className="sb-input" />
          : <p className="sb-field-value">{fields.full_name || '—'}</p>}
      </div>
      <div className="sb-field-row">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h4 className="sb-h4-grey" style={{ marginBottom: 0 }}>Email</h4>
          <span className="val-color">Verified</span>
        </div>
        <p className="sb-field-value">{user.email}</p>
      </div>
      <div className="sb-field-row">
        <h4 className="sb-h4-grey">Tel</h4>
        {isEditing
          ? <input type="tel" value={fields.phone_number} onChange={e => onChange(p => ({ ...p, phone_number: e.target.value }))} className="sb-input" />
          : <p className="sb-field-value">{fields.phone_number || '—'}</p>}
      </div>
      <div className="sb-field-row">
        <div className="flex items-center justify-between">
          <h4 className="sb-h4-grey">Password</h4>
          {isEditing && !showPasswordForm && <button onClick={() => setShowPasswordForm(true)} className="text-xs text-green-600 hover:text-green-700 font-semibold">Change</button>}
        </div>
        {!isEditing || !showPasswordForm ? (
          <p className="sb-field-value">••••••••</p>
        ) : (
          <div className="mt-2 space-y-2">
            {pwSuccess ? (
              <div className="flex items-center gap-2 bg-green-50 rounded-lg px-3 py-2"><CheckCircle className="h-4 w-4 text-green-600" /><p className="text-sm font-semibold text-green-700">Password updated!</p></div>
            ) : (
              <>
                <div className="relative">
                  <input type={showOld ? 'text' : 'password'} value={oldPassword} onChange={e => setOldPassword(e.target.value)} placeholder="Current password" className="w-full text-sm text-gray-900 bg-white border border-gray-300 rounded-md px-3 py-2 pr-9 focus:outline-none focus:border-gray-500" />
                  <button type="button" onClick={() => setShowOld(v => !v)} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">{showOld ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
                </div>
                <div className="relative">
                  <input type={showNew ? 'text' : 'password'} value={newPassword} onChange={e => setNewPassword(e.target.value)} placeholder="New password (min 8 characters)" className="w-full text-sm text-gray-900 bg-white border border-gray-300 rounded-md px-3 py-2 pr-9 focus:outline-none focus:border-gray-500" />
                  <button type="button" onClick={() => setShowNew(v => !v)} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">{showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
                </div>
                {pwError && <p className="text-xs text-red-600">{pwError}</p>}
                <div className="flex gap-2">
                  <button onClick={handlePasswordChange} disabled={pwSaving} className="flex-1 bg-gray-900 hover:bg-gray-800 text-white text-sm font-semibold rounded-lg py-2 disabled:opacity-50">{pwSaving ? 'Updating...' : 'Update Password'}</button>
                  <button onClick={() => { setShowPasswordForm(false); setPwError(null); setOldPassword(''); setNewPassword(''); }} className="px-3 py-2 text-sm text-gray-500 hover:text-gray-700 border border-gray-200 rounded-lg">Cancel</button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
      {/* Property switcher — moved to the bottom of Contact (David: was too
          prominent sitting at the top) and given its own heading.
          David 2026-10-23: restricted to the davidmollison1@gmail.com admin
          account only -- the request said "davidmollison1@admin@gmail.com"
          (two @ signs, not a real address), so this assumes that was a typo
          for the real account email. Flag if a different account was meant. */}
      {userProperties.length >= 1 && user?.email === 'davidmollison1@gmail.com' && (
        <div className="py-3" style={{ borderTop: '1px solid #f3f4f6', marginTop: 4 }}>
          <h4 className="sb-h4-grey">Linked property</h4>
          <div style={{ position: 'relative' }}>
            <button
              onClick={() => setShowPropertySwitcher(v => !v)}
              style={{
                background: '#f3f4f6',
                border: '1px solid #d1d5db',
                borderRadius: '8px',
                padding: '10px 16px',
                fontSize: '0.9rem',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                width: '100%',
              }}
            >
              <span style={{ flex: 1, textAlign: 'left', color: '#374151' }}>
                {activeProperty?.name || activeProperty?.title || activeProperty?.slug || 'Switch property'}
              </span>
              <ChevronDown className="h-3 w-3" style={{ opacity: 0.6 }} />
            </button>
            {showPropertySwitcher && (
              <div style={{
                position: 'absolute',
                top: '100%',
                left: 0,
                right: 0,
                zIndex: 9999,
                background: 'white',
                border: '1px solid #e5e7eb',
                borderRadius: '8px',
                boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                maxHeight: '200px',
                overflowY: 'auto',
                marginTop: '2px',
              }}>
                {userProperties.map(prop => (
                  <button
                    key={prop.id}
                    onClick={() => handleSwitchProperty(prop)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      width: '100%',
                      padding: '8px 12px',
                      background: prop.id === activeProperty?.id ? '#f0fdf4' : 'none',
                      border: 'none',
                      cursor: 'pointer',
                      fontSize: '13px',
                      textAlign: 'left',
                      gap: '8px',
                    }}
                  >
                    {prop.id === activeProperty?.id && <Check className="h-3 w-3 text-green-500" />}
                    <span style={{ color: prop.id === activeProperty?.id ? '#166534' : '#374151' }}>
                      {prop.name || prop.title || prop.slug}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function BankingSection({ connectData, connectLoading, connectOnboarding, payoutLoading, payoutSuccess, onOnboard, onRequestPayout }: {
  connectData: StripeConnectData | null; connectLoading: boolean;
  connectOnboarding: boolean; payoutLoading: boolean; payoutSuccess: boolean;
  onOnboard: (country?: string) => void; onRequestPayout: () => void;
}) {
  // David 2026-10-20: this "Test mode" block below used to show unconditionally, so a
  // live guest onboarding their real bank account would see "Use test card 4242..." --
  // gated the same way StripeConnectSetup.tsx already does, off the publishable key's
  // pk_test_/pk_live_ prefix, so it disappears on its own once live keys are swapped in.
  const isTestMode = (import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY || '').startsWith('pk_test_');
  // David/Claude 2026-10-24: this was hardcoded to "$"/en-US, which would have
  // mislabeled a UK host's GBP balance as dollars. Uses the account's real
  // settlement currency (now returned by stripe-connect's GET) via Intl so the
  // symbol/format is correct for whichever country the host onboarded as.
  const fmt = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: (connectData?.currency || 'usd').toUpperCase() }).format(cents / 100);
  const [onboardCountry, setOnboardCountry] = useState('US');
  // The 2% platform fee is already collected at booking time (application_fee_amount on
  // the destination charge), so a connected account's available_balance here is already
  // net of it. This used to deduct a SECOND 2% for display (matching a now-fixed backend
  // bug in stripe-connect's payout action that tried to skim an extra 2% via a broken
  // `destination: "self"` transfer) -- hosts were shown, and actually paid, less than their
  // real balance. Payout is the full available balance now, no further deduction.
  const payoutAmount = connectData ? connectData.available_balance : 0;
  return (
    <div>
      <div className="py-3 border-b border-gray-100">
        <div className="flex items-center justify-between mb-3">
          <h4 className="sb-h4-grey">Stripe Payout Account</h4>
          {connectLoading && <InlineLoader />}
        </div>
        {connectData ? (
          <div className="space-y-3">
            {connectData.details_submitted && connectData.bank_account ? (
              /* ✅ Success state — fully linked */
              <div className="bg-green-50 border border-green-200 rounded-xl p-4 space-y-2">
                <div className="flex items-center gap-2">
                  <CheckCircle className="h-5 w-5 text-green-600 flex-shrink-0" />
                  <p className="text-sm font-bold text-green-800">Bank Account Connected</p>
                </div>
                <p className="text-base font-semibold text-gray-900 pl-7">{connectData.bank_account.bank_name} ••••{connectData.bank_account.last4}</p>
                <div className="pl-7 space-y-1">
                  <p className="text-xs text-gray-500">Account ID: {connectData.account_id.replace('acct_', 'acct_xxxx')}</p>
                  <div className="flex items-center gap-3 text-xs">
                    <span className={`font-semibold px-2 py-0.5 rounded-full ${connectData.charges_enabled ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>Charges: {connectData.charges_enabled ? 'Enabled' : 'Disabled'}</span>
                    <span className={`font-semibold px-2 py-0.5 rounded-full ${connectData.payouts_enabled ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'}`}>Payouts: {connectData.payouts_enabled ? 'Enabled' : 'Pending'}</span>
                  </div>
                </div>
                {/* David: bank account can be attached (details_submitted=true) while
                    Stripe still has an outstanding requirement (e.g. identity document)
                    blocking charges_enabled -- this state used to look "done" with no
                    way to act on it. Surface a way back into onboarding whenever
                    charges are still disabled. */}
                {!connectData.charges_enabled && (
                  <div className="pl-7 pt-1">
                    <button onClick={() => onOnboard()} disabled={connectOnboarding} className="text-xs font-semibold text-red-700 underline disabled:opacity-50">{connectOnboarding ? 'Redirecting...' : 'Finish Verification'}</button>
                  </div>
                )}
                {/* David 2026-10-24: "add the text link to change payout bank account" --
                    reuses onOnboard itself. With an account_id already set, the
                    create_account_link call in stripe-connect/index.ts skips account
                    creation and just issues a fresh Stripe-hosted onboarding link for
                    the EXISTING account, which is also where Stripe lets the account
                    holder update their linked bank account -- no separate backend
                    action needed. */}
                <div className="pl-7 pt-1">
                  <button onClick={() => onOnboard()} disabled={connectOnboarding} className="text-xs font-semibold text-gray-500 underline disabled:opacity-50">{connectOnboarding ? 'Redirecting...' : 'Change payout bank account'}</button>
                </div>
              </div>
            ) : connectData.account_id && !connectData.details_submitted ? (
              /* ⚠️ Setup in progress */
              <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-4 space-y-2">
                <div className="flex items-center gap-2">
                  <Clock className="h-5 w-5 text-yellow-600 flex-shrink-0" />
                  <p className="text-sm font-bold text-yellow-800">Setup In Progress</p>
                </div>
                <p className="text-xs text-gray-500 pl-7">Stripe onboarding not yet complete. You can still receive bookings while you finish setup.</p>
                <div className="pl-7 mt-1">
                  <button onClick={() => onOnboard()} disabled={connectOnboarding} className="text-xs font-semibold text-green-700 underline disabled:opacity-50">{connectOnboarding ? 'Redirecting...' : 'Continue Stripe Setup'}</button>
                </div>
              </div>
            ) : null}
            {connectData.details_submitted && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <div className="bg-gray-50 rounded-lg p-2.5"><h4 className="sb-h4-grey">Available</h4><p className="sb-field-value">{fmt(connectData.available_balance)}</p></div>
                  <div className="bg-gray-50 rounded-lg p-2.5"><h4 className="sb-h4-grey">Pending</h4><p className="sb-field-value">{fmt(connectData.pending_balance)}</p></div>
                </div>
                {connectData.available_balance > 0 && connectData.payouts_enabled && (
                  <div className="bg-white border border-gray-200 rounded-lg p-3 space-y-2">
                    <div className="flex justify-between text-sm"><span className="text-gray-600">Available balance</span><span className="font-semibold text-gray-900">{fmt(connectData.available_balance)}</span></div>
                    <div className="border-t border-gray-100 pt-2 flex justify-between text-sm"><span className="font-bold text-gray-900">You receive</span><span className="font-bold text-green-700">{fmt(payoutAmount)}</span></div>
                    {payoutSuccess
                      ? <div className="flex items-center justify-center gap-2 bg-green-50 rounded-lg py-2"><CheckCircle className="h-4 w-4 text-green-600" /><span className="text-sm font-semibold text-green-700">Payout initiated!</span></div>
                      : <button onClick={onRequestPayout} disabled={payoutLoading} className="w-full bg-gray-900 hover:bg-gray-800 text-white text-sm font-semibold rounded-lg py-2 disabled:opacity-50">{payoutLoading ? 'Processing...' : 'Request Payout'}</button>
                    }
                  </div>
                )}
              </>
            )}
            {!connectData.details_submitted && (
              <button onClick={() => onOnboard()} disabled={connectOnboarding} className="w-full border border-gray-300 hover:bg-gray-50 text-gray-700 text-sm font-semibold rounded-lg py-2 disabled:opacity-50">{connectOnboarding ? 'Redirecting...' : 'Complete Account Setup'}</button>
            )}
          </div>
        ) : connectLoading ? <Loader /> : (
          <div className="space-y-3">
            <p className="text-sm text-gray-600">Connect your payout bank account.</p>
            {/* David/Claude 2026-10-24: country is permanent once the Stripe account is
                created, so it has to be picked here, before "Set Up Payout Account" --
                see SUPPORTED_ACCOUNT_COUNTRIES in stripe-connect/index.ts. */}
            <div>
              <p className="text-xs font-semibold text-gray-500 mb-1.5">Payout country</p>
              <div className="grid grid-cols-2 gap-2">
                {PAYOUT_COUNTRIES.map(c => (
                  <button
                    key={c.code}
                    type="button"
                    onClick={() => setOnboardCountry(c.code)}
                    className={`text-sm font-medium rounded-lg py-2 border transition-colors ${onboardCountry === c.code ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`}
                  >
                    {c.flag} {c.label}
                  </button>
                ))}
              </div>
            </div>
            {isTestMode && (
              <div className="bg-blue-50 rounded-lg p-3">
                <p className="text-xs font-semibold text-gray-700 mb-1">Test mode</p>
                <p className="text-xs text-gray-500">Use test card <span className="font-mono font-bold">4242 4242 4242 4242</span> during onboarding.</p>
              </div>
            )}
            <button onClick={() => onOnboard(onboardCountry)} disabled={connectOnboarding} className="w-full bg-gray-900 hover:bg-gray-800 text-white text-sm font-semibold rounded-lg py-2.5 disabled:opacity-50 flex items-center justify-center gap-2">
              <CreditCard className="h-4 w-4" />{connectOnboarding ? 'Redirecting to Stripe...' : 'Set Up Payout Account'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// David: only Starter ($10/mo) is real, published pricing on propbook.pro right
// now -- Growth/Pro were placeholder tiers with made-up prices that don't match
// any actual Stripe price (and would have silently billed the Starter $10 price
// under a "Growth $79" label). Down to the one plan that's actually for sale,
// with the exact copy from the pricing page (2026-09-22).
// David 2026-10-22: "Add the third tier to subscription, disable the 2nd and
// third tier [-- not disable, make the buttons unclickable --] and then delete
// services section." Growth and the new Spotlight tier are shown (so the full
// ladder is visible) but their action is an inert "Coming Soon" span, same
// treatment the public landing page already uses for its own not-yet-sellable
// tiers -- only Starter is a real, clickable Subscribe/Switch button. Spotlight's
// content/price is the former Services section's third bundle, folded in here
// now that that section is gone.
// David 2026-10-22: revised prices/bullets to exactly what he specified in
// chat -- Starter's real Stripe price changes too (it's the one live,
// purchasable tier), see setup-revised-tier-prices + the STARTER_PRICE_ID /
// GROWTH_PRICE_ID / SPOTLIGHT_PRICE_ID placeholders in stripe-subscription.
const PLANS = [
  {
    key: 'starter' as const,
    name: 'Starter',
    price: 14.99,
    comingSoon: false,
    description: 'Get your property online with its own hosted, SEO-ready site.',
    features: ['1 Website', 'Site Hosting', 'AI SEO', 'Analytics'],
  },
  {
    key: 'growth' as const,
    name: 'Growth',
    price: 24.99,
    comingSoon: true,
    description: 'Manage more than one property from the same account.',
    features: ['Starter +, 2nd Website', 'Own Domain', 'Marketing', 'Social'],
  },
  {
    key: 'spotlight' as const,
    name: 'Spotlight',
    price: 99.99,
    comingSoon: true,
    description: 'Dedicated marketing and influencer outreach for your property.',
    features: ['Growth +, 3rd Website', 'Influencer', 'Advertising', 'Videos'],
  },
];

function SubscriptionSection({ subscription, loading, checkoutLoading, onSubscribe }: {
  subscription: SubscriptionData | null; loading: boolean;
  checkoutLoading: string | null; onSubscribe: (plan: 'starter' | 'growth' | 'spotlight' | 'pro') => void;
}) {
  // David 2026-10-20: same fix as BankingSection above -- this "Test mode" block used to
  // show unconditionally, so a real customer subscribing live would see "Use card
  // 4242...". Gated off the publishable key prefix so it goes away on its own in live mode.
  const isTestMode = (import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY || '').startsWith('pk_test_');
  if (loading && !subscription) return <Loader />;
  if (subscription?.status === 'active' || subscription?.status === 'trialing') {
    const isTrialing = subscription.status === 'trialing';
    return (
      <div>
        <div className="py-3">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="sb-h4-grey">Plan</h4>
              <p className="sb-field-value">
                {subscription.plan === 'starter' ? 'Prop Book Starter Plan' :
                 subscription.plan === 'pro' ? 'Pro' :
                 subscription.plan === 'agency' ? 'Agency' : subscription.plan}
              </p>
            </div>
            <span className={`text-sm font-semibold px-3 py-1 rounded-full ${isTrialing ? 'bg-blue-100 text-blue-700' : 'bg-green-100 text-green-700'}`}>{isTrialing ? 'Trial' : 'Active'}</span>
          </div>
        </div>
        <div className="py-3 grid grid-cols-2 gap-4">
          <div><h4 className="sb-h4-grey">Amount</h4><p className="sb-field-value">${subscription.amount > 0 ? (subscription.amount / 100).toFixed(2) : '–'}<span className="text-sm font-normal text-gray-500">/{subscription.interval}</span></p></div>
          <div><h4 className="sb-h4-grey">{isTrialing ? 'Trial Ends' : 'Next Payment'}</h4><p className="sb-field-value">{formatPeriodEnd(subscription.current_period_end)}</p></div>
        </div>
        {subscription.cancel_at_period_end && <div className="py-3"><div className="flex items-center gap-2 text-yellow-700 bg-yellow-50 rounded-lg px-3 py-2"><AlertCircle className="h-4 w-4" /><p className="text-xs font-medium">Cancels at end of billing period</p></div></div>}
        <div className="py-3"><h4 className="sb-h4-grey">Subscription ID</h4><p className="sb-mono">{subscription.id}</p></div>
        {/* David 2026-10-22: "Change Plan/Resubscribe takes me to Stripe and I'm
            unable to choose the two other tiers." -- that button never opened a plan
            picker at all, it called onSubscribe('starter') directly no matter what
            plan you were already on, so "changing plan" silently re-checked-out
            Starter every time. Reusing the same plan cards the no-subscription view
            below uses, so switching tiers is an explicit choice here too, with the
            plan you're already on shown as current instead of offered again. */}
        <div className="py-3" style={{ borderTop: '1px solid #f3f4f6', marginTop: 4 }}>
          <h4 className="sb-h4-grey" style={{ marginBottom: 8 }}>Change Plan</h4>
          <div>
            {PLANS.map(plan => {
              const isCurrent = subscription.plan === plan.key;
              return (
                <div key={plan.key} className={`sb-plan-card sb-plan-card--compact${isCurrent ? ' sb-plan-card--current' : ''}`} style={{ opacity: isCurrent ? 1 : 0.7 }}>
                  <div className="sb-plan-row-top">
                    <p className="sb-plan-name">{plan.name}</p>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span className="sb-plan-price">${plan.price}/mo</span>
                      {plan.comingSoon ? (
                        <span className="sb-plan-btn sb-plan-btn--soon" aria-disabled="true">Coming Soon</span>
                      ) : (
                        <button
                          onClick={() => onSubscribe(plan.key)}
                          disabled={isCurrent || checkoutLoading === plan.key}
                          className={`sb-plan-btn${isCurrent ? ' sb-plan-btn--current' : ''}`}
                        >
                          {isCurrent ? 'Current Plan' : checkoutLoading === plan.key ? 'Loading...' : `Switch to ${plan.name}`}
                        </button>
                      )}
                    </div>
                  </div>
                  <ul className="sb-plan-features sb-plan-features--grid">{plan.features.map(f => <li key={f}><Check className="h-3 w-3" />{f}</li>)}</ul>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div>
      <p className="sb-sub-desc">Choose a plan to go live with your property and unlock all platform features.</p>
      {isTestMode && (
        <div className="bg-blue-50 rounded-lg p-3 mb-4">
          <p className="text-xs font-semibold text-gray-700 mb-1">Test mode</p>
          <p className="text-xs text-gray-500">Use card <span className="font-mono font-bold">4242 4242 4242 4242</span>, any future expiry, any 3-digit CVC. Checkout opens in a new tab in dev.</p>
        </div>
      )}
      <div>
        {PLANS.map(plan => (
          <div key={plan.key} className={`sb-plan-card sb-plan-card--compact${plan.popular ? ' is-popular' : ''}`}>
            {plan.popular && <span className="sb-plan-badge">Most Popular</span>}
            <div className="sb-plan-row-top">
              <p className="sb-plan-name">{plan.name}</p>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="sb-plan-price">${plan.price}/mo</span>
                {plan.comingSoon ? (
                  <span className="sb-plan-btn sb-plan-btn--soon" aria-disabled="true">Coming Soon</span>
                ) : (
                  <button onClick={() => onSubscribe(plan.key)} disabled={checkoutLoading === plan.key} className="sb-plan-btn">{checkoutLoading === plan.key ? 'Loading...' : 'Subscribe'}</button>
                )}
              </div>
            </div>
            <ul className="sb-plan-features sb-plan-features--grid">{plan.features.map(f => <li key={f}><Check className="h-3 w-3" />{f}</li>)}</ul>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// SECTION 6 — AdminSidebar (main export)
// ─────────────────────────────────────────────

interface AdminSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  mockMode?: boolean;
  onPropertyLoaded?: (name: string) => void;
  onOpenOnboarding?: () => void;
  showGetSite?: boolean;
  setShowGetSite?: (v: boolean) => void;
}

type Section = 'bookings' | 'property' | 'management' | 'edit' | 'website' | 'wifi' | 'walkthrough' | 'seo' | 'contact' | 'banking' | 'promotion' | 'subscription';

interface NextBooking {
  guestName: string; location: string; guestCount: number; nights: number;
  startDay: number; endDay: number; month: string; status: string;
}

export function AdminSidebar({ isOpen, onClose, mockMode = false, onPropertyLoaded}: AdminSidebarProps) {
  const { user, signOut, refreshUser } = useAuth();
  const navigate = useNavigate();
  const setPropertyTitle = useProperty(s => s.setTitle);
  const isAdmin = user?.role === 'admin';

  // ── Property switcher ─────────────────────────────────────────────────────────
  const [userProperties, setUserProperties] = useState<Property[]>([]);
  const [showPropertySwitcher, setShowPropertySwitcher] = useState(false);
  useEffect(() => {
    if (!user || !isOpen) return;
    supabase.from('properties').select('*').eq('owner_id', user.id).order('created_at', { ascending: true })
      .then(({ data }) => { if (data) setUserProperties(data); });
  }, [user, isOpen]);

  const activeProperty = useProperty(s => s.activeProperty);

  // ── Derive current slug from URL — available immediately, no timing issues ──
  const currentSlug = (() => {
    if (typeof window === 'undefined') return '';
    const match = window.location.pathname.match(/\/props\/([^/]+)/);
    return match ? match[1] : '';
  })();

  // ── Handle property switch ─────────────────────────────────────────────────────
  const handleSwitchProperty = (prop: Property) => {
    setShowPropertySwitcher(false);
    // David: switching properties via react-router's navigate() left the old
    // property's data (router basename, window.__PROPERTY_DATA__, this
    // sidebar's own loaded state) sitting in memory alongside the new one --
    // each /props/<slug> bundle's basename is pinned to whichever property
    // was in its ORIGINAL static index.html, so a client-side nav to a
    // different slug never resets it. A real navigation (full page load)
    // is the only thing that boots the destination property cleanly.
    window.location.href = `/props/${prop.slug}`;
  };

  // ── Determine if current URL slug belongs to this user ─────────────────────────
  // This is the authoritative access check — independent of activeProperty timing.
  const isCurrentSlugOwnedByUser = currentSlug
    ? userProperties.some(p => p.slug === currentSlug)
    : true;

  // David: "no admin sidebar" turned out to mean the sidebar mounted fine but
  // showed almost nothing -- navItems, the Credentials card and the Publish
  // button were all gated on `isAdmin` (role==='admin', a true platform-staff
  // flag), not on "does this account own the property being managed". Every
  // ordinary signed-up owner (role: 'user') hit this, not just today's test
  // accounts -- they could never see Property/Website/SEO/Banking/
  // Subscription or the Publish button at all. Reusing isCurrentSlugOwnedByUser
  // here (rather than inventing a new check) keeps this exactly as permissive
  // as showLockedState already is: a real admin still gets full access
  // everywhere (migration untouched), and any non-admin who got this far
  // without hitting the lock screen is, by construction, on their own
  // property.
  const canManageProperty = isAdmin || isCurrentSlugOwnedByUser;

  // ── "Go to My Property" — navigate to first owned property ─────────────────────
  const goToMyProperty = () => {
    const myProp = userProperties[0];
    if (myProp) {
      // Full page load, not navigate() -- see handleSwitchProperty above.
      window.location.href = `/props/${myProp.slug}`;
    } else {
      useProperty.getState().setActiveProperty(null);
      setIsAccessDenied(false);
    }
  };

  const [openSection, setOpenSection] = useState<Section | null>(null);
  const [bookingCardOpen, setBookingCardOpen] = useState(false);
  const [showCredentials, setShowCredentials] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  // David 2026-12-28: page-content sections (Property, Management, SEO) are always editable:
  // the page previews changes as you type and the sidebar autosaves when you leave a field.
  const baselineRef = useRef<string | null>(null);
  const [autosaveError, setAutosaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [isAccessDenied, setIsAccessDenied] = useState(false);

  // David: "Property conflict" modal -- admin accounts must keep full,
  // uninterrupted access to any property (that's how migration/site-building
  // work happens), so this is a dismissible heads-up, never a hard lock like
  // showLockedState below. Dismissal is tracked per-slug so switching to
  // ANOTHER unowned property re-prompts, but re-opening the sidebar on the
  // same page/slug doesn't nag repeatedly.
  const [showPropertyConflict, setShowPropertyConflict] = useState(false);
  const dismissedConflictSlugRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isAdmin || !currentSlug || userProperties.length === 0) {
      setShowPropertyConflict(false);
      return;
    }
    if (isCurrentSlugOwnedByUser) {
      setShowPropertyConflict(false);
      return;
    }
    if (dismissedConflictSlugRef.current === currentSlug) return;
    setShowPropertyConflict(true);
  }, [isAdmin, currentSlug, userProperties, isCurrentSlugOwnedByUser]);

  const [bookings, setBookings] = useState<(Booking & { property: Property; user: Profile })[]>([]);
  const [bookingsLoading, setBookingsLoading] = useState(false);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [nextBooking, setNextBooking] = useState<NextBooking | null>(null);
  // David 2026-10-23: the expanded bookings list under the hero callout was
  // just whatever order Supabase returned (newest-created first), so a
  // request needing approve/deny could sit buried under old approved
  // bookings. Sort it the same way the hero card itself picks its one
  // "featured" booking: pending (needs a decision) first, then upcoming
  // approved stays ordered by check-in date so it's obvious what's coming
  // up next, with everything else (past/denied/cancelled) last.
  const sortedBookings = useMemo(() => {
    const now = new Date();
    const priority = (b: typeof bookings[number]) => {
      if (b.status === 'pending') return 0;
      if (b.status === 'approved' && new Date(b.start_date) >= now) return 1;
      return 2;
    };
    return [...bookings].sort((a, b) => {
      const pa = priority(a), pb = priority(b);
      if (pa !== pb) return pa - pb;
      return new Date(a.start_date).getTime() - new Date(b.start_date).getTime();
    });
  }, [bookings]);
  const [imageCount, setImageCount] = useState(0);
  const [property, setProperty] = useState<Property | null>(null);
  // Direct property data — set immediately in loadData query, bypasses broken setProperty chain
  const sidebarPropertyDataRef = useRef<any | null>(null);

  const [connectData, setConnectData] = useState<StripeConnectData | null>(null);
  const [connectLoading, setConnectLoading] = useState(false);
  const [connectOnboarding, setConnectOnboarding] = useState(false);
  const [payoutLoading, setPayoutLoading] = useState(false);
  const [payoutSuccess, setPayoutSuccess] = useState(false);

  const [subscriptionData, setSubscriptionData] = useState<SubscriptionData | null>(null);
  const [subLoading, setSubLoading] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState<string | null>(null);

  const [propFields, setPropFields] = useState({ title: '', property_headline: '', property_intro: '', address: '', latitude: '', longitude: '', location_type: 'coordinates' as 'address' | 'coordinates', bedrooms: '', beds: '', baths: '', max_guests: '', price_per_night: '', weekend_price: '', cleaning_fee: '', cleaner_email: '', cleaner_auto_notify: false, min_stay_nights: '1', turnover_buffer: false });
  // Load AI/SEO file toggle defaults from sessionStorage (persisted across sessions)
  const getDefaultSeoFields = () => {
    try {
      const stored = sessionStorage.getItem('seo_file_toggles');
      if (stored) return JSON.parse(stored);
    } catch { /* ignore */ }
    return null;
  };
  const defaultSeoFields = getDefaultSeoFields();
  const [seoFields, setSeoFields] = useState({
    meta_description: '',
    og_image_url: '',
    google_business_url: '',
    robots_noindex: false,
    custom_page_title: '',
    google_verification: '',
    generate_robots_txt: defaultSeoFields?.generate_robots_txt ?? true,
    generate_sitemap_xml: defaultSeoFields?.generate_sitemap_xml ?? true,
    generate_llms_txt: defaultSeoFields?.generate_llms_txt ?? true,
    generate_faq_ai_txt: defaultSeoFields?.generate_faq_ai_txt ?? true,
    social_links: {} as SocialLinks,
  });
  const [publishLoading, setPublishLoading] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [contactFields, setContactFields] = useState({ full_name: '', email: '', phone_number: '' });

  // Fresh refs — always read current user without closure staleness
  const userRef = useRef(user);
  userRef.current = user;
  const isAdminRef = useRef(isAdmin);
  isAdminRef.current = isAdmin;
  // David 2026-09-22: loadData() re-fires whenever userProperties.length changes
  // (e.g. right after a brand-new property is created and counted in), and it
  // unconditionally overwrote propFields/seoFields with fresh DB values -- if the
  // admin was mid-edit (typing the headline) when that refire landed, their
  // in-progress keystroke got stomped by the pre-edit DB value the instant it
  // loaded. Mirror isEditing into a ref so loadData's closure always sees the
  // CURRENT edit state, not the one from whenever loadData was defined.
  const isEditingRef = useRef(isEditing);
  isEditingRef.current = isEditing;
  // Guard against concurrent loadData calls (e.g., both [isOpen] and [user] effects firing)
  const isLoadingRef = useRef(false);

    useEffect(() => {
    if (!isOpen) return;
    loadData();
    loadConnectData();
    loadSubscriptionData();
  }, [isOpen, userProperties.length]); // Re-run when userProperties loads so slug-based isolation check is accurate

  // User data is already set by App.tsx initialize() + onAuthStateChange listener.
  // No need to re-fetch on every user change — sidebar loads fresh data on [isOpen] anyway.

  // David 2026-10-19: "add the booking to the sidebar... like it did
  // before" -- loadData() (which fetches bookings) only ever ran when this
  // sidebar was opened or userProperties changed. If it was already open
  // when a guest completed a new booking elsewhere on the site, nothing
  // told it to refetch, so the new pending booking just never showed up
  // until a manual close/reopen. BookingCalendar now dispatches
  // 'booking-created' right after a booking is authorized -- refetch here
  // whenever that happens for the property this sidebar is showing.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (!property?.id || detail?.propertyId !== property.id) return;
      loadData();
    };
    window.addEventListener('booking-created', handler);
    return () => window.removeEventListener('booking-created', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [property?.id]);

  const loadData = async () => {
    // Skip if a loadData call is already in progress — prevents double-fire flicker
    if (isLoadingRef.current) {
      console.log('[AdminSidebar loadData] SKIPPED — another call already in progress');
      return;
    }
    isLoadingRef.current = true;
    const currentUser = userRef.current;
    const currentIsAdmin = isAdminRef.current;
    if (!currentUser) {
      isLoadingRef.current = false;
      return;
    }

    // ── Property isolation guard — two-layer check ─────────────────────────────────────────
    // Layer 1 (activeProperty): Works when CustomerSite has already set the active property.
    // Layer 2 (slug): Works immediately on mount — doesn't wait for CustomerSite to load.
    // Admins bypass this guard during the migration period.
    const urlSlug = (() => {
      const m = window.location.pathname.match(/\/props\/([^/]+)/);
      return m ? m[1] : '';
    })();
    const slugOwnedByUser = urlSlug ? userProperties.some((p: Property) => p.slug === urlSlug) : true;

    if (!currentIsAdmin && !slugOwnedByUser) {
      // Non-admin visiting a property they don't own — deny access
      console.log('[AdminSidebar loadData] 🚫 ACCESS DENIED — slug', urlSlug, 'not owned by user', currentUser.id);
      setIsAccessDenied(true);
      isLoadingRef.current = false;
      return;
    }
    if (!currentIsAdmin && slugOwnedByUser && isAccessDenied) {
      // User owns the slug and was previously denied — clear the lock
      setIsAccessDenied(false);
    }
    console.log('[AdminSidebar loadData] START user:', currentUser.id, 'isAdmin:', currentIsAdmin, 'role:', currentUser.role);
    // Don't pre-clear bookings — the async query will populate them when ready.
    setNextBooking(null);
    setBookingError(null);
    setBookingsLoading(true);
    try {
      console.log('[AdminSidebar loadData] TRY BLOCK ENTRY');

      // Step 1: Get property_id from onboarding_data (fast, reliable — avoids owner_id match issues)
      let propertyRecord: any = null;
      let od: { property_id?: string; property_headline?: string } | null = null;

      // David: an admin visiting a property they don't own (migration work --
      // must keep working, never gated) used to ALWAYS load via onboarding_data/
      // owner_id keyed to the ADMIN'S OWN account here, regardless of which
      // property's URL they were actually on. That's the "signed in as AI, saw
      // AI's copy on surfhousebaja's page" bug -- the access bypass below was
      // never the problem, this lookup ignoring the URL was. Non-admins can't
      // hit this: the guard above already returns early unless slugOwnedByUser,
      // so for them "my own property" and "the slug I'm on" are the same
      // property by construction. Only admins need the slug-first branch.
      if (currentIsAdmin && urlSlug && !slugOwnedByUser) {
        console.log('[AdminSidebar loadData] Admin viewing a property they don\'t own — loading by URL slug:', urlSlug);
        const { data: propData } = await supabase
          .from('properties')
          .select('*')
          .eq('slug', urlSlug)
          .maybeSingle();
        propertyRecord = propData;
      } else {
        const odRes = await supabase
          .from('onboarding_data')
          .select('property_id, property_headline')
          .eq('user_id', currentUser.id)
          .maybeSingle();
        od = odRes.data;

        if (od?.property_id) {
          console.log('[AdminSidebar loadData] Found property_id in onboarding_data:', od.property_id);
          const { data: propData } = await supabase
            .from('properties')
            .select('*')
            .eq('id', od.property_id)
            .single();
          propertyRecord = propData;
        } else {
          console.log('[AdminSidebar loadData] No onboarding_data property_id, falling back to owner_id lookup');
          const { data: propData } = await supabase
            .from('properties')
            .select('*')
            .eq('owner_id', currentUser.id)
            .limit(1)
            .maybeSingle();
          propertyRecord = propData;
        }
      }
      // ✅ Set property state IMMEDIATELY — don't wait for bookings/profile queries
      const pd = propertyRecord;
      if (pd?.images) setImageCount(pd.images.length);
      if (pd) {
        console.log('[AdminSidebar loadData] ✅ PROPERTY FOUND — setting fields + ref. pd.title:', pd.title);
        sidebarPropertyDataRef.current = pd;
        setProperty(pd);
        // Notify parent (App.tsx) of the property name so it can update the page title
        const propName = pd.name || pd.title;
        if (propName && onPropertyLoaded) {
          onPropertyLoaded(propName);
        }
        // Don't clobber an in-progress edit: loadData() can be re-triggered (e.g.
        // userProperties.length changing right after this very property was created)
        // while the admin is actively typing in one of these fields -- see isEditingRef
        // comment above. Only apply fresh DB values when not mid-edit.
        if (!isEditingRef.current) {
        setPropFields({ title: pd.name || pd.title || '', property_headline: pd.property_headline || od?.property_headline || '', property_intro: pd.property_intro || '', address: pd.address || '', latitude: pd.latitude?.toString() || '', longitude: pd.longitude?.toString() || '', location_type: (pd.location_type as 'address' | 'coordinates') || 'coordinates', bedrooms: pd.bedrooms?.toString() || '', beds: pd.beds?.toString() || '', baths: pd.bathrooms?.toString() || '', max_guests: pd.max_guests?.toString() || '', price_per_night: pd.price_per_night?.toString() || '', weekend_price: pd.weekend_price?.toString() || '', cleaning_fee: pd.cleaning_fee?.toString() || '', cleaner_email: pd.cleaner_email || '', cleaner_auto_notify: !!pd.cleaner_auto_notify, min_stay_nights: String(pd.min_stay_nights ?? 1), turnover_buffer: !!pd.turnover_buffer });
        }
        // David (item 11): SEO section should pull its page title / meta
        // description from the website name and property description when
        // the admin hasn't explicitly set a custom SEO value -- these are
        // only fallback DEFAULTS, an explicit custom_page_title/
        // meta_description already saved on the property always wins.
        const websiteNameFallback = pd.name || pd.title || '';
        const propertyDescriptionFallback = pd.property_intro || pd.description || '';
        if (!isEditingRef.current) {
        setSeoFields(prev => ({
          meta_description: pd.meta_description || propertyDescriptionFallback || '',
          og_image_url: pd.og_image_url || '',
          google_business_url: pd.google_business_url || '',
          robots_noindex: pd.robots_noindex ?? false,
          custom_page_title: pd.custom_page_title || websiteNameFallback || '',
          google_verification: pd.google_verification || '',
          // Preserve local sessionStorage defaults for new toggle fields
          generate_robots_txt: prev.generate_robots_txt,
          generate_sitemap_xml: prev.generate_sitemap_xml,
          generate_llms_txt: prev.generate_llms_txt,
          generate_faq_ai_txt: prev.generate_faq_ai_txt,
          social_links: pd.social_links || {},
        }));
        }
      } else {
        console.warn('[AdminSidebar loadData] ⚠️ pd falsy — NOT calling setProperty');
        sidebarPropertyDataRef.current = null;
      }

      // Fire-and-forget: load bookings + profile WITHOUT blocking property display
      // Using .then() instead of await so these slow queries can't block state updates
      console.log('[AdminSidebar DEBUG] currentIsAdmin:', currentIsAdmin, 'slugOwnedByUser:', slugOwnedByUser, 'propertyRecord.id:', propertyRecord?.id);
      // Property owners (not just staff admins) should see bookings ON their property, not be treated as guests.
      if (currentIsAdmin || slugOwnedByUser) {
        supabase.from('bookings').select('*, property:properties(*), user:profiles(*)').eq('property_id', propertyRecord.id).order('created_at', { ascending: false }).then((bookingsRes) => {
          console.log('[AdminSidebar DEBUG bookings]', bookingsRes.data?.length, 'error:', bookingsRes.error);
          if (bookingsRes.data) {
            const valid = bookingsRes.data.filter((b: any) => b && b.property);
            console.log('[AdminSidebar DEBUG] valid bookings count:', valid.length);
            setBookings(valid);
            const now = new Date();
            // David 2026-10-23: "show the most relevant bookings at the top... bookings that need to be approved or denied [first], then once all the booking requests are done... the booking that is coming up first." Pending (needs a decision) always wins the hero slot; among several pending requests, the one with the soonest check-in is the most urgent, so sort ascending by start_date rather than by when the request came in.
            const pending = valid.filter((b: any) => b.status === 'pending').sort((a: any, b: any) => new Date(a.start_date).getTime() - new Date(b.start_date).getTime())[0];
            const upcoming = valid.filter((b: any) => b.status === 'approved' && new Date(b.start_date) >= now).sort((a: any, b: any) => new Date(a.start_date).getTime() - new Date(b.start_date).getTime())[0];
            const featured = pending || upcoming;
            if (featured) {
              const [sy, sm, sd] = featured.start_date.slice(0, 10).split('-').map(Number);
              const [ey, em, ed] = featured.end_date.slice(0, 10).split('-').map(Number);
              const start = new Date(sy, sm - 1, sd);
              const endDate = new Date(ey, em - 1, ed);
              const nights = Math.ceil(Math.abs(endDate.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
              setNextBooking({ guestName: featured.user?.full_name || 'Guest', location: featured.property?.address || featured.property?.title || '', guestCount: featured.guest_count, nights, startDay: sd, endDay: ed, month: format(start, 'MMM').toUpperCase(), status: featured.status });
            } else setNextBooking(null);
          }
        });
      } else {
        supabase.from('bookings').select('*, property:properties(*), user:profiles(*)').eq('user_id', currentUser.id).order('created_at', { ascending: false }).then((bookingsRes) => {
          if (bookingsRes.data) {
            const valid = bookingsRes.data.filter((b: any) => b && b.property);
            setBookings(valid);
          }
        });
        // Set nextBooking for non-admin from their guest bookings
        supabase.from('bookings').select('*, property:properties(*), user:profiles(*)').eq('user_id', currentUser.id).order('created_at', { ascending: false }).then((guestBookingsRes) => {
          if (guestBookingsRes.data) {
            const valid = guestBookingsRes.data.filter((b: any) => b && b.property);
            const now = new Date();
            const upcoming = valid.filter((b: any) => b.status === 'approved' && new Date(b.start_date) >= now).sort((a: any, b: any) => new Date(a.start_date).getTime() - new Date(b.start_date).getTime())[0];
            // David 2026-10-23: "show the most relevant bookings at the top... bookings that need to be approved or denied [first], then once all the booking requests are done... the booking that is coming up first." Pending (needs a decision) always wins the hero slot; among several pending requests, the one with the soonest check-in is the most urgent, so sort ascending by start_date rather than by when the request came in.
            const pending = valid.filter((b: any) => b.status === 'pending').sort((a: any, b: any) => new Date(a.start_date).getTime() - new Date(b.start_date).getTime())[0];
            const featured = pending || upcoming;
            if (featured) {
              const [sy, sm, sd] = featured.start_date.slice(0, 10).split('-').map(Number);
              const [ey, em, ed] = featured.end_date.slice(0, 10).split('-').map(Number);
              const start = new Date(sy, sm - 1, sd);
              const endDate = new Date(ey, em - 1, ed);
              const nights = Math.ceil(Math.abs(endDate.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
              setNextBooking({ guestName: featured.user?.full_name || 'Guest', location: featured.property?.address || featured.property?.title || '', guestCount: featured.guest_count, nights, startDay: sd, endDay: ed, month: format(start, 'MMM').toUpperCase(), status: featured.status });
            }
          }
        });
      }
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : 'Failed to load data');
    } finally {
      setBookingsLoading(false);
      isLoadingRef.current = false;
    }
  };

  useEffect(() => {
    // Same isEditingRef guard as loadData()'s propFields/seoFields (see comment near
    // isEditingRef's declaration) -- this effect's dep is the whole `user` object, so if
    // useAuth() ever returns a new reference on an unrelated re-render while the admin is
    // mid-edit on the Contact section, this would silently overwrite their typed name/
    // email/phone with the last-saved profile values.
    if (user && !isEditingRef.current) setContactFields({ full_name: user.full_name || '', email: user.email || '', phone_number: user.phone_number || '' });
  }, [user]);

  const getSession = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error('No session');
    return session;
  };

  const loadConnectData = async () => {
    setConnectLoading(true);
    try {
      const session = await getSession();
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/stripe-connect`, { headers: { Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY } });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setConnectData(data);
    } catch (err) { console.error(err); } finally { setConnectLoading(false); }
  };

  // Listen for Stripe Connect account ID broadcast from OnboardingPopup / payment success
  useEffect(() => {
    const handler = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d?.account_id) {
        // Defer state update to avoid "Maximum update depth exceeded" when
        // dispatchEvent fires synchronously during React's passive effect commit.
        queueMicrotask(() => {
          setConnectData(prev => prev ? { ...prev, account_id: d.account_id, charges_enabled: d.charges_enabled } : prev);
        });
      }
    };
    window.addEventListener('stripe-connect-updated', handler);
    return () => window.removeEventListener('stripe-connect-updated', handler);
  }, []);

  // David 2026-10-27: SiteDeletionBanner.tsx (mounted on CustomerSite.tsx,
  // a separate React subtree from this sidebar) dispatches this once when
  // an owner views their own site during the post-cancellation countdown,
  // so they land straight on the Subscription section instead of having
  // to find it themselves.
  useEffect(() => {
    const handler = () => setOpenSection('subscription');
    window.addEventListener('open-subscription-section', handler);
    return () => window.removeEventListener('open-subscription-section', handler);
  }, []);

  // ── RETURN FROM STRIPE CHECKOUT ───────────────────────────────────────
  // Detect ?paid=true in URL (appended by stripe-subscription success_url)
  // and refresh subscription state so sidebar reflects the active plan.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('paid') !== 'true') return;

    // Clear URL params without page reload
    const url = new URL(window.location.href);
    url.searchParams.delete('paid');
    url.searchParams.delete('session_id');
    window.history.replaceState({}, '', url.toString());

    // Refresh user profile first
    refreshUser();

    // Reset subscription state so next loadSubscriptionData() fetches fresh
    setSubscriptionData(null);
    setSubLoading(false);

    // Poll a couple of times — webhook can take 1-2s to fire after payment
    let attempts = 0;
    const poll = setInterval(async () => {
      attempts++;
      // Trigger subscription reload next time the sidebar section is opened
      if (attempts >= 2) {
        clearInterval(poll);
        return;
      }
      // Force a direct re-fetch of subscription data
      const session = await getSession().catch(() => null);
      if (!session) return;
      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/stripe-subscription?action=get`,
        { headers: { Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY } }
      ).catch(() => null);
      if (!res?.ok) return;
      const data = await res.json().catch(() => null);
      if (data?.subscription) {
        setSubscriptionData(data.subscription);
        clearInterval(poll);
      }
    }, 1500);
  }, []);

  // Auto-refresh Stripe connect data when returning from Stripe onboarding
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('return_url') || params.has('stripe_connect_return')) {
      // Clear the param from URL without reload
      const url = new URL(window.location.href);
      url.searchParams.delete('return_url');
      url.searchParams.delete('stripe_connect_return');
      window.history.replaceState({}, '', url.toString());
      // Refresh banking data
      setConnectData(null);
      setConnectLoading(false);
      loadConnectData();
    }
  }, []);

  // David/Claude 2026-10-25: other half of the price sync described above --
  // if the hero-overlay price input (ImageGallery.tsx) saves first, pick up
  // its new value here too so the Management section field stays current
  // without needing a reload or re-running loadData().
  useEffect(() => {
    const handler = (e: Event) => {
      const price = (e as CustomEvent).detail?.price_per_night;
      if (typeof price === 'number' && !isEditingRef.current) {
        setPropFields(p => ({ ...p, price_per_night: price.toString() }));
      }
    };
    window.addEventListener('property-price-updated', handler);
    return () => window.removeEventListener('property-price-updated', handler);
  }, []);

  // Broadcast Stripe account_id to popup whenever connectData is loaded/updated
  useEffect(() => {
    if (connectData?.account_id) {
      window.dispatchEvent(new CustomEvent('stripe-connect-updated', {
        detail: {
          account_id: connectData.account_id,
          charges_enabled: connectData.charges_enabled,
        },
      }));
    }
  }, [connectData]);

  const loadSubscriptionData = async () => {
    if (subLoading) return;
    setSubLoading(true);
    try {
      const session = await getSession();
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/stripe-subscription?action=get`, { headers: { Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY } });
      const data = await res.json();
      if (res.ok && data.subscription) setSubscriptionData(data.subscription);
    } catch (err) { console.error(err); } finally { setSubLoading(false); }
  };

  const handleConnectOnboard = async (country?: string) => {
    setConnectOnboarding(true);
    try {
      const session = await getSession();
      // `country` only matters the first time (new account creation) -- see
      // stripe-connect/index.ts, which ignores it once an account exists.
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/stripe-connect`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY }, body: JSON.stringify({ action: 'create_account_link', return_url: window.location.href, country }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      window.location.href = data.url;
    } catch { alert('Failed to start Stripe onboarding. Please try again.'); } finally { setConnectOnboarding(false); }
  };

  const handleRequestPayout = async () => {
    if (!connectData || connectData.available_balance <= 0) return;
    setPayoutLoading(true);
    try {
      const session = await getSession();
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/stripe-connect`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY }, body: JSON.stringify({ action: 'payout' }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setPayoutSuccess(true); setConnectData(null);
      setTimeout(() => { setPayoutSuccess(false); loadConnectData(); }, 3000);
    } catch { alert('Payout failed. Please try again.'); } finally { setPayoutLoading(false); }
  };

  const handleSubscribeCheckout = async (plan: 'starter' | 'growth' | 'spotlight' | 'pro') => {
    setCheckoutLoading(plan);
    try {
      const session = await getSession();
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/stripe-subscription`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY }, body: JSON.stringify({ action: 'create_checkout', plan, return_url: window.location.href }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      window.location.href = data.url;
    } catch { alert('Failed to start checkout. Please try again.'); } finally { setCheckoutLoading(null); }
  };

  const handleSave = async (opts?: { silent?: boolean }) => {
    const silent = !!opts?.silent;
    setSaving(true);
    try {
      // Use property from state, fall back to sidebarPropertyDataRef if not yet loaded
      const propertyId = property?.id || sidebarPropertyDataRef.current?.id;
      console.log('[AdminSidebar handleSave] Saving. property.id:', property?.id, 'ref.id:', sidebarPropertyDataRef.current?.id, 'propFields:', propFields);
      // Admins AND property owners save property fields; everyone else only saves contact info
      if (canManageProperty && propertyId) {
        // Call edge function for property updates — service role key bypasses RLS
        const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
        let { data: sessionData } = await supabase.auth.getSession();
        // David 2026-10-23: hit a 401 saving out of edit mode -- this edge
        // function has verify_jwt on, so an expired/stale access token
        // (e.g. the tab sat open a while) gets rejected before the
        // function even runs. One refresh attempt here covers that common
        // case instead of failing outright.
        if (!sessionData?.session?.access_token) {
          const { data: refreshed } = await supabase.auth.refreshSession();
          if (refreshed?.session) sessionData = refreshed;
        }
        // Resolve name/slug from sessionStorage (source of truth for user-edited website name)
        const liveWebsiteName = sessionStorage.getItem('popup_website_name') || propFields.title || '';
        const typedSlug = liveWebsiteName.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-');
        // Autosave never changes the site's URL slug; only an explicit Done does.
        const liveSlug = silent ? (property?.slug || sidebarPropertyDataRef.current?.slug || typedSlug) : typedSlug;

        const updateRes = await fetch(`${supabaseUrl}/functions/v1/update-property`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${sessionData?.session?.access_token || ''}`,
          },
          body: JSON.stringify({
            id: propertyId,
            name: liveWebsiteName,
            slug: liveSlug,
            title: propFields.title,
            property_headline: propFields.property_headline ?? null,
            property_intro: propFields.property_intro || null,
            address: propFields.address || null,
            latitude: propFields.latitude ? parseFloat(propFields.latitude) : null,
            longitude: propFields.longitude ? parseFloat(propFields.longitude) : null,
            location_type: propFields.location_type,
            bedrooms: propFields.bedrooms ? parseInt(propFields.bedrooms) : null,
            beds: propFields.beds ? parseInt(propFields.beds) : null,
            bathrooms: propFields.baths ? parseInt(propFields.baths) : null,
            max_guests: propFields.max_guests ? parseInt(propFields.max_guests) : null,
            // David/Claude 2026-10-25: Management sidebar section fields.
            price_per_night: propFields.price_per_night !== '' ? parseFloat(propFields.price_per_night) : null,
            weekend_price: propFields.weekend_price !== '' ? parseFloat(propFields.weekend_price) : null,
            cleaning_fee: propFields.cleaning_fee !== '' ? parseFloat(propFields.cleaning_fee) : null,
            cleaner_email: propFields.cleaner_email || null,
            cleaner_auto_notify: propFields.cleaner_auto_notify,
            min_stay_nights: Math.max(1, parseInt(propFields.min_stay_nights) || 1),
            turnover_buffer: propFields.turnover_buffer,
            meta_description: seoFields.meta_description || null,
            og_image_url: seoFields.og_image_url || null,
            google_business_url: seoFields.google_business_url || null,
            robots_noindex: seoFields.robots_noindex ?? false,
            custom_page_title: seoFields.custom_page_title || null,
            google_verification: seoFields.google_verification || null,
            social_links: seoFields.social_links || null,
          }),
        });
        const updateResult = await updateRes.json();
        console.log('[AdminSidebar handleSave] Property update result:', updateResult);
        if (!updateRes.ok || updateResult.error) {
          if (updateRes.status === 401) {
            throw new Error('Your session expired — refresh the page, sign in again, and retry the save.');
          }
          throw new Error(updateResult.error || `HTTP ${updateRes.status}`);
        }

        // David/Claude 2026-10-25: "connect [the Management price field] to [the
        // hero-overlay price input] so the two inputs share the same value."
        // ImageGallery.tsx lives in a different React subtree (mounted by
        // Home.tsx/CustomerSite.tsx, not by AdminSidebarBundle), so there's no
        // shared parent state to lift -- broadcasting via CustomEvent matches
        // this codebase's existing cross-component sync pattern (see
        // 'stripe-connect-updated' above). ImageGallery listens for this and
        // updates its own editPrice state immediately, no reload needed.
        window.dispatchEvent(new CustomEvent('property-price-updated', {
          detail: { price_per_night: propFields.price_per_night !== '' ? parseFloat(propFields.price_per_night) : 0 },
        }));

        // Note: properties table is updated by the update-property edge function above (service role key, bypasses RLS).
        // The direct supabase.update above was overwriting property_headline with '' on every save — removed.

        // Also update onboarding_data so sidebar re-load picks up the new name/slug
        // and property_headline for the GetSite popup flow
        await supabase
          .from('onboarding_data')
          .update({ property_name: liveWebsiteName, slug: liveSlug, property_headline: propFields.property_headline ?? null })
          .eq('user_id', user.id);
      } else if (canManageProperty && !propertyId) {
        console.warn('[AdminSidebar handleSave] No propertyId — skipping property save');
      }
      if (user) {
        await supabase.from('profiles').update({ full_name: contactFields.full_name || null, phone_number: contactFields.phone_number || null }).eq('id', user.id);
      }
      if (canManageProperty && propFields.title) setPropertyTitle(propFields.title);

      // NOTE: Data saves are now independent of code deploys.
      // The published site reads fresh data from Supabase on every load —
      // no redeploy needed when editing site name, headline, description, etc.
      // Use "Republish Site" only when deploying actual React code changes.

      // Autosave (silent) keeps what the user is typing: no reload of the form, no exit from edit mode.
      if (!silent) await loadData();
      else baselineRef.current = JSON.stringify({ propFields, seoFields });
    } catch (err) {
      console.error('Save failed', err);
      if (silent) setAutosaveError(err instanceof Error ? err.message : String(err));
      else alert('Save failed: ' + (err instanceof Error ? err.message : err));
    } finally { if (!silent) setIsEditing(false); setSaving(false); }
  };

  const handlePublishFromSidebar = async (verifiedSubscription = false) => {
    if (!user) { setPublishError('Not signed in.'); return; }
    if (!property?.id) { setPublishError('No property found. Please reload.'); return; }
    // Publishing (going live) now requires an active subscription -- Stripe payment
    // moved here from GetSite.tsx's old "Create Draft Site" button so users can see
    // their draft before paying. If they're not subscribed yet, send them to the
    // Billing section to pick a plan instead of deploying for free. `verifiedSubscription`
    // lets the post-checkout-return effect below re-call this once it has confirmed
    // payment directly with Stripe, without waiting on React state to catch up.
    // (David, 2026-09-21.)
    if (!hasSubscription && !verifiedSubscription) {
      sessionStorage.setItem('pending_publish_property_id', property.id);
      setOpenSection('subscription');
      setPublishError('Choose a plan below to publish your site.');
      return;
    }
    setPublishLoading(true);
    setPublishError(null);
    try {

      // Reload fresh property data from DB
      const { data: freshProp } = await supabase
        .from('properties')
        .select('title, address, description, hero_image, images, bedrooms, beds, bathrooms, max_guests, slug, property_headline')
        .eq('id', property.id)
        .single();

      const websiteName = sessionStorage.getItem('popup_website_name') || freshProp?.title || property?.title || 'My Property';
      const slug = sessionStorage.getItem('popup_website_name')
        ? sessionStorage.getItem('popup_website_name')!.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-')
        : (property?.slug || websiteName.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-'));


      // Use the existing property — don't create a new DB record every publish
      const existingPropertyId = property.id;
      const existingSlug = property.slug || slug;
      // Bare domain, NOT www: the shared bundle's script/link tags
      // (baked into every property's index.html by the SPA template)
      // are hardcoded to //propbook.pro/dev/assets/... with no www. A
      // page served from www.propbook.pro trying to load that script is
      // a cross-origin request as far as the browser is concerned --
      // module scripts enforce CORS, there are no CORS headers on that
      // static file, so it silently fails and the page never renders.
      // Bare domain keeps the redirect same-origin with its own assets.
      const siteUrl = `https://sidebooker.com/props/${existingSlug}`;
      sessionStorage.setItem('popup_site_url', siteUrl);

      // Persist AI/SEO file toggles to sessionStorage so they survive page reloads
      try {
        sessionStorage.setItem('seo_file_toggles', JSON.stringify({
          generate_robots_txt: seoFields.generate_robots_txt,
          generate_sitemap_xml: seoFields.generate_sitemap_xml,
          generate_llms_txt: seoFields.generate_llms_txt,
          generate_faq_ai_txt: seoFields.generate_faq_ai_txt,
        }));
      } catch (err) {
        console.warn('[sidebar publish] Failed to persist SEO toggles:', err);
      }

      const seoFileToggles = {
        generate_robots_txt: seoFields.generate_robots_txt,
        generate_sitemap_xml: seoFields.generate_sitemap_xml,
        generate_llms_txt: seoFields.generate_llms_txt,
        generate_faq_ai_txt: seoFields.generate_faq_ai_txt,
      };

      // Deploy via edge function → deploy-react-upload.php → Mac Mini SSH → rsync
      // This is the correct path: builds React app on Mac Mini and rsyncs to Hostinger
      let deployError: string | null = null;
      try {
        const deployResult = await duplicateSiteAfterPayment(existingSlug, existingPropertyId, seoFileToggles);
        console.log('[sidebar publish] ✅ Deploy result:', deployResult);
        if (deployResult.deployUrl) {
          sessionStorage.setItem('popup_site_url', deployResult.deployUrl);
        }
      } catch (deployErr) {
        console.error('[sidebar publish] Deploy failed:', deployErr);
        deployError = deployErr instanceof Error ? deployErr.message : String(deployErr);
        setPublishError('Deploy failed: ' + deployError + '. Please try again or contact support.');
        setPublishLoading(false);
        return;
      }

      // Reload sidebar data
      loadData();
      loadConnectData();
      loadSubscriptionData();

      setPublishError(null);
      // Redirect to the newly published site with ?published=1 so CustomerSite shows the
      // share popup (shows for 3s, then retracts back into the nav Share icon — David confirmed
      // he wants this animation, just clarifying after initially disliking something about it).
      (window as any).__PROPERTY_DATA__ = null; window.location.replace(siteUrl + "?published=1&t=" + Date.now());
    } catch (err) {
      console.error('[sidebar publish] Error:', err);
      setPublishError(err instanceof Error ? err.message : 'Publish failed. Please try again.');
    } finally {
      setPublishLoading(false);
    }
  };

  // After redirecting to Stripe checkout from the gate above, Stripe always sends the
  // browser back to this same page with ?paid=true&session_id=... (App.tsx strips the
  // query string and, when pending_publish_property_id is set, deliberately does NOT
  // reopen GetSite -- see App.tsx). Verify the checkout session directly against Stripe
  // (via stripe-subscription's get_session action) rather than trusting
  // profiles.stripe_subscription_status, which only updates via the subscription webhook
  // -- and don't gate this on it lagging or failing. Then finish the publish.
  useEffect(() => {
    const pendingPropertyId = sessionStorage.getItem('pending_publish_property_id');
    const sessionId = sessionStorage.getItem('stripe_session_id');
    if (!pendingPropertyId || !sessionId || !property?.id || pendingPropertyId !== property.id) return;
    (async () => {
      try {
        const session = await getSession();
        const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/stripe-subscription`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY },
          body: JSON.stringify({ action: 'get_session', session_id: sessionId }),
        });
        const data = await res.json();
        const paidOk = data.status === 'complete' || data.sub_status === 'active' || data.subscription?.status === 'active';
        if (!paidOk) return;

        // David: this is the step that went missing when Stripe checkout moved from
        // "Create Draft Site" (old GetSite.tsx) to "Publish" (here). The old ?paid
        // handler promoted the account to role:'admin' right after verifying payment --
        // that's what turned a guest sidebar into an admin one. Nothing in the new
        // publish flow (this effect or handlePublishFromSidebar) was doing that
        // anymore, so nobody who paid and published through the new flow ever became
        // an admin. Restoring it here, in the same place verification now happens.
        // Security 2026-12-25: role/website_live are set server-side (save-site-records);
        // the browser can no longer write them. Just refresh the session/user.
        if (user?.id) {
          await supabase.auth.refreshSession();
          await refreshUser();
        }

        sessionStorage.removeItem('pending_publish_property_id');
        sessionStorage.removeItem('stripe_session_id');
        sessionStorage.removeItem('stripe_paid_returning');
        setPublishError(null);
        loadSubscriptionData();
        // David 2026-09-22: the "Welcome to <site> — continue designing via the Edit
        // button, publish/republish via the sidebar" onboarding modal used to show
        // right after Stripe when checkout lived in GetSite.tsx. It got orphaned when
        // checkout moved here (see stability-plan-2026-09-22.md item 5) — GetSite's
        // modal only fires from its own "save as draft" path now, which this flow
        // never touches. Flagging it here, read by Layout.tsx's ?published=1 handler
        // (the redirect below survives as sessionStorage across the full-page nav),
        // so first-time publishers see it again instead of just the share popup.
        sessionStorage.setItem('show_publish_welcome', '1');
        handlePublishFromSidebar(true);
      } catch (err) {
        console.error('[auto-publish-after-subscribe] session verification failed:', err);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [property?.id]);

  const handleUpdateBookingStatus = async (bookingId: string, status: 'approved' | 'denied', reason?: string) => {
    if (!user || user.role !== 'admin') return;
    setBookingsLoading(true);
    setBookingError(null);
    try {
      // David 2026-10-22: "the actual address of the property must be visible
      // in the guest booking... We might have to make sure that the address
      // has been entered for a booking to be accepted." Without a property
      // address there's nothing to show the guest once approved, so refuse
      // to approve (deny still goes through -- no address is needed to turn
      // a booking down) until the admin adds one in the Website/Location section.
      // David 2026-10-22 (same day): "Allow coordinates to work as an address
      // in our system if needed as my vacation rental doesn't have an address
      // as it's off grid." LocationMap.tsx already lets an owner save either
      // a street address OR lat/long coordinates (location_type) -- either
      // one counts as "has a location on file" here.
      if (status === 'approved') {
        const bookingToApprove = bookings.find(b => b.id === bookingId);
        const bookingProperty = bookingToApprove?.property;
        const hasAddress = !!bookingProperty?.address?.trim();
        const hasCoordinates = bookingProperty?.location_type === 'coordinates'
          && bookingProperty?.latitude != null && bookingProperty?.longitude != null;
        if (!hasAddress && !hasCoordinates) {
          setBookingsLoading(false);
          setBookingError('This property has no address or coordinates on file yet -- add one in Website settings before approving bookings, so the guest can be told where to go.');
          return;
        }
      }
      // Auth-hold flow: capture the guest's held payment on approval, or release it
      // on denial, before flipping the booking's status. A booking with no payment
      // intent yet (guest never reached payment) comes back as { skipped: true }
      // and this still proceeds.
      const { data: paymentResult, error: fnError } = await supabase.functions.invoke('capture-booking-payment', {
        body: { bookingId, action: status === 'approved' ? 'capture' : 'cancel' },
      });
      if (fnError || paymentResult?.error) {
        throw new Error((await describeInvokeError(fnError, paymentResult)) || 'Payment update failed');
      }

      const { error } = await supabase.from('bookings').update({ status, updated_at: new Date().toISOString(), ...(reason ? { denial_reason: reason } : {}) }).eq('id', bookingId);
      if (error) throw error;

      // David 2026-10-18: this approve/deny path captured or released the
      // payment correctly but never told the guest -- the main /admin
      // dashboard's approve/deny already emails the guest, this sidebar
      // version (used on individual property sites) silently didn't.
      // Brought it in line so both admin UIs behave the same way.
      const booking = bookings.find(b => b.id === bookingId);
      if (booking) {
        const emailData = {
          booking: {
            start_date: booking.start_date,
            end_date: booking.end_date,
            guest_count: booking.guest_count,
            total_price: booking.total_price,
            special_requests: booking.special_requests,
          },
          user: booking.user,
          property: booking.property,
        };
        if (status === 'approved') {
          EmailNotificationService.sendBookingApprovedEmail(emailData).catch(err =>
            console.error('Failed to send approval email:', err));
          EmailNotificationService.sendIdRequestEmail(emailData).catch(err =>
            console.error('Failed to send ID request email:', err));
          // David/Claude 2026-10-25: cleaner auto-notification, gated inside
          // sendCleanerNotificationEmail itself on the Management section's
          // toggle + a cleaner email being set.
          EmailNotificationService.sendCleanerNotificationEmail(emailData).catch(err =>
            console.error('Failed to send cleaner notification email:', err));
        } else {
          EmailNotificationService.sendBookingDenialEmail({ ...emailData, denialReason: reason }).catch(err =>
            console.error('Failed to send denial email:', err));
        }
      }

      await loadData();
    } catch (err) { setBookingError(errorMessage(err, 'Failed to update booking')); } finally { setBookingsLoading(false); }
  };

  const handleRefund = async (bookingId: string) => {
    if (!user || user.role !== 'admin') return;
    setBookingsLoading(true);
    try {
      const session = await getSession();
      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/process-refund`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY }, body: JSON.stringify({ bookingId }) });
      if (!response.ok) { const e = await response.json(); throw new Error(e.error || 'Refund failed'); }
      await loadData();
    } catch (err) { setBookingError(err instanceof Error ? err.message : 'Refund failed'); throw err; } finally { setBookingsLoading(false); }
  };

  // David/Claude 2026-12-20: "I did not want to trigger a refund when it
  // cancels. I would want hosts to take care of that themselves." This is
  // deliberately plain -- no Stripe call at all, just frees the dates. The
  // existing "Process Refund" button/flow above is still there, unchanged,
  // for whenever a host does want to issue one.
  const handleCancelBooking = async (bookingId: string) => {
    if (!user || (user.role !== 'admin' && !canManageProperty)) return;
    setBookingsLoading(true);
    try {
      const { error } = await supabase.from('bookings').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('id', bookingId);
      if (error) throw error;
      await loadData();
    } catch (err) { setBookingError(errorMessage(err, 'Failed to cancel booking')); } finally { setBookingsLoading(false); }
  };

  const toggleSection = (section: Section) => {
    if (section === 'bookings') { onClose(); navigate('/admin'); return; }
    if (section === 'edit') { setIsEditing(prev => !prev); return; }
    const next = openSection === section ? null : section;
    setOpenSection(next);
    if (next === 'banking') loadConnectData();
    if (next === 'subscription') loadSubscriptionData();
  };

  // Live preview: broadcast page-content edits as they are typed (Home / CustomerSite merge them
  // into their property state, which ImageGallery and LocationMap already render from).
  useEffect(() => {
    if (!canManageProperty || baselineRef.current === null) return;
    const num = (v: string) => (v !== '' && !isNaN(parseFloat(v)) ? parseFloat(v) : null);
    window.dispatchEvent(new CustomEvent('property-updated', { detail: {
      title: propFields.title || undefined,
      property_headline: propFields.property_headline || undefined,
      address: propFields.address || null,
      latitude: num(propFields.latitude),
      longitude: num(propFields.longitude),
      location_type: propFields.location_type,
      price_per_night: num(propFields.price_per_night) ?? undefined,
      bedrooms: num(propFields.bedrooms) ?? undefined,
      beds: num(propFields.beds) ?? undefined,
      bathrooms: num(propFields.baths) ?? undefined,
      max_guests: num(propFields.max_guests) ?? undefined,
    } }));
  }, [propFields]);

  // Page-content sections are always editable for people who can manage the property.
  const contentEditing = canManageProperty ? true : isEditing;

  // Autosave when focus leaves a field inside the sidebar's page-content sections.
  const handleSectionBlur = () => {
    if (!canManageProperty || saving || baselineRef.current === null) return;
    if (JSON.stringify({ propFields, seoFields }) === baselineRef.current) return;
    setAutosaveError(null);
    handleSave({ silent: true });
  };
  // Toggles and other non-text changes never blur a field, so also save shortly after any change.
  const handleSaveRef = useRef(handleSave);
  handleSaveRef.current = handleSave;
  useEffect(() => {
    if (!canManageProperty || baselineRef.current === null) return;
    if (JSON.stringify({ propFields, seoFields }) === baselineRef.current) return;
    const t = setTimeout(() => {
      if (baselineRef.current !== null && JSON.stringify({ propFields, seoFields }) !== baselineRef.current) {
        handleSaveRef.current({ silent: true });
      }
    }, 1500);
    return () => clearTimeout(t);
  }, [propFields, seoFields]);
  const handleSectionFocus = () => {
    if (baselineRef.current === null) baselineRef.current = JSON.stringify({ propFields, seoFields });
  };

  const navItems: { key: Section; label: string }[] = canManageProperty
    ? [
        { key: 'property', label: 'Property' },
        { key: 'management', label: 'Management' },
        { key: 'website', label: 'Website' },
        { key: 'wifi', label: 'Guestlist' },
        ...(WALKTHROUGH_ENABLED ? [{ key: 'walkthrough' as Section, label: 'Walkthrough' }] : []),
        { key: 'seo', label: 'SEO' },
        { key: 'contact', label: 'Contact' },
        { key: 'promotion', label: 'Promotion' },
        { key: 'subscription', label: 'Subscription' },
        // David 2026-12-28: payout/banking comes after the subscription is done.
        { key: 'banking', label: 'Banking' },
      ]
    : [
        { key: 'contact', label: 'Contact' },
      ];

  const mockBooking: NextBooking = { guestName: 'Sarah Johnson', location: 'Surf House Baja, Ensenada', guestCount: 4, nights: 5, startDay: 14, endDay: 19, month: 'JUN', status: 'approved' };
  const displayBooking = mockMode ? mockBooking : nextBooking;
  const displayUser = user ?? (mockMode ? { email: 'david@example.com', full_name: 'David', role: 'admin' } as Profile : null);

  if (!displayUser) return null;

  // Property isolation: show locked state when:
  // - Non-admin visiting a property they don't own (isAccessDenied from loadData guard), OR
  // - Non-admin whose URL slug doesn't match any of their properties
  // Admins bypass this during the migration period.
  const showLockedState = isAccessDenied || (!isAdmin && !isCurrentSlugOwnedByUser);
  if (showLockedState) {
    return (
      <>
        {isOpen && <div className="sidebar-overlay" onClick={onClose} />}
        <div className={`sidebar-panel ${isOpen ? 'translate-x-0' : 'translate-x-full'}`}>
          <div className="sidebar-header">
            <h1 className="hero-title hero-title-edit">🔒 Not Your Property</h1>
            <button onClick={onClose} className="sidebar-btn-close"><X className="h-6 w-6" /></button>
          </div>
          <div className="sidebar-content" style={{ padding: '2rem 1.5rem', textAlign: 'center' }}>
            <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>🔒</div>
            <h2 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '0.5rem' }}>You don't have admin access here</h2>
            <p style={{ color: '#6b7280', fontSize: '0.9rem', marginBottom: '1.5rem' }}>
              This property belongs to another account. Go to your own property, or log out to view this site as a guest.
            </p>
            <button
              className="sidebar-btn-edit"
              style={{ width: '100%', background: '#3b82f6' }}
              onClick={goToMyProperty}
            >
              Go to My Property →
            </button>
            {/* David 2026-09-22: this popup used to leave someone logged into the wrong
                account with no way to actually see the page they came here for -- "Go to My
                Property" only helps if that's what they wanted; it doesn't let them view THIS
                site. Every subscriber gets role:'admin' now (see AGENTS.md / stability plan),
                so this triggers a lot in normal testing/dev with multiple test accounts.
                Logging out unmounts AdminSidebar entirely (App.tsx gates it on `user`), which
                is exactly what lets this same page render as a normal guest view. */}
            <button
              className="sidebar-btn-edit"
              style={{ width: '100%', background: 'transparent', color: '#6b7280', border: '1px solid #e5e7eb', marginTop: '0.75rem' }}
              onClick={async () => { await signOut(); onClose(); }}
            >
              Log Out to View This Site
            </button>
          </div>
        </div>
      </>
    );
  }

  const isPending = displayBooking?.status === 'pending';
  const hasStripeAccount = !!(connectData?.account_id);
  const hasWebsite = !!(property?.site_url || sidebarPropertyDataRef.current?.site_url);
  const hasEmail = !!displayUser.email;
  // hasSubscription: check subscriptionData from Stripe API first, then fall back to user profile
  // (profile is updated immediately after Stripe payment; Stripe API may lag or require customer ID)
  const profileSubStatus = (user as any)?.stripe_subscription_status;
  const hasSubscription = subscriptionData?.status === 'active' || profileSubStatus === 'active' || profileSubStatus === 'trialing';
  // Effective subscription plan: from Stripe API or profile
  const effectivePlan = subscriptionData?.plan || (user as any)?.stripe_subscription_plan;
  // David 2026-10-23: "Launch Progress" card (was "Website Credentials") --
  // all 4 items done = nothing left to launch. Drives the card's auto
  // collapse/expand, its title ("Launch Progress" vs "Website Live"), and
  // the Publish button's opacity below.
  const allLaunchItemsComplete = hasStripeAccount && hasWebsite && hasEmail && hasSubscription;
  // David 2026-12-28: payout bank is the LAST launch step, after the subscription, and
  // publishing does not require it -- so the Publish button looks ready without it.
  const readyToPublish = hasWebsite && hasEmail && hasSubscription;
  // Auto-collapse the Launch Progress card once everything is done (and
  // re-open it if something that was complete becomes incomplete again,
  // e.g. a subscription lapses) -- the chevron below still lets the user
  // toggle it manually at any time regardless of this.
  useEffect(() => {
    setShowCredentials(!allLaunchItemsComplete);
  }, [allLaunchItemsComplete]);

  const myOwnProperty = userProperties[0];

  // David: one-site-per-login limit (mirrors GetSite.tsx / GuestSidebar.tsx) --
  // Growth plan allows 2 sites, Starter (default) allows 1.
  const SITE_LIMIT_BY_PLAN: Record<string, number> = { starter: 1, growth: 2 };
  const siteLimit = SITE_LIMIT_BY_PLAN[effectivePlan || 'starter'] ?? 1;
  // David 2026-10-22: "I had reached my limit although I didn't actually
  // publish a site. I just previewed one." userProperties includes drafts
  // (status: 'draft') -- only a PUBLISHED one (status: 'active') should
  // count against the plan limit, same fix as GetSite.tsx/GuestSidebar.tsx.
  const atSiteLimit = userProperties.filter(p => p.status === 'active').length >= siteLimit;

  return (
    <>
      {/* David: "signed in as AI (an admin), saw AI's own property's copy on
          surfhousebaja's page" -- heads-up only, never a hard lock. Admins
          must keep full, uninterrupted access to any property for migration/
          site-building work; this just tells them their own account is tied
          to a different property, in case landing here wasn't intentional. */}
      {showPropertyConflict && myOwnProperty && (
        <div className="auth-modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) { dismissedConflictSlugRef.current = currentSlug; setShowPropertyConflict(false); } }}>
          <div className="auth-modal">
            <button
              className="popup-close"
              aria-label="Close"
              onClick={() => { dismissedConflictSlugRef.current = currentSlug; setShowPropertyConflict(false); }}
            >
              <X className="h-5 w-5" />
            </button>
            <h1 className="hero-title hero-title-edit">Property conflict</h1>
            <p style={{ marginBottom: '1.25rem' }}>
              Your account is associated with <strong>{myOwnProperty.name || myOwnProperty.title}</strong>. Do you want to go there instead?
            </p>
            <button
              className="btn"
              style={{ width: '100%', marginBottom: '0.5rem' }}
              onClick={() => { setShowPropertyConflict(false); goToMyProperty(); }}
            >
              Go to {myOwnProperty.name || myOwnProperty.title}
            </button>
            <p>
              <button
                type="button"
                className="popup-link"
                onClick={() => { dismissedConflictSlugRef.current = currentSlug; setShowPropertyConflict(false); }}
              >
                Stay here and keep editing this property
              </button>
            </p>
            {/* David 2026-09-22: "I thought we were saying log out to visit
                this site" -- his original ask ("go to the site you're
                logged in on or log out of account, then they can visit")
                applies here too, not just the hard-lock showLockedState
                screen below. Admins still keep "stay and edit" (they need
                uninterrupted access for migration work, see
                showPropertyConflict above), but logging out is now offered
                as a third way to just view ravenswortha14-type properties
                as a guest instead of bouncing to their own site. */}
            <p style={{ marginTop: '0.5rem' }}>
              <button
                type="button"
                className="popup-link"
                style={{ color: '#9ca3af' }}
                onClick={async () => { await signOut(); setShowPropertyConflict(false); }}
              >
                Log out to view this site as a guest
              </button>
            </p>
          </div>
        </div>
      )}
      {isOpen && <div className="sidebar-overlay" onClick={onClose} />}
      <div className={`sidebar-panel ${isOpen ? 'translate-x-0' : 'translate-x-full'}`}>
        {/* Header */}
        <div className="sidebar-header">
          <h1 className="hero-title hero-title-edit">Profile</h1>
          <div className="sidebar-header-actions">
            {(!isAccessDenied || isAdmin) && <button onClick={() => isEditing ? handleSave() : setIsEditing(true)} disabled={saving} className="sidebar-btn-edit">{isEditing ? <Check className="h-4 w-4" /> : <Edit2 className="h-4 w-4" />}<span>{saving ? 'Saving...' : isEditing ? 'Done' : 'Edit'}</span></button>}
            {isEditing && <button onClick={() => setIsEditing(false)} className="sidebar-btn-cancel inline-flex-row"><X className="h-4 w-4" /><span className="btn-text">Cancel</span></button>}
            <button onClick={onClose} className="sidebar-btn-close"><X className="h-6 w-6" /></button>
          </div>
        </div>

        <div className="sidebar-content">
          {/* Migration period warning: admin viewing another user's property */}
          {isAccessDenied && isAdmin && (
            <div style={{ background: '#fef3c7', border: '1px solid #f59e0b', borderRadius: 8, padding: '10px 14px', marginBottom: 12, fontSize: '0.8rem', color: '#92400e' }}>
              ⚠️ <strong>Migration mode:</strong> You&apos;re viewing a property you don&apos;t own. Edits here affect that property directly.
            </div>
          )}
          {/* Next Booking Card */}
          <div className="sb-next-booking">
            <button onClick={() => setBookingCardOpen(prev => !prev)} className="w-full text-left p-4" style={{ width: '100%', textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer' }}>
              {bookingsLoading && !displayBooking ? (
                <div className="flex justify-center py-3"><InlineLoader /></div>
              ) : displayBooking ? (
                <div className="flex items-center justify-between">
                  <div className="flex-1 flex flex-col justify-center space-y-1 text-center pr-3">
                    <p className="sb-booking-guest">{displayBooking.guestName}</p>
                    {displayBooking.location && <p className="sb-booking-location">{displayBooking.location}</p>}
                    <p className="sb-booking-meta-row">{displayBooking.guestCount} {displayBooking.guestCount === 1 ? 'Guest' : 'Guests'} · {displayBooking.nights} Night{displayBooking.nights !== 1 ? 's' : ''}</p>
                    <div className="flex justify-center">
                      <span className={`sb-booking-status ${isPending ? 'is-pending' : 'is-approved'}`}>
                        {isPending ? <Clock className="h-4 w-4" /> : <Check className="h-4 w-4" />}
                        {displayBooking.status.charAt(0).toUpperCase() + displayBooking.status.slice(1)}
                      </span>
                    </div>
                  </div>
                  {/* David 2026-10-19: tightened the gap to the chevron (was gap-2)
                      and dropped the chevron's own implicit padding (h-5 w-5 -> h-4
                      w-4, no extra wrapper) so the date card can sit closer to it --
                      frees up width for the guest/location text to its left, which
                      was wrapping more than it needed to. */}
                  <div className="flex items-center gap-0.5 flex-shrink-0">
                    <div className="booking-callout flex-shrink-0">
                      <div className="callout-top"><p className="callout-start-num">{displayBooking.startDay}</p></div>
                      <div className="callout-mid"><p className="callout-end-num">{displayBooking.endDay}</p></div>
                      <div className={`callout-month ${isPending ? 'is-pending' : 'is-approved'}`}><span>{displayBooking.month}</span></div>
                    </div>
                    {bookingCardOpen ? <ChevronDown className="h-4 w-4 text-gray-500" /> : <ChevronRight className="h-4 w-4 text-gray-500" />}
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between py-2">
                  <p className="body-on-light">No upcoming bookings</p>
                  {bookingCardOpen ? <ChevronDown className="h-5 w-5 text-gray-500" /> : <ChevronRight className="h-5 w-5 text-gray-500" />}
                </div>
              )}
            </button>
            {bookingCardOpen && (
              <div className="border-t border-gray-200">
                {/* David 2026-10-19: was `bookingError ? <error> : <UserBookings/>` --
                    a failed approve/deny/refund on ONE booking hid every other
                    booking in the list behind the error text instead of just
                    reporting the failure. Now the error shows as a banner above
                    the list, which always still renders. */}
                {bookingError && <p className="text-sm text-red-600 p-4">{bookingError}</p>}
                <UserBookings bookings={sortedBookings} onUpdateStatus={handleUpdateBookingStatus} onRefund={handleRefund} onCancelBooking={handleCancelBooking} canManageProperty={canManageProperty} />
              </div>
            )}
          </div>

          {/* Launch Progress card — admin only. Was "Website Credentials" with
              a permanent X-to-dismiss close; David 2026-10-23: renamed, made
              a proper disclosure (chevron, not a dismiss), auto-collapses once
              everything is done (allLaunchItemsComplete effect above), and the
              Publish button now lives outside the collapsible body so it's
              always visible even when the card above it is collapsed. */}
          {canManageProperty && (
            <div className="sb-credentials">
              <button
                onClick={() => setShowCredentials(v => !v)}
                // marginRight: -4px -- .sb-credentials already has 8px of its
                // own padding (vs. the nav section chevrons below, which sit
                // directly in .sidebar-content with only .sb-nav-btn's 4px) --
                // this pulls the chevron back out those 4px so it lines up
                // with the nav section arrows underneath it.
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', background: 'none', border: 'none', cursor: 'pointer', padding: 0, marginRight: -4, marginBottom: showCredentials ? 12 : 0 }}
              >
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider" style={{ margin: 0 }}>
                  {allLaunchItemsComplete ? 'Website Live' : 'Launch Progress'}
                </p>
                {showCredentials ? <ChevronDown className="h-4 w-4 text-gray-400" /> : <ChevronRight className="h-4 w-4 text-gray-400" />}
              </button>

              {showCredentials && (
                <>
                  <div className="sb-credential-row">
                    <div className="sb-credential-label"><StatusDot ok={hasEmail} /><p className={hasEmail ? 'sb-credential-name font-bold text-green-500' : 'sb-credential-name'}>{displayUser.email}</p></div>
                  </div>
                  <div className="sb-credential-row">
                    <div className="sb-credential-label"><StatusDot ok={hasWebsite} /><p className={hasWebsite ? 'sb-credential-name font-bold text-green-500' : 'sb-credential-name'}>{(property?.site_url || sidebarPropertyDataRef.current?.site_url) ? new URL(property?.site_url || sidebarPropertyDataRef.current?.site_url).pathname.slice(1) : 'No site published yet'}</p></div>
                  </div>
                  <div className="sb-credential-row">
                    <div className="sb-credential-label"><StatusDot ok={hasSubscription} /><p className={hasSubscription ? 'sb-credential-name font-bold text-green-500' : 'sb-credential-name'}>Live Subscription</p></div>
                  </div>
                  <div className="sb-credential-row">
                    <div className="sb-credential-label"><StatusDot ok={hasStripeAccount} /><p className={hasStripeAccount ? 'sb-credential-name font-bold text-green-500' : 'sb-credential-name'}>Add Payout Bank Account</p></div>
                    {hasStripeAccount && connectData && !connectData.details_submitted && <p className="sb-credential-name" style={{ color: '#f59e0b', fontSize: '0.75rem' }}>Onboarding pending</p>}
                  </div>
                </>
              )}

              {/* PUBLISH SITE button — stays visible at all times (David: "I like
                  it to help the user track their progress"); opacity itself
                  signals whether all 4 Launch Progress items are done yet.
                  Side padding 12px on top of .sb-credentials' own 8px matches
                  the "Get your own booking website" / site-limit button's
                  total 20px+20px inset from the sidebar edge, so the two
                  buttons read as the same width. */}
              <div style={{ marginTop: showCredentials ? 16 : 0, paddingLeft: 12, paddingRight: 12 }}>
                <button
                  onClick={() => handlePublishFromSidebar()}
                  disabled={publishLoading || !property?.id}
                  style={{
                    width: '100%',
                    padding: '10px 16px',
                    backgroundColor: '#16a34a',
                    color: '#fff',
                    border: 'none',
                    borderRadius: 8,
                    fontWeight: 600,
                    fontSize: '0.9rem',
                    cursor: publishLoading || !property?.id ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    opacity: publishLoading ? 0.7 : (readyToPublish ? 1 : 0.3),
                    transition: 'opacity 0.2s ease',
                  }}
                >
                  {publishLoading
                    ? 'Publishing...'
                    // David 2026-10-21: "Once you have paid a subscription, in the
                    // sidebar your Publish Now button should turn to Re-publish Site."
                    // hasSubscription already drives the "Live Subscription" credential
                    // dot above -- same signal, reused here.
                    : (!hasWebsite ? 'Publish Site' : (hasSubscription ? 'Re-publish Site' : 'Publish Now'))}
                </button>
                {publishError && (
                  <p style={{ fontSize: '0.75rem', color: '#dc2626', marginTop: 6 }}>{publishError}</p>
                )}
              </div>
            </div>
          )}

          {autosaveError && <p style={{ fontSize: '0.75rem', color: '#dc2626', margin: '4px 12px' }}>Autosave failed: {autosaveError}</p>}

          {/* Nav sections */}
          <div>
            {navItems.map(({ key, label }) => (
              <div key={key} className="sb-nav-section">
                <button onClick={() => toggleSection(key)} className="sb-nav-btn">
                  <span className="sb-nav-btn-label">
                    {label}
                    {key === 'subscription' && hasSubscription && (
                      <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', backgroundColor: '#22c55e', marginLeft: 6, verticalAlign: 'middle', flexShrink: 0 }} />
                    )}
                  </span>
                  {openSection === key ? <ChevronDown className="h-5 w-5 text-gray-400" /> : <ChevronRight className="h-5 w-5 text-gray-400" />}
                </button>
                {openSection === key && (
                  <div className="sb-section-body" onFocusCapture={handleSectionFocus} onBlurCapture={handleSectionBlur}>
                    {key === 'property' && <PropertySection property={property ?? sidebarPropertyDataRef.current} imageCount={(property ?? sidebarPropertyDataRef.current)?.images?.length ?? propFields.bedrooms ? imageCount : 0} isEditing={contentEditing} fields={propFields} onChange={setPropFields} />}
                    {key === 'management' && <ManagementSection isEditing={contentEditing} fields={propFields} onChange={setPropFields} effectivePlan={effectivePlan} />}
                    {key === 'website' && <WebsiteSection serverIp={property?.server_ip ?? sidebarPropertyDataRef.current?.server_ip} siteUrl={property?.site_url ?? sidebarPropertyDataRef.current?.site_url} websiteName={property?.name ?? sidebarPropertyDataRef.current?.name ?? property?.title ?? sidebarPropertyDataRef.current?.title} propertySlug={property?.slug ?? sidebarPropertyDataRef.current?.slug} propertyId={property?.id ?? sidebarPropertyDataRef.current?.id} effectivePlan={effectivePlan} customDomain={property?.custom_domain ?? sidebarPropertyDataRef.current?.custom_domain} customDomainStatus={property?.custom_domain_status ?? sidebarPropertyDataRef.current?.custom_domain_status} customDomainError={property?.custom_domain_error ?? sidebarPropertyDataRef.current?.custom_domain_error} />}
                    {key === 'wifi' && <WifiGuestsPanel property={property ?? sidebarPropertyDataRef.current} />}
                    {key === 'walkthrough' && <WalkthroughPanel property={property ?? sidebarPropertyDataRef.current} effectivePlan={effectivePlan} />}
                    {key === 'seo' && <SeoSection fields={seoFields} onChange={setSeoFields} images={property?.images ?? sidebarPropertyDataRef.current?.images} isEditing={contentEditing} />}
                    {key === 'contact' && <ContactSection user={displayUser} isEditing={isEditing} fields={contactFields} onChange={setContactFields} userProperties={userProperties} activeProperty={activeProperty} showPropertySwitcher={showPropertySwitcher} setShowPropertySwitcher={setShowPropertySwitcher} handleSwitchProperty={handleSwitchProperty} />}
                    {key === 'banking' && <BankingSection connectData={connectData} connectLoading={connectLoading} connectOnboarding={connectOnboarding} payoutLoading={payoutLoading} payoutSuccess={payoutSuccess} onOnboard={handleConnectOnboard} onRequestPayout={handleRequestPayout} />}
                    {key === 'promotion' && <PromotionSection effectivePlan={effectivePlan} />}
                    {key === 'subscription' && <SubscriptionSection
                      subscription={subscriptionData || (hasSubscription ? { id: '', status: profileSubStatus as 'active' | 'trialing', plan: effectivePlan || 'starter', amount: 0, interval: '', current_period_end: null, cancel_at_period_end: false } : null)}
                      loading={subLoading} checkoutLoading={checkoutLoading} onSubscribe={handleSubscribeCheckout} />}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Get your own booking website — visible to all users */}
          <div style={{ padding: '12px 20px 5px' }}>
            <button
              onClick={() => { (window as any).__openGetSite?.(); window.setTimeout(() => onClose(), 0); }}
              aria-disabled={atSiteLimit}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                width: '100%',
                padding: '10px 16px',
                /* David: "make the get your own booking website button val-col" --
                   val-color (brand color, see .val-color in index.css) instead of
                   a filled brand background. */
                backgroundColor: 'transparent',
                color: 'var(--brand)',
                border: '1px solid var(--brand)',
                borderRadius: 8,
                fontWeight: 600,
                fontSize: '0.9rem',
                textDecoration: 'none',
                cursor: 'pointer',
                // David: "once you have one site you can't get another with the same
                // login, the get site button should be disabled" -- stays clickable
                // (it opens the upgrade-to-Growth offer in the popup) but reads as
                // reached-limit rather than a plain CTA.
                opacity: atSiteLimit ? 0.55 : 1,
              }}
            >
              {atSiteLimit ? 'Site limit reached — Upgrade →' : 'Get your own booking website →'}
            </button>
          </div>

          {/* Sign out */}
          <div className="flex justify-center">
            <button onClick={async () => { await signOut(); onClose(); }} className="sidebar-signout">
              <LogOut className="h-4 w-4" /><span>Sign Out</span>
            </button>
          </div>
        </div>
      </div>

    </>
  );
}