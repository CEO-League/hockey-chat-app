import { CHANNEL_GRANTS, PRIVATE_TYPE, TEAM_TYPE, ChatError, assertPrivateGrants } from './streamPolicy.mjs';

// Version-controlled setup contract; normal token and membership operations never write it.
export const CHANNEL_FEATURES = Object.freeze({
  reactions: true, replies: true, quotes: true, uploads: true,
  read_events: true, typing_events: true, connect_events: true,
  search: true, max_message_length: 5000,
});
const GLOBAL_ROLES = new Set(['global_admin', 'global_moderator', 'global_read_only']);

export function configurationDifferences(config) {
  if (!config) return ['missing_channel_type'];
  const differences = Object.entries(CHANNEL_FEATURES)
    .filter(([key, value]) => config[key] !== value).map(([key]) => key);
  try { assertPrivateGrants(config); }
  catch (error) {
    if (!(error instanceof ChatError)) throw error;
    differences.push('permissions');
  }
  return differences;
}

export async function maintainConfiguration(stream, { repair = false, log = () => {} } = {}) {
  // A failed read must never be mistaken for a missing channel type.
  const { channel_types } = await stream.chat.listChannelTypes();
  if (!channel_types || typeof channel_types !== 'object') {
    throw new ChatError('Chat configuration could not be read.', 503);
  }
  const channels = [];
  for (const name of [PRIVATE_TYPE, TEAM_TYPE]) {
    const current = channel_types[name];
    const differences = configurationDifferences(current);
    let repaired = false;
    if (repair && differences.length) {
      // Explicitly clear unexpected roles: upstream updates can merge the grants map.
      // Preserve Stream's built-in global roles, as the runtime validator does.
      const grants = Object.fromEntries(Object.entries(current?.grants ?? {})
        .map(([role, values]) => [role, GLOBAL_ROLES.has(role) ? values : []]));
      Object.assign(grants, structuredClone(CHANNEL_GRANTS));
      const settings = { name, ...CHANNEL_FEATURES, grants };
      log({ event: 'chat_configuration_repair_started', name, differences });
      if (current) {
        // Omitted fields (moderation, retention, upload limits, etc.) stay unchanged.
        await stream.chat.updateChannelType(settings);
      } else {
        await stream.chat.createChannelType({ ...settings, automod: 'disabled', automod_behavior: 'flag' });
      }
      const verified = await stream.chat.getChannelType({ name });
      if (configurationDifferences(verified).length) {
        throw new ChatError('Chat configuration repair could not be verified.', 503);
      }
      repaired = true;
      log({ event: 'chat_configuration_repair_verified', name, differences });
    }
    channels.push({ name, differences, repaired, ok: repaired || differences.length === 0 });
  }
  return { ok: channels.every(channel => channel.ok), channels };
}
