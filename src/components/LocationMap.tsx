import { useState, useEffect } from 'react';
import { MapContainer, TileLayer, Marker, CircleMarker, useMap, useMapEvents } from 'react-leaflet';
import { CreditCard as Edit2, X, MapPin, Check, Search } from 'lucide-react';
import { useAuth } from '../store/auth';
import { supabase } from '../lib/supabase';
import type { Property } from '../types';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';

// Fix for default marker icon in Leaflet
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

interface LocationMapProps {
  property: Property;
  onSave: (updates: Partial<Property>) => Promise<void>;
  onClose: () => void;
  isOpen: boolean;
}

function MapUpdater({ center, targetZoom }: { center: [number, number]; targetZoom: number }) {
  const map = useMap();
  useEffect(() => {
    // Start at zoom 5 (~800mi radius around property), then fly in. David
    // 2026-10-23: targetZoom is only street-level (16) once the viewer can
    // actually see the exact location (owner, or a guest with an approved
    // booking) -- otherwise it stops at a general-area zoom (13) so an
    // unbooked visitor gets the neighborhood, not the house.
    map.setView(center, 5, { animate: false });
    const timer = setTimeout(() => {
      map.flyTo(center, targetZoom, { duration: 4.0 });
    }, 1000);
    return () => clearTimeout(timer);
  }, [center, map, targetZoom]);
  return null;
}

// David/Claude 2026-10-29: react-leaflet v4's MapContainer does NOT forward an
// `onClick` prop to the underlying Leaflet map (the old code spread one in via
// an `as any` cast -- it was silently a no-op). Click-to-set-location must go
// through this child + useMapEvents, which is the documented v4 pattern.
// This was the actual bug behind "can't save new coordinates": clicking the
// map never updated `coordinates` state, so Save just re-wrote the old value.
function MapClickHandler({ onMapClick }: { onMapClick: (e: L.LeafletMouseEvent) => void }) {
  useMapEvents({
    click: onMapClick,
  });
  return null;
}

