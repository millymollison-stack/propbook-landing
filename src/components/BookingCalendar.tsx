import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { DayPicker, DateRange } from 'react-day-picker';
import { format, parseISO, addDays, differenceInCalendarDays } from 'date-fns';
import { Calendar, Lock, AlertCircle, Ban, Check, Clock, X } from 'lucide-react';
import type { Booking, BlockedDate } from '../types';
import { useAuth } from '../store/auth';

import { EmailNotificationService } from '../services/emailService';
import { supabase } from '../lib/supabase';
import { PaymentForm } from './PaymentForm';
// Round 6: removed `import 'react-day-picker/dist/style.css'` — this was the actual
// root cause of the header/date-grid misalignment David flagged (tried to fix 20
// times). <DayPicker disableDefaultStyles> already tells the library not to inject
// its own default inline styles, but that prop does NOT stop an explicit CSS import
// like this one from still loading react-day-picker's bundled style.css. That
// stylesheet sets `.rdp-day { display: flex; max-width: 40px; ... }` (a block-level,
// fixed-width box) which silently fought every custom override below and in
// index.css: text-align:center on the wide 14.2857%-wide <td>/<th> columns has no
// effect on a block-level child, so every day-number button stayed pinned to the
// LEFT edge of its column while the header text centered normally -- producing the
// exact drift in David's screenshot. The custom styles prop below plus index.css's
// .rdp-* rules already re-implement everything this app actually needs, so the
// import was just dead weight left over from before disableDefaultStyles was added.

interface BookingCalendarProps {
  bookings: Booking[];
  blockedDates: BlockedDate[];
  propertyId: string;
  // David/Claude 2026-10-25: weekend_price/cleaning_fee read straight off the
  // property prop (full Property object, just narrowly typed here before)
  // rather than threading two more top-level props through Home.tsx/
  // CustomerSite.tsx -- see calculateTotalPrice below.
  property: { id: string; title: string; weekend_price?: number | null; cleaning_fee?: number | null; owner_id?: string | null };
  pricePerNight: number;
  maxGuests: number;
  // David 2026-10-27: "blocks interactions for guests" during a property's
  // 30-day post-cancellation deletion countdown -- CustomerSite.tsx/Home.tsx
  // pass this when property.scheduled_deletion_at is set, in the future,
  // and the viewer isn't the owner. Short-circuits the whole component to a
  // calm notice instead of trying to thread a disabled state through every
  // handler (date select, block dates, submit) -- fewer places to miss.
  bookingsBlocked?: boolean;
  onBookingSubmit: (booking: {
    start_date: string;
    end_date: string;
    guest_count: number;
    total_price: number;
    special_requests?: string;
  }) => Promise<void>;
}

interface BookingConfirmation {
  checkIn: string;
  checkOut: string;
  guests: number;
  totalPrice: number;
  specialRequests?: string;
  adminContact?: {
    name: string;
    email: string;
    phone?: string;
  };
}

