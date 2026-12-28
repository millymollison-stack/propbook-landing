import React, { useEffect, useState } from 'react';
import { Share, User, X, Check } from 'lucide-react';
import { useAuth } from '../store/auth';
import { useProperty } from '../store/property';
import ColorPicker from './ColorPicker';

export function Layout({ children, isEditing, onToggleEdit, hasChanges, onSaveChanges, siteName, onOpenSidebar, onOpenLogin}: { 
  children: React.ReactNode; 
  isEditing?: boolean;
  siteName?: string;
  onSiteNameChange?: (name: string) => void; 
  onToggleEdit?: () => void;
  hasChanges?: boolean;
  onSaveChanges?: () => void;
  onOpenSidebar?: () => void;
  onOpenLogin?: () => void;
  onOpenGuestSidebar?: () => void;
}) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const activeProperty = useProperty(s => s.activeProperty);
  const isOwner = activeProperty?.owner_id === user?.id;
  // Show edit button for admins on property pages (if owner) or on any non-property page when logged in
  const showEditButton = isAdmin && (isOwner || !window.location.pathname.startsWith('/props/'));

  useEffect(() => {
    if (document.querySelector('script[src="https://elfsightcdn.com/platform.js"]')) return;
    const script = document.createElement('script');
    script.src = 'https://elfsightcdn.com/platform.js';
    script.async = true;
    document.head.appendChild(script);
  }, []);

  // ── Share / QR popup ─────────────────────────────────────────────────────────
  // Lives here (not in CustomerSite.tsx) so the same black, centered-QR popup
  // shows no matter which page mounts Layout — it used to only work on the
  // published CustomerSite view because CustomerSite was the only thing
  // listening for the button's event; on Home.tsx (the default /app view,
  // where activeProperty is ALSO set) nothing was listening, so the button
  // was a true no-op. Round 6 follow-up: David flagged the button "doesn't
  // do anything" — this was the actual cause, not the popup's styling
  // (which was already correct).
  const [showSharePopup, setShowSharePopup] = useState(false);
  const [sharePopupClosing, setSharePopupClosing] = useState(false);
  // David 2026-09-22: onboarding modal shown once, right after a first-time
  // publish returns from Stripe (see AdminSidebarBundle.tsx's
  // auto-publish-after-subscribe effect, which sets the sessionStorage flag this
  // reads below) -- restores the "Welcome to <site>" guidance that used to show
  // from GetSite.tsx before checkout moved to the sidebar's Publish button.
  const [showPublishWelcome, setShowPublishWelcome] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const siteUrl = activeProperty?.site_url || (activeProperty?.slug ? `https://sidebooker.com/props/${activeProperty.slug}` : window.location.href);
  // Display-only: David -- "Remove the https://www. from the url" -- the
  // full siteUrl (with protocol) is still what's copied and QR-encoded.
  const displaySiteUrl = siteUrl.replace(/^https?:\/\/(www\.)?/, '');
  const qrCodeUrl = siteUrl ? `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(siteUrl)}` : '';
  const handleCopySiteUrl = () => {
    // try/catch: some embedded/sandboxed browser contexts throw
    // synchronously on clipboard access instead of rejecting the promise --
    // guard so the "Link copied!" message always shows either way.
    try {
      navigator.clipboard?.writeText(siteUrl).catch(() => {});
    } catch {}
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 2000);
  };

  // Animate the popup back into the nav's Share icon, then dismiss it.
  const closeSharePopup = () => {
    setSharePopupClosing(true);
    setTimeout(() => {
      setShowSharePopup(false);
      setSharePopupClosing(false);
    }, 320);
  };

  // Detect first visit after publishing — GetSite/sidebar redirects with ?published=1
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('published') === '1') {
      window.history.replaceState({}, '', window.location.pathname);
      const cameFromStripe = sessionStorage.getItem('show_publish_welcome') === '1';
      sessionStorage.removeItem('show_publish_welcome');
      if (cameFromStripe) {
        setShowPublishWelcome(true);
        return;
      }
      setShowSharePopup(true);
      const timer = setTimeout(() => closeSharePopup(), 3000);
      return () => clearTimeout(timer);
    }
  }, []);

  const handleShare = async () => {
    // On a property (activeProperty set — true on both the published
    // CustomerSite view and Home.tsx's own-site preview/editing view), Share
    // opens the in-page black/QR popup instead of the OS share sheet.
    if (activeProperty) {
      setShowSharePopup(true);
      return;
    }
    try {
      if (navigator.share) {
        await navigator.share({
          title: siteName || '@sidebooker',
          url: window.location.href,
        });
      } else {
        throw new Error('Share API not supported');
      }
    } catch (error) {
      try {
        await navigator.clipboard.writeText(window.location.href);
        // Silent copy — no native alert() anymore, the styled share/QR popup
        // above is the primary share UX now.
      } catch (clipboardError) {
        console.error('Failed to copy to clipboard:', clipboardError);
        alert('Unable to share. Please copy the URL manually.');
      }
    }
  };

  return (
    // David 2026-10-23: the overflow-x-hidden/overflow-y-visible pairing
    // that used to live here never actually worked -- confirmed live via
    // devtools that this div's COMPUTED overflow-y was still "auto", not
    // "visible". The CSS spec forces exactly that whenever overflow-x and
    // overflow-y differ and one of them is `visible` on the SAME element,
    // so there was no combination of utility classes on this one div that
    // could satisfy both "clip horizontal overflow" and "never become its
    // own scroll container" at once. Real fix: overflow-x:hidden moved to
    // html/body (src/index.css) -- the actual document scrolling element,
    // where it's harmless -- and this div now sets no overflow property at
    // all, so min-h-screen content running a few px past 100vh (normal)
    // can never turn it into a second scrollbar next to the real one.
    <div className="min-h-screen flex flex-col">
      <header className="site-nav-header header-transparent">
        <nav className="site-nav-shell">
          <a href={window.location.pathname} className="site-nav-brand">
            <span className="site-nav-brand-text">{siteName || "@sidebooker"}</span>
          </a>

          <div className="site-nav-actions">
            {showEditButton && (
              <>
                {hasChanges ? (
                  <button
                    onClick={() => { onSaveChanges?.(); }}
                    className="nav-btn nav-btn-success animate-pulse"
                  >
                    Save Now
                  </button>
                ) : isEditing ? (
                  <button
                    onClick={() => { onToggleEdit?.(); }}
                    className="nav-btn nav-btn-solid"
                  >
                    Save
                  </button>
                ) : (
                  <button
                    onClick={() => onToggleEdit?.()}
                    className="nav-btn nav-btn-solid"
                  >
                    Edit
                  </button>
                )}
              </>
            )}
            <button
              onClick={handleShare}
              className="nav-share-btn"
            >
              <Share className="h-4 w-4" />
              <span className="nav-share-label">Share</span>
            </button>
            <div className="elfsight-app-723b3461-972c-4953-af10-a9662ce4a71b" data-elfsight-app-lazy></div>
            {user ? (
              <button
                onClick={() => { if (user) { onOpenSidebar?.(); } else { onOpenLogin?.(); } }}
                className="nav-btn nav-btn-glass"
              >
                <User className="h-4 w-4" />
                <span>{user.full_name?.split(' ')[0] || 'Profile'}</span>
              </button>
            ) : (
              <button
                onClick={() => onOpenLogin?.()}
                className="nav-btn nav-btn-glass"
              >
                Sign In
              </button>
            )}
          </div>
        </nav>
      </header>

      <main className="flex-1">
        {children}
      </main>

      <ColorPicker isEditing={isEditing} propertyId={activeProperty?.id} />
      <footer className="bg-gray-50 border-t">
        {isEditing ? null : (
          <div className="redbanner">
            {/* TODO: restore booking callout once Go Live is wired */}
            {/* <p className="text-base sm:text-lg font-medium">Book Direct, No Airbnb Fees, Chat with Host.</p> */}
          </div>
        )}
        <div className={`copyright-footer${isEditing ?? false ? '' : ' footer-pad-top'}`}>
          <p className="copyright-text">
            © {new Date().getFullYear()} {siteName || '@sidebooker'}. All rights reserved.
          </p>
        </div>
      </footer>

      {/* ── Share popup ─────────────────────────────────────────────────────────── */}
      {/* Publish-welcome modal -- first time back from Stripe after publishing */}
      {showPublishWelcome && (
        <div className="popup-backdrop" style={{ background: 'rgba(0,0,0,0.85)', zIndex: 99999 }} onClick={(e) => { if (e.target === e.currentTarget) setShowPublishWelcome(false); }}>
          <div className="popup-modal" style={{ maxWidth: 420, alignItems: 'center', textAlign: 'center', padding: '36px 40px' }} onClick={e => e.stopPropagation()}>
            <h1 style={{ marginBottom: 14 }}>
              Your Site Is Published!
            </h1>
            <p style={{ color: 'rgba(255,255,255,0.65)', fontSize: '0.9rem', marginBottom: 24, lineHeight: 1.5 }}>
              Edit the details in sidebar sections. Add your payout bank account, full property address and social accounts to be ready to take bookings and get paid.
            </p>
            <button
              onClick={() => setShowPublishWelcome(false)}
              style={{ background: 'var(--brand, #c355c0)', color: '#fff', border: 'none', borderRadius: 8, padding: '12px 32px', fontSize: '1rem', fontWeight: 600, cursor: 'pointer' }}
            >Got it</button>
          </div>
        </div>
      )}

      {showSharePopup && (
        <div
          className={`cs-share-overlay${sharePopupClosing ? ' closing' : ''}`}
          onClick={(e) => { if (e.target === e.currentTarget) closeSharePopup(); }}
        >
          {/* Centered normally; when closing, shrinks and slides up toward the Share icon
              in the top-right of the nav so the popup reads as "collapsing back into it". */}
          <div className={`cs-share-modal${sharePopupClosing ? ' closing' : ''}`}>
            {/* Same floating-X close system as every other dark modal
                (auth-modal, popup-modal) -- David: "remember consistency
                on everything". */}
            <button className="popup-close" onClick={closeSharePopup} aria-label="Close"><X className="h-5 w-5" /></button>

            {/* David: remove the big blue share icon from the top of this
                popup. */}
            {/* Same changeable accent-font title class every other title in
                the app uses. */}
            <h2 className="hero-title cs-share-title">Share this link with your audience</h2>
            <p className="cs-share-subtitle">Scan the QR code or share the link.</p>

            {/* QR Code -- already per-property (built from siteUrl, which is
                activeProperty.site_url / slug) */}
            {qrCodeUrl && (
              <div className="cs-share-qr-wrap">
                <img src={qrCodeUrl} alt="QR Code" width={160} height={160} className="cs-share-qr-img" />
              </div>
            )}

            {/* URL -- click to copy (buttons removed: "it's obvious what to
                do"). Displayed without the https://www. prefix; the full
                URL is still what actually gets copied and QR-encoded. */}
            <div
              className="cs-share-url-box"
              onClick={handleCopySiteUrl}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handleCopySiteUrl(); }}
            >
              {displaySiteUrl}
            </div>
            {/* David 2026-10-21: "when you click the link in the share popup, have it
                automatically copy the url contents to clipboard, show a system
                notification once copied" -- tapping the box already copied the URL
                (handleCopySiteUrl above), it just surfaced as a small line of text
                sitting under the box, easy to miss on a phone. Floating toast instead:
                pinned over the popup so it reads the way a native "Copied" notification
                would, instead of a push-down text line. */}
            {linkCopied && (
              <div className="cs-share-toast" role="status">
                <Check className="h-4 w-4" />
                <span>Copied to clipboard</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}