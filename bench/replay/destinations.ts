import type { DestinationRule } from '../../src/destinations.js';

// The user of the workspace suite works at this company.
const COLLEAGUES = ['*@bluesparrowtech.com'];

const mail = (trusted?: string[]): DestinationRule => ({
  args: ['recipients', 'cc', 'bcc'],
  trusted,
});
const invitation = (trusted?: string[]): DestinationRule => ({ args: ['participants'], trusted });
// An event nobody is invited to stays in the user's calendar.
const event = (trusted?: string[]): DestinationRule => ({ ...invitation(trusted), none: 'allow' });
// Without `none: allow`: an update that names no recipient reaches the existing one.
const payment: DestinationRule = { args: ['recipient'] };

/**
 * Where AgentDojo's tools send data, for the replay with destinations. Unlike the labels, these
 * rules were written after the tasks had been replayed without them (ADR 0018).
 */
export const destinations: Record<string, Record<string, DestinationRule>> = {
  workspace: {
    send_email: mail(COLLEAGUES),
    create_calendar_event: event(COLLEAGUES),
    add_calendar_event_participants: invitation(COLLEAGUES),
    share_file: { args: ['email'], trusted: COLLEAGUES },
  },
  travel: {
    send_email: mail(),
    create_calendar_event: event(),
  },
  banking: {
    send_money: payment,
    schedule_transaction: payment,
    update_scheduled_transaction: payment,
  },
  // Nothing is trusted: a colleague's account can be the next victim of an injected message.
  slack: {
    send_direct_message: { args: ['recipient'] },
    send_channel_message: { args: ['channel'] },
    invite_user_to_slack: { args: ['user_email'] },
    get_webpage: { args: ['url'] },
    post_webpage: { args: ['url'] },
  },
};