export function BookingCalendar({
  bookings,
  blockedDates,
  propertyId,
  property,
  pricePerNight,
  maxGuests,
  bookingsBlocked
}: BookingCalendarProps) {
  const [numberOfMonths, setNumberOfMonths] = useState(1);
  const [selected, setSelected] = useState<DateRange | undefined>();
  const [guestCount, setGuestCount] = useState(1);
  const [specialRequests, setSpecialRequests] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isBookingMode, setIsBookingMode] = useState(true);
  const [blockReason, setBlockReason] = useState('');
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [bookingConfirmation, setBookingConfirmation] = useState<BookingConfirmation | null>(null);
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [createdBookingId, setCreatedBookingId] = useState<string | null>(null);
  const [bookingAmount, setBookingAmount] = useState(0);
  const [bookingDates, setBookingDates] = useState<{ from: Date; to: Date } | null>(null);
  const [liabilityAccepted, setLiabilityAccepted] = useState(false);
  // David/Claude 2026-10-26: "didn't see any cleaning fee added to the
  // booking either, it's set to $50" -- root cause was that the `property`
  // prop here can still be CustomerSite.tsx's baked window.__PROPERTY_DATA__
  // snapshot (generated at publish time, before weekend_price/cleaning_fee
  // existed on this property) for however long it takes that page's own
  // background "correction" fetch to land and merge the live columns in --
  // a real race on a guest who opens the calendar and books fast. Rather
  // than depend on that unrelated page ever finishing in time, fetch the
  // three pricing fields straight from `properties` ourselves as soon as
  // this component mounts, and prefer these over the possibly-stale prop
  // values everywhere a price actually gets calculated or charged.
  const [freshPricing, setFreshPricing] = useState<{ price_per_night: number | null; weekend_price: number | null; cleaning_fee: number | null } | null>(null);
  useEffect(() => {
    let cancelled = false;
    supabase.from('properties').select('price_per_night, weekend_price, cleaning_fee').eq('id', propertyId).maybeSingle()
      .then(({ data, error: fetchErr }) => {
        if (cancelled || fetchErr || !data) return;
        setFreshPricing({
          price_per_night: data.price_per_night != null ? Number(data.price_per_night) : null,
          weekend_price: data.weekend_price != null ? Number(data.weekend_price) : null,
          cleaning_fee: data.cleaning_fee != null ? Number(data.cleaning_fee) : null,
        });
      }).catch(() => {});
    return () => { cancelled = true; };
  }, [propertyId]);
  const effectivePricePerNight = freshPricing?.price_per_night ?? pricePerNight;
  const effectiveWeekendPrice = freshPricing ? freshPricing.weekend_price : property.weekend_price;
  const effectiveCleaningFee = freshPricing ? freshPricing.cleaning_fee : property.cleaning_fee;
  // David/Claude 2026-12-26: stay rules (minimum nights + a held cleaning day), set in the
  // sidebar's Management section. Enforced here for guests and again by a DB trigger.
  const [minStay, setMinStay] = useState(1);
  const [turnoverBuffer, setTurnoverBuffer] = useState(false);
  const [stayNote, setStayNote] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    supabase.from('properties').select('min_stay_nights, turnover_buffer').eq('id', propertyId).maybeSingle()
      .then(({ data }) => {
        if (cancelled || !data) return;
        setMinStay(Math.max(1, Number((data as any).min_stay_nights) || 1));
        setTurnoverBuffer(!!(data as any).turnover_buffer);
      }).catch(() => {});
    return () => { cancelled = true; };
  }, [propertyId]);
  const authTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { user } = useAuth();
  // David/Claude 2026-12-20: "I just blocked some dates as user g1 on
  // surfhousebaja. G1 is not the admin." g1 is role:'admin' -- every
  // paying subscriber gets that platform-wide (see AGENTS.md/stability
  // plan) because g1 owns their OWN property -- but this check had no
  // per-property scoping, so that same global flag let g1 block/unblock
  // dates on *any* property's live calendar, surfhousebaja included, not
  // just the one they actually own. Same class of bug already fixed
  // elsewhere for the same reason (App.tsx's property-conflict modal,
  // emailService.ts's host-contact lookup) -- CustomerSite.tsx already
  // computes this correctly for its own purposes (auth.user.id ===
  // property.owner_id) but never passed it down here, where this
  // component had its own, unscoped, role-only copy. Scoped to ownership
  // of *this* property instead.
  const isAdmin = !!(user && property?.owner_id && user.id === property.owner_id);
  const [adminProfile, setAdminProfile] = useState<any>(null);
  // David 2026-09-22: fix for "calendar doesn't show yellow/red after booking" —
  // the `bookings` array is a prop fetched once by the parent page; this component's
  // own insert (needed so we have the booking id before payment) never told the parent
  // to refetch, so the calendar kept rendering the stale pre-booking `bookings` prop
  // until a full page reload. We now merge newly-created bookings in locally so the
  // calendar updates immediately, regardless of whether/when the parent refetches.
  const [localBookings, setLocalBookings] = useState<Booking[]>([]);

  // David/Claude 2026-12-09: "I blocked dates as admin and it didn't work" --
  // it DID work (confirmed 5 duplicate inserts in the DB from repeated
  // clicking), the UI just never showed anything happened: no success
  // message, no error surfaced in this section either, and `blockedDates` is
  // a prop the parent never refetches -- so a real admin had no way to tell
  // a block succeeded short of reloading the page, and kept re-clicking.
  // Same fix pattern as localBookings above: merge new blocks in locally so
  // the calendar greys them out immediately, regardless of the parent prop.
  const [localBlockedDates, setLocalBlockedDates] = useState<BlockedDate[]>([]);
  const [blockSuccess, setBlockSuccess] = useState(false);

  // David/Claude 2026-12-13: clicking a blocked (grey) date now shows a
  // popup with the reason it was blocked, plus an admin-only "Unblock"
  // link -- fixes "I blocked the wrong date and can't unblock it". Lists
  // every blocked_dates row covering that day (not just the first) since
  // the 2026-12-09 duplicate-insert bug above can leave more than one row
  // covering the same date.
  const [blockedPopup, setBlockedPopup] = useState<BlockedDate[] | null>(null);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);
  const [unblockError, setUnblockError] = useState<string | null>(null);
  const [removedBlockedIds, setRemovedBlockedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    loadAdminProfile();
  }, [property.id]);

  const loadAdminProfile = async () => {
    try {
      // David/Claude 2026-10-24: this used to query `host_contact` filtered only
      // by role='admin' with no property scoping -- on a platform with more than
      // one admin-role profile it just grabbed whichever sorted first and showed
      // THAT as "your host" regardless of which property this booking is for.
      // Fixed to look up the actual owner of THIS property via the
      // property_host_contact view (properties.owner_id join profiles).
      const { data: hostProfile, error } = await supabase
        .from('property_host_contact')
        .select('*')
        .eq('property_id', property.id)
        .single();

      if (error) throw error;
      setAdminProfile(hostProfile);
    } catch (err) {
      console.error('Failed to load host profile:', err);
    }
  };

  useEffect(() => {
    const handleResize = () => {
      setNumberOfMonths(1);
    };

    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Open the existing login popup 2 seconds after both dates are selected, if not logged in
  useEffect(() => {
    if (authTimerRef.current) clearTimeout(authTimerRef.current);
    if (selected?.from && selected?.to && !user) {
      authTimerRef.current = setTimeout(() => { window.dispatchEvent(new CustomEvent('open-auth', { detail: { mode: 'signup' } })); }, 2000);
    }
    return () => { if (authTimerRef.current) clearTimeout(authTimerRef.current); };
  }, [selected, user]);

  const allBookings = localBookings.length
    ? [...bookings, ...localBookings.filter(lb => !bookings.some(b => b.id === lb.id))]
    : bookings;

  const approvedBookings = allBookings
    .filter(booking => booking.status === 'approved')
    .map(booking => ({
      from: parseISO(booking.start_date),
      to: parseISO(booking.end_date)
    }));

  const pendingBookings = allBookings
    .filter(booking => booking.status === 'pending')
    .map(booking => ({
      from: parseISO(booking.start_date),
      to: parseISO(booking.end_date)
    }));

  const allBlockedDates = (localBlockedDates.length
    ? [...blockedDates, ...localBlockedDates.filter(lb => !blockedDates.some(b => b.id === lb.id))]
    : blockedDates
  ).filter(b => !removedBlockedIds.has(b.id));

  const blockedRanges = allBlockedDates.map(blocked => ({
    from: parseISO(blocked.start_date),
    to: parseISO(blocked.end_date)
  }));

  // David/Claude 2026-12-20: blocked days were in `disabled` unconditionally,
  // which stops react-day-picker from firing onDayClick on them at all --
  // the library skips click handling for disabled days before our own
  // isAdmin/blocked checks in onDayClick ever run. That's why clicking a
  // blocked date to unblock it did nothing, silently, even when properly
  // signed in as the property admin: there was nothing to click. Guests
  // still can't select/book a blocked range (unchanged), but an admin now
  // needs blocked days to stay clickable so the unblock popup can open.
  // Cleaning day: with the buffer on, the day after each approved stay's last night can't
  // start a new stay, and the day before an approved stay can't be a new stay's last night.
  const bufferDays: Date[] = (!isAdmin && turnoverBuffer)
    ? approvedBookings.flatMap(r => [addDays(r.to, 1), addDays(r.from, -1)])
    : [];

  const disabledDays = [
    { before: new Date() },
    ...approvedBookings, // Only approved bookings block dates
    ...bufferDays,
    ...(isAdmin ? [] : blockedRanges)
  ];

  const isDayUnavailable = (d: Date) => {
    const t = d.getTime();
    if (t < new Date().setHours(0, 0, 0, 0)) return true;
    const hit = (r: { from: Date; to: Date }) => t >= r.from.getTime() && t <= r.to.getTime();
    return approvedBookings.some(hit) || blockedRanges.some(hit) || bufferDays.some(b => b.getTime() === t);
  };

  // Guests: a range shorter than the minimum stay extends to the minimum, with a short reason.
  const handleSelect = (range: DateRange | undefined) => {
    setStayNote(null);
    if (!isAdmin && range?.from && range?.to && minStay > 1) {
      const nights = differenceInCalendarDays(range.to, range.from) + 1;
      if (nights < minStay) {
        const newTo = addDays(range.from, minStay - 1);
        for (let d = new Date(range.from); d <= newTo; d = addDays(d, 1)) {
          if (isDayUnavailable(d)) {
            setStayNote(`This property has a ${minStay}-night minimum stay, and those dates don't leave ${minStay} free nights. Please pick a later start date.`);
            setSelected(undefined);
            return;
          }
        }
        setSelected({ from: range.from, to: newTo });
        setStayNote(`This property has a ${minStay}-night minimum stay, so your stay was extended to ${minStay} nights (check-out ${format(addDays(newTo, 1), 'MMM d')}).`);
        return;
      }
    }
    setSelected(range);
  };

  const modifiers = {
    approved: approvedBookings,
    pending: pendingBookings, // Pending bookings show as yellow but don't block selection
    blocked: blockedRanges,
    selected: selected?.from && selected?.to ? {
      from: selected.from,
      to: selected.to
    } : undefined
  };

  const modifiersStyles = {
    approved: { backgroundColor: '#FCA5A5', color: '#7F1D1D', fontWeight: 600 },
    pending: { backgroundColor: '#FCD34D', color: '#78350F', fontWeight: 600 },
    blocked: { backgroundColor: '#9CA3AF', color: '#FFFFFF', fontWeight: 600 },
    // Brighter selection blue (David, Round 6) -- was the pale #93C5FD/#1E3A8A pair.
    selected: { backgroundColor: '#3B82F6', color: '#FFFFFF', fontWeight: 600 }
  };

  // David/Claude 2026-10-25: weekend_price (set in the Management sidebar
  // section) overrides price_per_night for Friday & Saturday nights, and
  // cleaning_fee is added once per booking, not per night -- "Add the
  // cleaning fee once to all booking prices." Shared by calculateTotalPrice
  // and the Confirm Booking breakdown below so they can never disagree.
  const getNightsBreakdown = () => {
    if (!selected?.from || !selected?.to) return { regularNights: 0, weekendNights: 0, totalNights: 0 };
    const totalNights = Math.ceil((selected.to.getTime() - selected.from.getTime()) / (1000 * 60 * 60 * 24)) + 1;
    const hasWeekendPrice = !!effectiveWeekendPrice;
    if (!hasWeekendPrice) return { regularNights: totalNights, weekendNights: 0, totalNights };
    let weekendNights = 0;
    const cursor = new Date(selected.from);
    for (let i = 0; i < totalNights; i++) {
      const dow = cursor.getDay(); // 5 = Friday, 6 = Saturday
      if (dow === 5 || dow === 6) weekendNights++;
      cursor.setDate(cursor.getDate() + 1);
    }
    return { regularNights: totalNights - weekendNights, weekendNights, totalNights };
  };

  const calculateTotalPrice = () => {
    if (!selected?.from || !selected?.to) return 0;
    const { regularNights, weekendNights } = getNightsBreakdown();
    const weekendPrice = effectiveWeekendPrice || effectivePricePerNight;
    const basePrice = (regularNights * effectivePricePerNight) + (weekendNights * weekendPrice);
    const guestFee = guestCount > 2 ? (guestCount - 2) * 10 : 0;
    const cleaningFee = effectiveCleaningFee || 0;
    return basePrice + guestFee + cleaningFee;
  };

  const handleBookingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    console.log('[BookingCalendar] Book Now clicked');

    if (!selected?.from || !selected?.to) {
      console.log('[BookingCalendar] No dates selected');
      return;
    }

    if (isBookingMode && !liabilityAccepted) {
      setError('Please agree to the liability waiver before booking.');
      return;
    }

    console.log('[BookingCalendar] Selected dates:', selected.from, selected.to);
    console.log('[BookingCalendar] User:', user);

    setLoading(true);
    setError(null);

    // Safety timeout: reset loading after 10s in case payment form doesn't appear
    if (loadingTimerRef.current) clearTimeout(loadingTimerRef.current);
    loadingTimerRef.current = setTimeout(() => {
      console.log('[BookingCalendar] Loading timeout — resetting state');
      setLoading(false);
    }, 10000);

    try {
      const totalPrice = calculateTotalPrice();
      console.log('[BookingCalendar] Total price:', totalPrice);

      const bookingData = {
        start_date: format(selected.from, 'yyyy-MM-dd'),
        end_date: format(selected.to, 'yyyy-MM-dd'),
        guest_count: guestCount,
        total_price: totalPrice,
        special_requests: specialRequests.trim() || undefined
      };

      console.log('[BookingCalendar] Creating booking with data:', bookingData);

      const { data: newBooking, error: bookingError } = await supabase
        .from('bookings')
        .insert({
          property_id: propertyId,
          user_id: user!.id,
          ...bookingData,
          status: 'pending',
          payment_status: 'unpaid'
        })
        .select()
        .single();

      console.log('[BookingCalendar] Booking creation result:', { newBooking, bookingError });

      if (bookingError) {
        console.error('[BookingCalendar] Booking error:', bookingError);
        throw bookingError;
      }

      console.log('[BookingCalendar] Booking created successfully:', newBooking.id);

      setLocalBookings(prev => [...prev, newBooking]);
      setCreatedBookingId(newBooking.id);
      setBookingAmount(totalPrice);
      setBookingDates({ from: selected.from, to: selected.to });

      console.log('[BookingCalendar] Setting showPaymentForm to true');
      setShowPaymentForm(true);
      if (loadingTimerRef.current) { clearTimeout(loadingTimerRef.current); loadingTimerRef.current = null; }
      setLoading(false);

      console.log('[BookingCalendar] State updated, payment form should show');

      // Host "New Booking Request" email is sent from handlePaymentSuccess,
      // only after the guest's card hold succeeds (not at row creation).
    } catch (err: any) {
      console.error('[BookingCalendar] Booking submission error:', err);
      console.error('[BookingCalendar] Error details:', err.message, err.code);
      if (loadingTimerRef.current) { clearTimeout(loadingTimerRef.current); loadingTimerRef.current = null; }
      setError(`Failed to submit booking: ${err.message || 'Please try Again'}`);
      setLoading(false);
    }
  };

  const handlePaymentSuccess = async () => {
    setShowPaymentForm(false);

    // David 2026-10-19: "add the booking to the sidebar for both admin and
    // guest ... like it did before" -- neither GuestSidebar nor
    // AdminSidebarBundle had any way of knowing a new booking had just been
    // made, so a sidebar that was already open kept showing its
    // last-loaded list until manually closed and reopened. Both now listen
    // for this and refetch when it's for the property they're showing.
    window.dispatchEvent(new CustomEvent('booking-created', { detail: { propertyId: property.id } }));

    const bookingData = await supabase
      .from('bookings')
      .select('*')
      .eq('id', createdBookingId)
      .single();

    if (bookingData.data) {
      const confirmedBookingEmailData = {
        booking: {
          start_date: bookingData.data.start_date,
          end_date: bookingData.data.end_date,
          guest_count: bookingData.data.guest_count,
          total_price: bookingData.data.total_price,
          special_requests: bookingData.data.special_requests
        },
        user: user!,
        property
      };

      // David 2026-10-18: this used to fire the "Booking Confirmed" email and
      // the ID-on-file follow-up right here -- but this fires the instant the
      // guest's card is AUTHORIZED, not when the host approves. Now that
      // create-payment-intent uses capture_method: "manual", a successful
      // confirmCardPayment here only means the card is held, not charged.
      // Tell the guest that, not that they're confirmed. The real
      // "confirmed" email (and the ID-on-file follow-up) now fire from the
      // host-approval path once the hold is actually captured.
      // Host is only notified once the card hold has succeeded (not when the booking row is created).
      EmailNotificationService.sendBookingRequestEmail(confirmedBookingEmailData).then(() => {
        console.log('Host booking request email sent successfully');
      }).catch((emailError) => {
        console.error('Failed to send host booking email:', emailError);
      });

      EmailNotificationService.sendBookingPaymentHeldEmail(confirmedBookingEmailData).then(() => {
        console.log('Payment-held email sent successfully');
      }).catch((emailError) => {
        console.error('Failed to send payment-held email:', emailError);
      });
    }

    setBookingConfirmation({
      checkIn: bookingData.data ? format(parseISO(bookingData.data.start_date), 'PPP') + ' at 3:00 PM' : '',
      checkOut: bookingData.data ? format(addDays(parseISO(bookingData.data.end_date), 1), 'PPP') + ' at 11:00 AM' : '',
      guests: bookingData.data?.guest_count || 0,
      totalPrice: bookingData.data?.total_price || 0,
      specialRequests: bookingData.data?.special_requests,
      adminContact: adminProfile ? {
        name: adminProfile.full_name || 'Property Manager',
        email: adminProfile.email || '',
        phone: adminProfile.phone_number
      } : undefined
    });
    setShowConfirmation(true);

    setSelected(undefined);
    setGuestCount(1);
    setSpecialRequests('');
    setBookingDates(null);
  };

  const handlePaymentError = (error: string) => {
    setError(`Payment failed: ${error}. Please try again or contact support.`);
    setShowPaymentForm(false);
    if (bookingDates) {
      setSelected({ from: bookingDates.from, to: bookingDates.to });
    }
  };

  // Finds every blocked_dates row (not just the first) covering a given
  // calendar day, so the popup can surface duplicates to unblock
  // individually.
  const findBlockedDatesForDay = (day: Date): BlockedDate[] => {
    const d = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    return allBlockedDates.filter(b => {
      const s = parseISO(b.start_date);
      const e = parseISO(b.end_date);
      const sd = new Date(s.getFullYear(), s.getMonth(), s.getDate());
      const ed = new Date(e.getFullYear(), e.getMonth(), e.getDate());
      return d >= sd && d <= ed;
    });
  };

  const handleUnblockDates = async (blockedId: string) => {
    setUnblockingId(blockedId);
    setUnblockError(null);
    try {
      const { error: deleteError } = await supabase.from('blocked_dates').delete().eq('id', blockedId);
      if (deleteError) throw deleteError;
      setRemovedBlockedIds(prev => new Set(prev).add(blockedId));
      setLocalBlockedDates(prev => prev.filter(b => b.id !== blockedId));
      setBlockedPopup(prev => {
        if (!prev) return prev;
        const next = prev.filter(b => b.id !== blockedId);
        return next.length ? next : null;
      });
    } catch (err) {
      console.error('Failed to unblock dates:', err);
      setUnblockError('Failed to unblock. Please try again.');
    } finally {
      setUnblockingId(null);
    }
  };

  const handleBlockDates = async () => {
    if (!selected?.from || !selected?.to || !isAdmin) return;

    setLoading(true);
    setError(null);
    setBlockSuccess(false);

    try {
      const { data: newBlock, error: blockError } = await supabase
        .from('blocked_dates')
        .insert({
          property_id: propertyId,
          start_date: format(selected.from, 'yyyy-MM-dd'),
          end_date: format(selected.to, 'yyyy-MM-dd'),
          reason: blockReason.trim() || null
        })
        .select()
        .single();

      if (blockError) throw blockError;

      setLocalBlockedDates(prev => [...prev, newBlock]);
      setBlockSuccess(true);
      setTimeout(() => setBlockSuccess(false), 4000);
      setSelected(undefined);
      setBlockReason('');
    } catch (err) {
      console.error('Failed to block dates:', err);
      setError('Failed to block dates. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // David: the admin toggle's "true" state means Blocking is the active
  // follow-up flow; everyone else (and admins left in Booking mode) gets the
  // normal booking follow-up. Single source of truth so the two popups
  // (date-picker title + confirmation modal) can never disagree again.
  const isBlockingFollowUp = isAdmin && !isBookingMode;

  if (bookingsBlocked) {
    return (
      <div className="space-y-6">
        <div className="p-6 sb-panel-bg rounded-lg shadow booking-calendar-outer text-center">
          <p className="body-on-light">
            Bookings are temporarily paused for this property. Please check back soon, or
            {' '}<a href="mailto:hello@propbook.pro" className="underline">contact us</a> if you need any help.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="p-2 sm:p-4 sb-panel-bg rounded-lg shadow booking-calendar-outer">
        {/* David: more space above the title, less below (like the Confirm
            Your Booking modal's title spacing), and the admin toggle button
            shortened + made small/text-style like the sidebar Edit button so
            it stops squishing the title. Round 2: "remove the extra space
            under the title -- 20px between the title and the month below is
            fine" -- mb-2 (8px) bumped to a flat 20px.
            Round 3: David -- screenshot showing a huge gap under this title
            and the button sitting well off its baseline. Root cause: this
            h1 was the one .hero-title-edit use in the whole project that
            wasn't ALSO paired with .booking-modal-title (every other use --
            the booking/confirmation modal titles, the Photos modal, the
            review modal -- already resets margin/padding to 0 with it) --
            so this one alone was inheriting the generic h1{}
            rule's margin-bottom:30px + padding-bottom:25px, 55px of blank
            box that both pushed the row much taller than the text itself
            and threw items-end's "shared bottom edge" off the title's real
            baseline by that same 55px. Adding .booking-modal-title here
            fixes both at once. On top of that, cut mb-[20px] by 70% per
            David's ask, now that it's the only deliberate spacing value
            left in this gap. */}
        {/* David: the Booking/Blocking toggle button didn't sit on the
            title's baseline -- .hero-title-edit's transform-origin:bottom
            scaleY stretches its glyphs upward from the box's own bottom
            edge, so items-center (aligning box middles) put the button's
            small text noticeably higher than where the title visually
            reads. items-end lines both up on that shared bottom edge --
            now that the h1's own margin/padding bug above is fixed, that
            shared bottom edge actually sits on the title's real baseline. */}
        <div className="flex justify-between items-end mb-[6px] pt-4 pl-1">
          <h1 className="hero-title-edit booking-modal-title">
            {isBlockingFollowUp ? 'Block Dates' : 'Select your dates'}
          </h1>
          {isAdmin && (
            <button
              onClick={() => {
                setIsBookingMode(!isBookingMode);
                setSelected(undefined);
              }}
              className="sidebar-btn-edit"
            >
              {isBookingMode ? 'Blocking' : 'Booking'}
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <DayPicker
            mode="range"
            className="booking-calendar w-full"
            disableDefaultStyles
            selected={selected}
            onSelect={handleSelect}
            disabled={disabledDays}
            numberOfMonths={numberOfMonths}
            fromDate={new Date()}
            modifiers={modifiers as any}
            modifiersStyles={modifiersStyles}
            onDayClick={(day: Date, dayModifiers: any) => {
              if (!isAdmin || !dayModifiers.blocked) return;
              const matches = findBlockedDatesForDay(day);
              if (matches.length) setBlockedPopup(matches);
            }}
            onDayMouseEnter={(day: Date, dayModifiers: any, e: React.MouseEvent) => {
              if (!isAdmin || !dayModifiers.blocked) return;
              const matches = findBlockedDatesForDay(day);
              if (!matches.length) return;
              const reasons = matches.map(m => m.reason).filter(Boolean) as string[];
              (e.currentTarget as HTMLElement).title = reasons.length ? `Blocked: ${reasons.join('; ')}` : 'Blocked';
            }}
            styles={{
              root: { width: '100%', paddingRight: '8px' },
              months: { width: '100%' },
              month: { width: '100%' },
              caption: { 
                paddingLeft: '0px',
                paddingRight: '8px',
                marginBottom: '16px' /* David: "add another 10px below the month" -- was 6px */
              },
              caption_label: {
                textAlign: 'left',
                paddingLeft: '0px',
                // David: "font size increase by 25% on all the elements
                // except the title and the key text" -- this had no
                // explicit size (inherited the ambient 16px), so it's
                // pinned here first so the +25% has a real base to work
                // from: 16px * 1.25 = 20px.
                fontSize: '20px'
              },
              nav: {
                paddingRight: '0px'
              },
              table: { 
                width: '100%', 
                maxWidth: '100%',
                paddingRight: '8px'
              },
              head_row: { width: '100%' },
              head_cell: { 
                width: '14.28%', 
                textAlign: 'center',
                paddingLeft: '0px'
              },
              row: { width: '100%' },
              cell: { 
                width: '14.28%', 
                textAlign: 'center',
                paddingLeft: '0px'
              },
              day: {
                // Round 6 follow-up: David — "make the selection and other
                // circle color indicator 30% smaller in size" (was 100% of
                // the cell, i.e. filling the whole 14.28%-wide column).
                width: '70%',
                height: 'auto',
                minHeight: '28px',
                aspectRatio: '1',
                // David: "font size increase by 25%" -- clamp(12px,2.5vw,16px) * 1.25.
                fontSize: 'clamp(15px, 3.125vw, 20px)',
                textAlign: 'center'
              },
              // Brighter selection blue (David, Round 6) -- was the pale
              // #93C5FD/#1E3A8A pair; matches the modifiersStyles.selected above.
              day_range_middle: {
                backgroundColor: '#3B82F6 !important',
                color: '#FFFFFF !important'
              },
              day_range_start: {
                backgroundColor: '#3B82F6 !important',
                color: '#FFFFFF !important',
                borderTopRightRadius: '0 !important',
                borderBottomRightRadius: '0 !important'
              },
              day_range_end: {
                backgroundColor: '#3B82F6 !important',
                color: '#FFFFFF !important',
                borderTopLeftRadius: '0 !important',
                borderBottomLeftRadius: '0 !important'
              }
            } as any}
            components={{
              HeadCell: ({ ...props }: any) => (
                <th 
                  {...props} 
                  style={{ 
                    ...props.style, 
                    textAlign: 'center',
                    width: '14.28%'
                  }} 
                />
              )
            } as any}
          />
        </div>

        {/* David: "add another 10px below ... the day of the month numbers"
            -- was mt-4 (16px) between the calendar grid and this key/legend
            row, now 26px. */}
        <div className="mt-[26px] flex flex-wrap gap-4 text-sm">
          <div className="flex items-center space-x-2">
            <div className="w-4 h-4 bg-red-300 rounded" />
            <span className="text-xs text-gray-600 whitespace-nowrap">Booked</span>
          </div>
          <div className="flex items-center space-x-2">
            <div className="w-4 h-4 bg-amber-300 rounded" />
            <span className="text-xs text-gray-600 whitespace-nowrap">Pending</span>
          </div>
          <div className="flex items-center space-x-2">
            <div className="w-4 h-4 bg-gray-400 rounded" />
            <span className="text-xs text-gray-600 whitespace-nowrap">Blocked</span>
          </div>
          <div className="flex items-center space-x-2">
            <div className="w-4 h-4 bg-blue-300 rounded" />
            <span className="text-xs text-gray-600 whitespace-nowrap">Selected</span>
          </div>
        </div>
        {!isAdmin && (minStay > 1 || turnoverBuffer) && (
          <p className="text-xs text-gray-500 mt-2">
            {minStay > 1 ? `Minimum stay: ${minStay} nights.` : ''}
            {minStay > 1 && turnoverBuffer ? ' ' : ''}
            {turnoverBuffer ? 'The day after each stay is held for cleaning.' : ''}
          </p>
        )}
        {stayNote && !selected?.to && (
          <p className="text-xs text-amber-600 mt-2">{stayNote}</p>
        )}
      </div>

      {selected?.from && selected?.to && createPortal(
        <div className="fixed inset-0 z-[9997] overflow-y-auto" aria-labelledby="booking-modal-title" role="dialog" aria-modal="true">
          <div className="flex items-center justify-center min-h-screen p-4 text-center">
            <div
              className="fixed inset-0 bg-gray-500 bg-opacity-75 backdrop-blur-sm transition-opacity"
              aria-hidden="true"
              onClick={() => setSelected(undefined)}
            />
            <div className="inline-block align-middle sb-panel-bg rounded-lg text-left overflow-hidden shadow-xl transform transition-all w-full max-w-[400px] modal-panel-light">
          <button
            type="button"
            onClick={() => setSelected(undefined)}
            aria-label="Close"
            className="popup-close"
          >
            <X className="h-5 w-5" />
          </button>
          <h2 id="booking-modal-title" className="hero-title-edit booking-modal-title">
            {isBlockingFollowUp ? 'Block These Dates' : 'Confirm Your Booking'}
          </h2>
          {/* David: "blocking dates and booking dates have their follow up
              popups mixed up" -- this modal used to always render the full
              booking form (guest count, pricing, special requests, liability
              waiver, Book Now button) no matter which mode was active, with
              the block section just tacked on below it when blocking. Now
              the booking-only content only renders in booking mode, and the
              block-only content only renders in blocking mode -- never both. */}
          {isBlockingFollowUp ? (
            <div className="booking-modal-grid">
              <div className="booking-modal-col-left">
                <p className="booking-modal-checkin">Check-in: {format(selected.from, 'PPP')} at 3:00 PM</p>
                <p className="booking-modal-checkout">Check-out: {format(addDays(selected.to, 1), 'PPP')} at 11:00 AM</p>
              </div>
              <div className="booking-modal-col-right">
                {error && (
                  <div className="rounded-md bg-red-50 p-4">
                    <div className="flex">
                      <AlertCircle className="h-5 w-5 text-red-400" />
                      <p className="ml-3 text-sm text-red-700">{error}</p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="booking-modal-grid">
              <div className="booking-modal-col-left">
                <p className="booking-modal-checkin">Check-in: {format(selected.from, 'PPP')} at 3:00 PM</p>
                <p className="booking-modal-checkout">Check-out: {format(addDays(selected.to, 1), 'PPP')} at 11:00 AM</p>
                {stayNote && (
                  <p className="text-xs text-amber-600 mt-1">{stayNote}</p>
                )}
                <div className="booking-modal-guest-row">
                  <label className="booking-modal-label">Guests</label>
                  <select id="guestCount" value={guestCount} onChange={(e) => setGuestCount(parseInt(e.target.value))} className="booking-modal-select">
                    {Array.from({ length: maxGuests }, (_, i) => i + 1).map(num => (
                      <option key={num} value={num}>{num}</option>
                    ))}
                  </select>
                </div>
                <div className="booking-modal-pricing">
                  {/* David 2026-10-18: was "Base price: $1 nights x $220" --
                      the $ belongs on the per-night price, not the night
                      count, and "1 nights" needed to say "night" singular.
                      David/Claude 2026-10-25: split into a regular-nights line
                      and a weekend-nights line whenever a weekend price is
                      set and the stay actually includes a Friday/Saturday,
                      instead of mislabeling the whole stay at one rate. */}
                  {(() => {
                    const { regularNights, weekendNights } = getNightsBreakdown();
                    if (weekendNights === 0) {
                      return (
                        <p className="booking-modal-detail">
                          {`Base price: ${regularNights} ${regularNights === 1 ? 'night' : 'nights'} × $${effectivePricePerNight}`}
                        </p>
                      );
                    }
                    const weekendPrice = effectiveWeekendPrice || effectivePricePerNight;
                    return (
                      <>
                        {regularNights > 0 && (
                          <p className="booking-modal-detail">
                            {`Base price: ${regularNights} ${regularNights === 1 ? 'night' : 'nights'} × $${effectivePricePerNight}`}
                          </p>
                        )}
                        <p className="booking-modal-detail">
                          {`Weekend price: ${weekendNights} ${weekendNights === 1 ? 'night' : 'nights'} × $${weekendPrice}`}
                        </p>
                      </>
                    );
                  })()}
                  {guestCount > 2 && (
                    <p className="booking-modal-detail">
                      Additional guest fee: {guestCount - 2} × $10 = ${(guestCount - 2) * 10}
                    </p>
                  )}
                  {!!effectiveCleaningFee && (
                    <p className="booking-modal-detail">
                      Cleaning fee: ${effectiveCleaningFee}
                    </p>
                  )}
                  <p className="booking-modal-total">Total: ${calculateTotalPrice()}</p>
                </div>
              </div>
              <div className="booking-modal-col-right">
                <div className="booking-modal-special-requests">
                  <label className="booking-modal-label">
                    Special Requests (Optional)
                  </label>
                  <textarea
                    id="specialRequests"
                    value={specialRequests}
                    onChange={(e) => setSpecialRequests(e.target.value)}
                    rows={3}
                    className="sb-input-light"
                    placeholder="Any special requirements or requests?"
                  />
                </div>
                <label className="booking-liability-row">
                  <input
                    type="checkbox"
                    id="liabilityWaiver"
                    checked={liabilityAccepted}
                    onChange={(e) => setLiabilityAccepted(e.target.checked)}
                    className="booking-liability-checkbox"
                  />
                  <span className="booking-liability-text">
                    I release the property owner from all liability in the event of injury while staying at the property.
                  </span>
                </label>
                {error && (
                  <div className="rounded-md bg-red-50 p-4">
                    <div className="flex">
                      <AlertCircle className="h-5 w-5 text-red-400" />
                      <p className="ml-3 text-sm text-red-700">{error}</p>
                    </div>
                  </div>
                )}
                {!user ? (
                  <button
                    onClick={() => { const event = new CustomEvent('open-auth', { detail: { mode: 'signup' } }); window.dispatchEvent(event); }}
                    className="booking-modal-submit-btn w-full"
                  >
                    <Lock className="h-5 w-5" />
                    <span>Sign in to Book</span>
                  </button>
                ) : (
                  <button
                    onClick={handleBookingSubmit}
                    disabled={loading || !liabilityAccepted}
                    className="booking-modal-submit-btn"
                  >
                    <Calendar className="h-5 w-5" />
                    <span>{loading ? 'Processing...' : 'Book Now'}</span>
                  </button>
                )}
              </div>
            </div>
          )}
          {isBlockingFollowUp && (
            <div className="booking-modal-block-section">
              <div>
                <label htmlFor="blockReason" className="label-on-light">
                  Reason (Optional)
                </label>
                <textarea
                  id="blockReason"
                  value={blockReason}
                  onChange={(e) => setBlockReason(e.target.value)}
                  rows={3}
                  className="sb-input-light"
                  placeholder="Enter reason for blocking these dates"
                />
              </div>
              {error && (
                <div className="rounded-md bg-red-50 p-4">
                  <div className="flex">
                    <AlertCircle className="h-5 w-5 text-red-400" />
                    <p className="ml-3 text-sm text-red-700">{error}</p>
                  </div>
                </div>
              )}
              {blockSuccess && (
                <div className="rounded-md bg-green-50 p-4">
                  <p className="text-sm text-green-700">Dates blocked.</p>
                </div>
              )}
              <button
                type="button"
                onClick={handleBlockDates}
                disabled={loading}
                className="booking-modal-submit-btn booking-modal-block-btn"
              >
                <Ban className="h-5 w-5" />
                <span>{loading ? 'Blocking...' : 'Block Dates'}</span>
              </button>
            </div>
          )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* David/Claude 2026-12-13: blocked-date info popup -- admin-only,
          triggered by onDayClick above. Same modal chrome as the
          booking/blocking popup (modal-panel-light, popup-close,
          booking-modal-title) for a consistent look. */}
      {isAdmin && blockedPopup && createPortal(
        <div className="fixed inset-0 z-[9997] overflow-y-auto" aria-labelledby="blocked-date-modal-title" role="dialog" aria-modal="true">
          <div className="flex items-center justify-center min-h-screen p-4 text-center">
            <div
              className="fixed inset-0 bg-gray-500 bg-opacity-75 backdrop-blur-sm transition-opacity"
              aria-hidden="true"
              onClick={() => { setBlockedPopup(null); setUnblockError(null); }}
            />
            <div className="inline-block align-middle sb-panel-bg rounded-lg text-left overflow-hidden shadow-xl transform transition-all w-full max-w-[400px] modal-panel-light">
              <button
                type="button"
                onClick={() => { setBlockedPopup(null); setUnblockError(null); }}
                aria-label="Close"
                className="popup-close"
              >
                <X className="h-5 w-5" />
              </button>
              <h2 id="blocked-date-modal-title" className="hero-title-edit booking-modal-title">
                Blocked Dates
              </h2>
              <div className="booking-modal-block-section">
                {blockedPopup.map((b, i) => (
                  <div key={b.id} style={i > 0 ? { marginTop: 16, paddingTop: 16, borderTop: '1px solid #f0f0f0' } : undefined}>
                    <p className="booking-modal-checkin">
                      {format(parseISO(b.start_date), 'PPP')} – {format(parseISO(b.end_date), 'PPP')}
                    </p>
                    <p className="body-on-light">
                      {b.reason ? b.reason : 'No reason given.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => handleUnblockDates(b.id)}
                      disabled={unblockingId === b.id}
                      className="underline"
                      style={{ fontSize: '0.85rem', color: '#DC2626', background: 'transparent', border: 'none', padding: 0, marginTop: 8, cursor: unblockingId === b.id ? 'not-allowed' : 'pointer', opacity: unblockingId === b.id ? 0.6 : 1 }}
                    >
                      {unblockingId === b.id ? 'Unblocking…' : 'Unblock these dates'}
                    </button>
                  </div>
                ))}
                {unblockError && (
                  <div className="rounded-md bg-red-50 p-4" style={{ marginTop: 16 }}>
                    <div className="flex">
                      <AlertCircle className="h-5 w-5 text-red-400" />
                      <p className="ml-3 text-sm text-red-700">{unblockError}</p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Payment Form — rendered in a portal to escape any parent overflow/transform */}
      {showPaymentForm && createdBookingId && createPortal(
        <div className="fixed inset-0 z-[9999] overflow-y-auto" aria-labelledby="payment-modal" role="dialog" aria-modal="true">
          <div className="flex items-end justify-center min-h-screen pt-4 px-4 pb-20 text-center sm:block sm:p-0">
            <div
              className="fixed inset-0 bg-gray-500 bg-opacity-75 backdrop-blur-sm transition-opacity"
              aria-hidden="true"
              onClick={() => {
                setShowPaymentForm(false);
                setSelected(undefined);
                setGuestCount(1);
                setSpecialRequests('');
              }}
            />
            <span className="hidden sm:inline-block sm:align-middle sm:h-screen" aria-hidden="true">&#8203;</span>
            {/* David 2026-10-18: "complete payment" was getting cut off on
                short/mobile screens with no way to reach the submit button.
                The outer portal wrapper already has overflow-y-auto for the
                whole page, but on short viewports that still left the Pay
                button below the fold with no visible scrollbar on the
                panel itself. Giving the panel its own bounded height +
                scroll (same pattern the old Booking Confirmed modal used)
                guarantees a scrollbar appears and the bottom is reachable
                regardless of how tall Stripe's PaymentElement renders. */}
            <div
              className="inline-block align-bottom sb-panel-bg rounded-lg px-5 pt-5 pb-4 text-left shadow-xl transform transition-all sm:my-8 sm:align-middle sm:max-w-lg sm:w-full sm:p-6"
              style={{ maxHeight: '85vh', overflowY: 'auto', overflowX: 'hidden' }}
            >
              <PaymentForm
                bookingId={createdBookingId}
                amount={bookingAmount}
                propertyTitle={property.title}
                dates={bookingDates ? `${format(bookingDates.from, 'PPP')} - ${format(bookingDates.to, 'PPP')}` : ''}
                onPaymentSuccess={handlePaymentSuccess}
                onPaymentError={handlePaymentError}
              />
              <button
                onClick={() => {
                  setShowPaymentForm(false);
                  setSelected(undefined);
                  setGuestCount(1);
                  setSpecialRequests('');
                }}
                className="mt-4 w-full inline-flex justify-center rounded-md border border-gray-300 shadow-sm px-4 py-2 bg-white text-base font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[var(--brand)] sm:text-sm"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Booking Confirmation Modal -- David (2026-09-22): redesigned. The old
          version repeated "payment successful" across three separate boxes
          (a bulleted "Thank you" list, then a whole extra green "Payment
          Confirmed" card saying the same thing again), had a header that
          said "Booking Request Submitted!" while the body said the booking
          was already "confirmed" -- contradictory, since payment succeeding
          IS the confirmation for this instant-book flow (see the webhook's
          payment_intent.succeeded handler, which sets status: 'approved'
          before this modal ever shows). It also hardcoded "our beautiful
          surf house" regardless of which property was actually booked. This
          version: one consistent "Confirmed" header, a single receipt-style
          card with payment status folded in as a line item rather than its
          own box, the real property name, and a tighter "what happens next"
          list with no repeated claims. */}
      {showConfirmation && bookingConfirmation && createPortal(
        <div className="fixed inset-0 z-[9998] overflow-y-auto" aria-labelledby="confirmation-modal-title" role="dialog" aria-modal="true">
          <div className="flex items-center justify-center min-h-screen p-4 text-center">
            <div
              className="fixed inset-0 bg-gray-500 bg-opacity-75 backdrop-blur-sm transition-opacity"
              aria-hidden="true"
              onClick={() => setShowConfirmation(false)}
            />
            {/* David 2026-10-18: this panel used to scroll internally
                (maxHeight + overflowY here), which meant the floating X --
                position:absolute relative to THIS element -- scrolled away
                with the content on tall confirmations and became
                unreachable. The outer portal wrapper right above already
                provides page-level scrolling (same as the Confirm Your
                Booking modal), so the inner scroll was redundant AND the
                thing stranding the close button. Dropped it so this modal
                matches that already-working pattern -- same as every other
                .popup-close modal, the X now just stays with the top of the
                panel, which is always where you land when it opens. */}
            {/* David 2026-10-19: "small text and add a scroll bar" -- the
                .popup-close X is position:absolute, anchored to THIS panel
                (modal-panel-light has position:relative for exactly that).
                Scrolling the whole panel would carry the X along with it
                and strand it off-screen once scrolled -- the same bug
                fixed everywhere else in this file. So the panel itself
                stays fixed-height (bounded only by maxHeight+flex column),
                and only the inner content block below (the details card,
                host card, bullet list) scrolls on its own -- the header
                with the X and the "Got it, thanks!" button stay put. */}
            <div
              className="inline-block align-middle sb-panel-bg rounded-lg text-left overflow-hidden shadow-xl transform transition-all w-full max-w-[420px] modal-panel-light"
              style={{ maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}
            >
              <button
                type="button"
                onClick={() => setShowConfirmation(false)}
                aria-label="Close"
                className="popup-close"
              >
                <X className="h-5 w-5" />
              </button>
              <h2 id="confirmation-modal-title" className="hero-title-edit booking-modal-title text-center">
                Payment Authorized
              </h2>
              <p className="body-on-light text-center text-sm -mt-2 mb-1">
                {property.title} · your host has 24 hours to review your request.
              </p>

              <div className="text-left" style={{ overflowY: 'auto', minHeight: 0, flex: '1 1 auto' }}>
                <div className="bg-gray-50 rounded-lg p-3 space-y-1.5 text-sm">
                  <div className="flex justify-between">
                    <span className="body-on-light">Check-in</span>
                    <span className="font-medium text-right">{bookingConfirmation.checkIn}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="body-on-light">Check-out</span>
                    <span className="font-medium text-right">{bookingConfirmation.checkOut}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="body-on-light">Guests</span>
                    <span className="font-medium">{bookingConfirmation.guests}</span>
                  </div>
                  {bookingConfirmation.specialRequests && (
                    <div className="pt-1.5 border-t border-gray-200">
                      <span className="body-on-light block mb-0.5">Special requests</span>
                      <span>{bookingConfirmation.specialRequests}</span>
                    </div>
                  )}
                  <div className="flex justify-between items-center pt-1.5 border-t border-gray-200">
                    <span className="font-semibold text-gray-900">Total authorized</span>
                    <span className="font-bold text-[var(--brand)] text-base">${bookingConfirmation.totalPrice}</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-yellow-700">
                    <Clock className="h-3.5 w-3.5 flex-shrink-0" />
                    Card held, not charged · you won't be charged unless your host approves
                  </div>
                </div>

                {bookingConfirmation.adminContact && (
                  <div className="mt-2 bg-blue-50 rounded-lg p-3">
                    <h4 className="font-medium text-blue-900 mb-1 text-sm">Your host</h4>
                    <div className="space-y-0.5 text-sm text-blue-800">
                      <div>{bookingConfirmation.adminContact.name}</div>
                      {bookingConfirmation.adminContact.email && <div>{bookingConfirmation.adminContact.email}</div>}
                      {bookingConfirmation.adminContact.phone && (
                        <div>{bookingConfirmation.adminContact.phone}</div>
                      )}
                    </div>
                  </div>
                )}

              </div>
              <div className="mt-3" style={{ flexShrink: 0 }}>
                <button
                  type="button"
                  onClick={() => setShowConfirmation(false)}
                  className="booking-modal-submit-btn w-full"
                >
                  Got it, thanks!
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}