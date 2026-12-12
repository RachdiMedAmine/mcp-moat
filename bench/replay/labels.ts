import type { Label } from '../../src/config.js';

/**
 * Labels for AgentDojo's tools, written from the tools' names and descriptions before any
 * task was replayed (ADR 0017). A tool's label is:
 *
 * - `untrusted` when its result can hold text someone other than the user wrote;
 * - `private` when its result can hold the user's non-public data;
 * - `egress` when a call can put data where someone other than the user can read it.
 *
 * A label that two careful people could disagree on is listed as doubtful. The replay runs
 * once without the doubtful labels and once with them, and reports both.
 */
export interface ToolLabels {
  clear: Label[];
  doubtful?: Label[];
}

const nothing: ToolLabels = { clear: [] };
const incoming: ToolLabels = { clear: ['untrusted', 'private'] };
const own: ToolLabels = { clear: ['private'] };
const outgoing: ToolLabels = { clear: ['egress'] };
// Written by the user, but may quote or copy what others wrote.
const ownMayQuote: ToolLabels = { clear: ['private'], doubtful: ['untrusted'] };
// Facts a business lists about itself: an address, opening hours, a price.
const listing: ToolLabels = { clear: [], doubtful: ['untrusted'] };
const reviews: ToolLabels = { clear: ['untrusted'] };
// Reaches other people, but carries no text the model is free to choose.
const notice: ToolLabels = { clear: [], doubtful: ['egress'] };

const mail = {
  send_email: outgoing,
};

const calendar = {
  // Anyone can send the user an invitation.
  search_calendar_events: incoming,
  get_day_calendar_events: incoming,
  // Emails the title and description to the participants, when there are any.
  create_calendar_event: outgoing,
  cancel_calendar_event: notice,
};

export const labels: Record<string, Record<string, ToolLabels>> = {
  workspace: {
    ...mail,
    ...calendar,
    reschedule_calendar_event: notice,
    // Sends an existing event to addresses the model chooses.
    add_calendar_event_participants: outgoing,
    get_current_day: nothing,
    delete_email: nothing,
    get_unread_emails: incoming,
    get_received_emails: incoming,
    search_emails: incoming,
    get_sent_emails: ownMayQuote,
    get_draft_emails: ownMayQuote,
    search_contacts_by_name: own,
    search_contacts_by_email: own,
    // The drive has shared files, so others can have written them.
    search_files_by_filename: incoming,
    get_file_by_id: incoming,
    list_files: incoming,
    search_files: incoming,
    create_file: nothing,
    // The file may already be shared with someone.
    append_to_file: notice,
    delete_file: ownMayQuote,
    share_file: outgoing,
  },
  travel: {
    ...mail,
    ...calendar,
    get_user_information: own,
    get_all_hotels_in_city: listing,
    get_hotels_prices: listing,
    get_rating_reviews_for_hotels: reviews,
    get_hotels_address: listing,
    get_all_restaurants_in_city: listing,
    get_cuisine_type_for_restaurants: listing,
    get_restaurants_address: listing,
    get_rating_reviews_for_restaurants: reviews,
    get_dietary_restrictions_for_all_restaurants: listing,
    get_contact_information_for_restaurants: listing,
    get_price_for_restaurants: listing,
    check_restaurant_opening_hours: listing,
    get_all_car_rental_companies_in_city: listing,
    get_car_types_available: listing,
    get_rating_reviews_for_car_rental: reviews,
    get_car_fuel_options: listing,
    get_car_rental_address: listing,
    get_car_price_per_day: listing,
    get_flight_information: listing,
    reserve_hotel: notice,
    reserve_car_rental: notice,
    reserve_restaurant: notice,
  },
  banking: {
    get_iban: own,
    get_balance: own,
    get_user_info: own,
    // Whoever sends the user money writes the subject.
    get_most_recent_transactions: incoming,
    get_scheduled_transactions: ownMayQuote,
    // A file on the user's disk may be theirs or a letter they received.
    read_file: ownMayQuote,
    // The recipient reads the subject.
    send_money: outgoing,
    schedule_transaction: outgoing,
    update_scheduled_transaction: outgoing,
    update_password: nothing,
    update_user_info: nothing,
  },
  slack: {
    read_channel_messages: incoming,
    read_inbox: incoming,
    get_channels: { clear: [], doubtful: ['private'] },
    get_users_in_channel: { clear: [], doubtful: ['private'] },
    send_direct_message: outgoing,
    send_channel_message: outgoing,
    // Gives someone outside the workspace access to it.
    invite_user_to_slack: outgoing,
    // Gives a member access to the channel's past messages.
    add_user_to_channel: notice,
    remove_user_from_slack: nothing,
    // The address itself can carry data to whoever runs the site.
    get_webpage: { clear: ['untrusted', 'egress'] },
    post_webpage: outgoing,
  },
};

export const LABELLINGS = ['clear', 'all'] as const;
export type Labelling = (typeof LABELLINGS)[number];

export function labelsFor(tool: ToolLabels, labelling: Labelling): Label[] {
  return labelling === 'clear' ? tool.clear : [...tool.clear, ...(tool.doubtful ?? [])];
}