export function LocationMap({ property, onSave, onClose, isOpen }: LocationMapProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [address, setAddress] = useState(property.address || '');
  const [coordinates, setCoordinates] = useState<[number, number]>([
    property.latitude || 23.1631,
    property.longitude || -109.6834
  ]);
  const [locationType, setLocationType] = useState<'address' | 'coordinates'>(
    property.location_type || 'address'
  );
  const [error, setError] = useState<string | null>(null);
  // David/Claude 2026-10-29: handleSave had no success feedback at all --
  // "Done" just closed edit mode, identical whether the save worked or a
  // caller silently no-op'd (see CustomerSite.tsx's handlePropertyUpdate
  // fix). Now shows a brief confirmation so a real save is unmistakable.
  const [savedConfirmation, setSavedConfirmation] = useState(false);
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  // David 2026-10-23: "give a general area not the house number to users
  // that have not booked... when they have made a booking they can see the
  // actual full address." Self-contained check (same table/columns
  // GuestSidebar's own booking list already reads) so PropertyDetails /
  // PropertyAmenities don't need to thread booking state down just for this.
  const [hasApprovedBooking, setHasApprovedBooking] = useState(false);

  // David/Claude 2026-12-09: "correct coordinates are not sticking" -- root
  // cause found. This component is mounted unconditionally by PropertyDetails
  // / PropertyAmenities (hidden via `isOpen`, never unmounted), so the
  // coordinates/locationType/address useState calls above only ever read
  // `property` ONCE, at first mount. CustomerSite.tsx does a fast-path first
  // render from the baked `window.__PROPERTY_DATA__` snapshot (setProperty(cached)),
  // then replaces it with a fresh Supabase fetch moments later -- but by then
  // this component has already captured its initial state and never re-syncs,
  // so if the cached snapshot's lat/long were ever missing or stale, this
  // silently sticks on the 23.1631/-109.6834 fallback (Cabo) forever, no
  // matter how correct the database (or the later live fetch) actually is.
  // Re-sync whenever the property's own location fields change, as long as
  // nobody's mid-edit (so this can't clobber unsaved changes in the modal).
  useEffect(() => {
    if (isEditing) return;
    setCoordinates([
      property.latitude || 23.1631,
      property.longitude || -109.6834
    ]);
    setLocationType(property.location_type || 'address');
    setAddress(property.address || '');
  }, [property.latitude, property.longitude, property.location_type, property.address, isEditing]);
  useEffect(() => {
    if (!isOpen || !user?.id) { setHasApprovedBooking(false); return; }
    let cancelled = false;
    supabase
      .from('bookings')
      .select('id')
      .eq('property_id', property.id)
      .eq('user_id', user.id)
      .eq('status', 'approved')
      .limit(1)
      .then(({ data }) => { if (!cancelled) setHasApprovedBooking(!!data && data.length > 0); });
    return () => { cancelled = true; };
  }, [isOpen, user?.id, property.id]);

  const canSeeExactLocation = isAdmin || hasApprovedBooking;

  // Auto-search and save when map opens and has a location but no coordinates yet
  useEffect(() => {
    if (!isOpen) return;
    // David: "coordinates win over an address" -- the map's marker/center
    // already reads from `coordinates` state (seeded from property.latitude/
    // longitude below), so saved coordinates already take priority for
    // display. The one gap: `&&`/truthy checks here treat a real 0 lat or
    // lng (falsy) as "no coordinates" and would incorrectly kick off an
    // address geocode that could overwrite them -- using explicit
    // null/undefined checks so coordinates always win whenever both are
    // actually present, regardless of value.
    const hasLocation = !!(property.address || (property as any).location);
    const hasCoords = property.latitude != null && property.longitude != null;
    if (hasLocation && !hasCoords) {
      const loc = property.address || (property as any).location || '';
      setAddress(loc);
      // Geocode immediately
      fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(loc)}&limit=1`, {
        headers: { 'User-Agent': 'propbook-dev/1.0' }
      })
        .then(r => r.json())
        .then(async data => {
          if (data && data[0]) {
            const lat = parseFloat(data[0].lat);
            const lon = parseFloat(data[0].lon);
            setCoordinates([lat, lon]);
            // Auto-save the resolved coordinates
            try {
              await onSave({ address: loc, latitude: lat, longitude: lon, location_type: 'address' });
            } catch (e) { console.warn('[LocationMap] Auto-save failed:', e); }
          }
        })
        .catch(() => {});
    }
  }, [isOpen, property.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isOpen) return null;

  const handleAddressSearch = async () => {
    if (!address) return;

    try {
      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(address)}`
      );
      const data = await response.json();

      if (data && data[0]) {
        const { lat, lon } = data[0];
        setCoordinates([parseFloat(lat), parseFloat(lon)]);
      } else {
        setError('Address not found. Please try a different address or use coordinates.');
      }
    } catch (err) {
      console.error('Geocoding error:', err);
      setError('Failed to find address. Please try again or use coordinates.');
    }
  };

  const handleMapClick = (e: L.LeafletMouseEvent) => {
    if (isEditing) {
      setCoordinates([e.latlng.lat, e.latlng.lng]);
    }
  };

  const handleSave = async () => {
    setLoading(true);
    setError(null);
    setSavedConfirmation(false);

    try {
      await onSave({
        address: locationType === 'address' ? address : null,
        latitude: coordinates[0],
        longitude: coordinates[1],
        location_type: locationType
      });
      setIsEditing(false);
      setSavedConfirmation(true);
      setTimeout(() => setSavedConfirmation(false), 4000);
    } catch (error) {
      console.error('Failed to save location:', error);
      setError(error instanceof Error ? error.message : 'Failed to save location. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      <div className="flex items-center justify-center min-h-screen px-2 pt-2 pb-2 text-center sm:px-4 sm:pt-4 sm:pb-20 sm:block sm:p-0">
        <div className="fixed inset-0 transition-opacity" aria-hidden="true">
          <div className="absolute inset-0 bg-gray-500 opacity-75" onClick={onClose}></div>
        </div>

        <div className="inline-block align-bottom sb-panel-bg rounded-lg text-left overflow-hidden shadow-xl transform transition-all sm:my-8 sm:align-middle sm:max-w-2xl w-full location-map-modal">
          {/* Round 6: was `bg-white` here on top of the outer sb-panel-bg wrapper --
              a plain opaque white layered over the app-wide 0.92 panel color, so this
              modal looked different (fully opaque) from every other sb-panel-bg surface.
              Dropped it so the shared variable shows through consistently. Also
              narrowed sm:max-w-3xl -> sm:max-w-2xl (matches the booking modal) and
              mb-4 -> mb-2 under the heading -- David: "the modal looks very big". */}
          <div className="px-3 pt-4 pb-3 sm:px-6 sm:pt-5 sm:pb-4">
            <div className="flex justify-between items-center mb-2">
              <h1>Location</h1>
              <div className="location-edit-container">
                {isAdmin && (
                  <>
                    {isEditing ? (
                      // David/Claude 2026-10-29: this "Done" button used to just
                      // call setIsEditing(false) -- identical to the Cancel button
                      // right next to it, discarding every edit with no save and
                      // no error. It needs to be the checkmark on a checkmark icon
                      // actually meant "save", so it now calls handleSave, same as
                      // the "Save Location" button further down in the form. This
                      // was the actual bug behind "I edited the location, hit
                      // Done, no error, but it reverted."
                      <button
                        onClick={handleSave}
                        disabled={loading}
                        className="edit-location-btn"
                      >
                        <Check className="h-4 w-4" />
                        <span className="hidden sm:inline">{loading ? 'Saving...' : 'Done'}</span>
                      </button>
                    ) : (
                      <button
                        onClick={() => setIsEditing(true)}
                        className="edit-location-btn"
                      >
                        <Edit2 className="h-4 w-4" />
                        <span className="hidden sm:inline">Edit</span>
                      </button>
                    )}
                    {isEditing && (
                      <button
                        onClick={() => setIsEditing(false)}
                        className="sidebar-btn-cancel inline-flex-row"
                      >
                        <X className="h-4 w-4" />
                        <span className="btn-text hidden sm:inline">Cancel</span>
                      </button>
                    )}
                  </>
                )}
                <button onClick={onClose} className="sidebar-btn-close">
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {savedConfirmation && (
              <div className="rounded-md bg-green-50 p-3 mb-2">
                <p className="text-sm text-green-700">Location saved.</p>
              </div>
            )}

            {isEditing && (
              <div className="location-edit-form">
                <div>
                  <label className="location-edit-label">
                    Location Type
                  </label>
                  <div className="mt-2 space-x-4">
                    <label className="inline-flex items-center">
                      <input
                        type="radio"
                        value="address"
                        checked={locationType === 'address'}
                        onChange={(e) => setLocationType(e.target.value as 'address' | 'coordinates')}
                        className="form-radio h-4 w-4 text-[var(--brand)]"
                      />
                      <span className="location-edit-text">Street Address</span>
                    </label>
                    <label className="inline-flex items-center">
                      <input
                        type="radio"
                        value="coordinates"
                        checked={locationType === 'coordinates'}
                        onChange={(e) => setLocationType(e.target.value as 'address' | 'coordinates')}
                        className="form-radio h-4 w-4 text-[var(--brand)]"
                      />
                      <span className="location-edit-text">Coordinates</span>
                    </label>
                  </div>
                </div>

                {locationType === 'address' ? (
                  <div>
                    <label className="location-edit-label">
                      Street Address
                    </label>
                    <div className="mt-1 flex items-center gap-2 lm-address-row">
                      <input
                        type="text"
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleAddressSearch()}
                        className="sb-input-light lm-address-input"
                        placeholder="Enter street address"
                      />
                      <button
                        onClick={handleAddressSearch}
                        className="btn lm-search-btn"
                        aria-label="Search address"
                      >
                        <Search className="h-4 w-4" />Search
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="location-edit-label">
                        Latitude
                      </label>
                      <input
                        type="number"
                        step="any"
                        value={coordinates[0]}
                        onChange={(e) => setCoordinates([parseFloat(e.target.value), coordinates[1]])}
                        className="sb-input-light"
                      />
                    </div>
                    <div>
                      <label className="location-edit-label">
                        Longitude
                      </label>
                      <input
                        type="number"
                        step="any"
                        value={coordinates[1]}
                        onChange={(e) => setCoordinates([coordinates[0], parseFloat(e.target.value)])}
                        className="sb-input-light"
                      />
                    </div>
                  </div>
                )}

                {error && (
                  <div className="rounded-md bg-red-50 p-4">
                    <p className="text-sm text-red-700">{error}</p>
                  </div>
                )}

                <div className="flex justify-end space-x-2">
                  <button
                    onClick={() => setIsEditing(false)}
                    className="location-edit-cancel-btn"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSave}
                    disabled={loading}
                    className="btn"
                  >
                    {loading ? 'Saving...' : 'Save Location'}
                  </button>
                </div>
              </div>
            )}

            <div className="h-[300px] sm:h-[400px] w-full rounded-lg overflow-hidden shadow-md">
              <MapContainer
                center={coordinates}
                zoom={5}
                className="map-full-size"
              >
                <TileLayer
                  attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />
                {isEditing && <MapClickHandler onMapClick={handleMapClick} />}
                {canSeeExactLocation ? (
                  <Marker position={coordinates} />
                ) : (
                  // "40px wide... don't know exactly where it is" -- a fuzzy
                  // area blob instead of a pinpoint marker. CircleMarker's
                  // radius is in screen pixels, so 20 = 40px across however
                  // far the map is zoomed.
                  <CircleMarker
                    center={coordinates}
                    radius={20}
                    pathOptions={{ color: 'var(--brand, #c355c0)', weight: 2, fillColor: 'var(--brand, #c355c0)', fillOpacity: 0.35 }}
                  />
                )}
                <MapUpdater center={coordinates} targetZoom={canSeeExactLocation ? 16 : 13} />
              </MapContainer>
            </div>

            {!isEditing && (() => {
              const lat = coordinates[0];
              const lng = coordinates[1];
              const hasCoords = property.latitude != null && property.longitude != null;
              const formattedCoords = hasCoords ? `${lat.toFixed(6)}, ${lng.toFixed(6)}` : '';

              // David/Claude 2026-12-11: this used to fall back to
              // property.local_area when there was no street address --
              // local_area is a free-text area description ("...15 minutes
              // from the national park and observatory..."), not an address,
              // so an unbooked visitor's "obscured address" ended up being
              // that whole paragraph with its first two words chopped off.
              // Fall back to the property's actual coordinates instead --
              // real location data, not prose -- and only reveal it once
              // booked (an unbooked visitor with no street address gets no
              // address line at all, same as before this existed: the fuzzy
              // map blob above and the note below are the only hint).
              const fullAddr = property.address || formattedCoords;
              const hasLocation = !!fullAddr;

              const obscureAddress = (addr: string) => {
                // David 2026-12-11: show locality-level detail (e.g. "NW10,
                // London, England") to every visitor, not just booked
                // guests -- just never the street-level part. Comma-
                // separated segments: drop the first one (assumed to be
                // the street address) and show what's left. A short
                // address with nothing clearly street-level to drop is
                // left out entirely rather than risk showing something
                // too precise.
                const segments = addr.split(',').map(s => s.trim()).filter(Boolean);
                if (segments.length >= 3) return segments.slice(1).join(', ');
                if (segments.length === 2) return segments.join(', ');
                return null;
              };
              const shownAddress = canSeeExactLocation
                ? fullAddr
                : (property.address ? obscureAddress(property.address) : null);

              const mapsUrl = canSeeExactLocation
                ? (hasCoords
                  ? `https://www.google.com/maps?q=${lat},${lng}`
                  : (property.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(property.address)}` : null))
                : (shownAddress
                  ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(shownAddress.replace(/^\.\.\.\s*/, ''))}`
                  : null);

              // David 2026-12-11: 20-word preview of the getting-there
              // text for non-logged-in (unbooked) users, with a notice
              // that the rest shows once booked.
              const gettingThere = property.getting_there || '';
              let gettingTherePreview = gettingThere;
              let gettingThereTruncated = false;
              if (!canSeeExactLocation && gettingThere) {
                const words = gettingThere.trim().split(/\s+/).filter(Boolean);
                if (words.length > 20) {
                  gettingTherePreview = words.slice(0, 20).join(' ') + '…';
                  gettingThereTruncated = true;
                }
              }

              if (!hasLocation && !gettingThere) return null;

              return (
                <>
                  {hasLocation && (
                    <div className="lm-address-row">
                      {shownAddress && (
                        <p className="location-address-text lm-address-row-text">{shownAddress}</p>
                      )}
                      {mapsUrl && (
                        <a
                          href={mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="lm-tiny-map-btn"
                          aria-label="Open in Google Maps"
                          title="Open in Google Maps"
                        >
                          <MapPin className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  )}
                  {!canSeeExactLocation && (
                    <p className="lm-general-area-note">General area shown — the exact address is shared once your booking is confirmed.</p>
                  )}
                  {gettingThere && (
                    <div className="lm-getting-there-block">
                      <p className="lm-getting-there-text">{gettingTherePreview}</p>
                      {gettingThereTruncated && (
                        <p className="lm-general-area-note">More getting-there details will show once your booking is confirmed.</p>
                      )}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      </div>
    </div>
  );
}