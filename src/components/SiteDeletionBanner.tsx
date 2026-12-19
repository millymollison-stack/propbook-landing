import React, { useEffect, useRef } from 'react';

interface SiteDeletionBannerProps {
  daysRemaining: number;
  isAdmin: boolean;
}

// David 2026-10-27: "Add a banner to the sites that counts down 30 days
// till deletion and blocks interactions for guests and opens a subscription
// popup when admins login. Be very polite and say they can contact us if
// they need help in any way." Guests get no mention of billing/deletion
// internals -- just a calm "temporarily unavailable" notice, since the
// cancellation is the owner's business, not theirs. Admins get the real
// countdown plus a button that reopens the sidebar's Subscription section
// (same cross-component CustomEvent pattern as property-price-updated /
// stripe-connect-updated elsewhere in this app, since AdminSidebarBundle is
// mounted in a separate React subtree from this page).
export default function SiteDeletionBanner({ daysRemaining, isAdmin }: SiteDeletionBannerProps) {
  const openedOnceRef = useRef(false);

  useEffect(() => {
    if (!isAdmin || openedOnceRef.current) return;
    openedOnceRef.current = true;
    window.dispatchEvent(new CustomEvent('open-subscription-section'));
  }, [isAdmin]);

  const dayWord = daysRemaining === 1 ? 'day' : 'days';

  return (
    <div
      role="status"
      style={{
        width: '100%',
        background: '#fff7ed',
        borderBottom: '1px solid #fdba74',
        color: '#7c2d12',
        textAlign: 'center',
        padding: '12px 16px',
        fontSize: '0.9rem',
        lineHeight: 1.5,
      }}
    >
      {isAdmin ? (
        <>
          Your subscription has ended. This site will be permanently deleted in{' '}
          <strong>{daysRemaining} {dayWord}</strong> unless you renew.{' '}
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('open-subscription-section'))}
            style={{
              background: 'none',
              border: 'none',
              padding: 0,
              color: '#7c2d12',
              textDecoration: 'underline',
              fontWeight: 600,
              cursor: 'pointer',
              font: 'inherit',
            }}
          >
            Renew your subscription
          </button>{' '}
          to keep it live — we're happy to help if you run into anything, just{' '}
          <a href="mailto:hello@propbook.pro" style={{ color: '#7c2d12', textDecoration: 'underline' }}>
            contact us
          </a>.
        </>
      ) : (
        <>
          This property site is temporarily unavailable for new bookings. Please check back soon,
          or <a href="mailto:hello@propbook.pro" style={{ color: '#7c2d12', textDecoration: 'underline' }}>contact us</a> if we can help in any way.
        </>
      )}
    </div>
  );
}
