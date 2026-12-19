import { supabase } from '../lib/supabase';

interface BookingEmailData {
  booking: {
    start_date: string;
    end_date: string;
    guest_count: number;
    total_price: number;
    special_requests?: string | null;
  };
  user: {
    id: string;
    email: string;
    full_name: string | null;
    phone_number: string | null;
  };
  property: {
    id: string;
    title: string;
    address?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    location_type?: string | null;
    // David/Claude 2026-10-25: for the cleaner-notification hero image.
    hero_image?: string | null;
  };
}

export class EmailNotificationService {
  // David/Claude 2026-10-24: this used to look up `host_contact` filtered
  // only by `role = 'admin'`, with NO property filter at all -- on a
  // platform with more than one admin-role profile (every test account
  // David made while setting up live mode, for a start), `.limit(1)`
  // just grabbed whichever one sorted first and used THAT as "the host"
  // for every property on the whole site. Confirmed live: booking
  // ravenswortha14 showed a completely different host's name/email/phone
  // in the confirmation modal. Worse, this same lookup feeds the
  // "new booking request" notification email's recipient (see
  // sendBookingRequestEmail below) -- meaning most hosts likely never
  // got emailed about their own bookings at all. Fixed by looking the
  // property's actual owner up directly via the new property_host_contact
  // view (properties.owner_id join profiles), scoped to the one property
  // this email/confirmation is actually about.
  private static async getHostContact(propertyId: string) {
    try {
      const { data: hostProfile, error } = await supabase
        .from('property_host_contact')
        .select('*')
        .eq('property_id', propertyId)
        .single();

      if (error) {
        console.warn('No host profile found for property', propertyId, '- using defaults');
        return {
          email: 'davidmollison1@gmail.com',
          full_name: 'Property Manager',
          phone_number: null
        };
      }

      return hostProfile;
    } catch (error) {
      console.error('Failed to load host profile:', error);
      return {
        email: 'davidmollison1@gmail.com',
        full_name: 'Property Manager',
        phone_number: null
      };
    }
  }

  // Call the Supabase Edge Function instead of calling Resend directly
  private static async sendEmailViaEdgeFunction(type: string, data: BookingEmailData & { adminName?: string; denialReason?: string; adminEmail?: string }) {
    const { booking, user, property, adminName, denialReason, adminEmail } = data;
    
    const payload = {
      type,
      booking,
      user,
      property,
      adminName: adminName || 'Property Manager',
      adminEmail: adminEmail || 'davidmollison1@gmail.com',
      denialReason
    };

    // Call the Supabase Edge Function
    const { data: response, error } = await supabase.functions.invoke('send-booking-email', {
      body: payload
    });

    if (error) {
      console.error('Edge function error:', error);
      throw error;
    }

    console.log('Edge function response:', response);
    return response;
  }

  // David 2026-10-20: used to also send a separate 'booking_pending' email
  // to the guest here, right at submission -- but sendBookingPaymentHeldEmail
  // (below) fires moments later once the card hold lands, and its template
  // now carries that same "Booking Request Received" content (David: "I
  // just did the test booking and got a few too many emails... Should we
  // combine them?"). So this now only notifies the admin; the guest gets a
  // single combined email at the payment-hold step instead of two.
  static async sendBookingRequestEmail(data: BookingEmailData) {
    try {
      console.log('=== EMAIL SERVICE: sendBookingRequestEmail called ===');
      
      const hostProfile = await this.getHostContact(data.property.id);
      
      // Send notification to the property's actual host
      const adminResult = await this.sendEmailViaEdgeFunction('booking_request', { 
        ...data, 
        adminName: hostProfile.full_name,
        adminEmail: hostProfile.email 
      });
      
      console.log('Admin email sent via edge function:', adminResult);
      return adminResult;
    } catch (error) {
      console.error('Email service error:', error);
      // Don't throw - don't block booking if email fails
      return null;
    }
  }

  static async sendBookingConfirmationEmail(data: BookingEmailData) {
    try {
      const result = await this.sendEmailViaEdgeFunction('booking_confirmed', data);
      return result;
    } catch (error) {
      console.error('Email service error:', error);
      return null;
    }
  }

  // David 2026-10-18: sent right after the guest's card is AUTHORIZED
  // (held, not charged) under the manual-capture auth-hold flow -- tells
  // them their host now has 24 hours to approve, and they won't be charged
  // unless/until that happens. Replaces sendBookingConfirmationEmail at
  // that moment in the flow; the real "you're confirmed" email is now
  // sendBookingApprovedEmail, sent once the host actually approves.
  static async sendBookingPaymentHeldEmail(data: BookingEmailData) {
    try {
      const result = await this.sendEmailViaEdgeFunction('booking_payment_held', data);
      return result;
    } catch (error) {
      console.error('Email service error:', error);
      return null;
    }
  }

  static async sendBookingApprovedEmail(data: BookingEmailData) {
    try {
      const result = await this.sendEmailViaEdgeFunction('booking_approved', data);
      return result;
    } catch (error) {
      console.error('Email service error:', error);
      return null;
    }
  }

  // David/Claude 2026-10-25: "Have a toggle that says send auto notifications
  // to cleaner y/n" -- fired alongside sendBookingApprovedEmail, once a
  // booking is actually confirmed. Looks the property's own cleaner fields
  // up fresh by id rather than trusting whatever partial property object the
  // caller has on hand, same reasoning as getHostContact above. No-ops
  // quietly (not an error) when the host hasn't turned the toggle on or
  // hasn't set a cleaner email yet.
  static async sendCleanerNotificationEmail(data: BookingEmailData) {
    try {
      const { data: prop, error } = await supabase
        .from('properties')
        .select('cleaner_email, cleaner_auto_notify, hero_image')
        .eq('id', data.property.id)
        .single();

      if (error || !prop?.cleaner_auto_notify || !prop.cleaner_email) return null;

      const result = await this.sendEmailViaEdgeFunction('cleaner_notification', {
        ...data,
        property: { ...data.property, hero_image: prop.hero_image },
        adminEmail: prop.cleaner_email,
      });
      return result;
    } catch (error) {
      console.error('Email service error:', error);
      return null;
    }
  }

  static async sendBookingDenialEmail(data: BookingEmailData & { denialReason?: string }) {
    try {
      const result = await this.sendEmailViaEdgeFunction('booking_denied', data);
      return result;
    } catch (error) {
      console.error('Email service error:', error);
      return null;
    }
  }

  // David (item 9): follow-up email after a booking is confirmed, asking
  // the guest to provide the owner with an ID to keep on file.
  static async sendIdRequestEmail(data: BookingEmailData) {
    try {
      const result = await this.sendEmailViaEdgeFunction('booking_id_request', data);
      return result;
    } catch (error) {
      console.error('Email service error:', error);
      return null;
    }
  }
}
