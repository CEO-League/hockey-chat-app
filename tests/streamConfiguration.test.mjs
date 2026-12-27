import test from 'node:test';
import assert from 'node:assert/strict';
import { CHANNEL_GRANTS, PRIVATE_TYPE, TEAM_TYPE } from '../supabase/functions/_shared/streamPolicy.mjs';
import { CHANNEL_FEATURES, maintainConfiguration } from '../supabase/functions/_shared/streamConfiguration.mjs';

function fixture() {
  const healthy = () => ({ ...CHANNEL_FEATURES, grants: structuredClone(CHANNEL_GRANTS), automod: 'AI', commands: ['giphy'] });
  const types = { [PRIVATE_TYPE]: healthy(), [TEAM_TYPE]: healthy() };
  const writes = [];
  const logs = [];
  const stream = { chat: {
    listChannelTypes: async () => ({ channel_types: structuredClone(types) }),
    getChannelType: async ({ name }) => structuredClone(types[name]),
    updateChannelType: async settings => {
      writes.push(settings);
      const before = types[settings.name];
      types[settings.name] = { ...before, ...settings, grants: { ...before.grants, ...settings.grants } };
    },
    createChannelType: async settings => { writes.push(settings); types[settings.name] = settings; },
  } };
  return { types, writes, logs, stream, options: { repair: true, log: record => logs.push(record) } };
}

test('healthy check and repeated setup never write', async () => {
  const f = fixture();
  f.types[PRIVATE_TYPE].grants.channel_member.reverse();
  f.types[PRIVATE_TYPE].grants.global_admin = ['read-channel'];
  assert.equal((await maintainConfiguration(f.stream)).ok, true);
  assert.equal((await maintainConfiguration(f.stream, f.options)).ok, true);
  assert.deepEqual(f.writes, []);
});

test('read-only check reports permission, feature and missing-type drift', async () => {
  const f = fixture();
  f.types[PRIVATE_TYPE].grants.user = ['read-channel'];
  f.types[PRIVATE_TYPE].quotes = false;
  delete f.types[TEAM_TYPE];
  const report = await maintainConfiguration(f.stream);
  assert.equal(report.ok, false);
  assert.deepEqual(report.channels[0].differences, ['quotes', 'permissions']);
  assert.deepEqual(report.channels[1].differences, ['missing_channel_type']);
  assert.deepEqual(f.writes, []);
});

test('repair restores features and exact grants, clears unknown roles and preserves unmanaged settings', async () => {
  const f = fixture();
  const current = f.types[PRIVATE_TYPE];
  current.grants.user = ['read-channel'];
  current.grants.channel_member = ['read-channel'];
  current.grants.channel_owner = ['update-channel-members'];
  current.grants.global_admin = ['read-channel'];
  current.uploads = false;
  const report = await maintainConfiguration(f.stream, f.options);
  assert.equal(report.ok, true);
  assert.equal(f.writes.length, 1);
  assert.equal(report.channels[0].repaired, true);
  const repaired = f.types[PRIVATE_TYPE];
  for (const [role, grants] of Object.entries(CHANNEL_GRANTS)) assert.deepEqual(repaired.grants[role], grants);
  assert.deepEqual(repaired.grants.channel_owner, []);
  assert.deepEqual(repaired.grants.global_admin, ['read-channel']);
  assert.equal(repaired.automod, 'AI');
  assert.deepEqual(repaired.commands, ['giphy']);
  assert.equal(repaired.uploads, true);
  assert.equal(f.logs.length, 2);
  await maintainConfiguration(f.stream, f.options);
  assert.equal(f.writes.length, 1);
});

test('missing channel type is created with explicit restrictive grants', async () => {
  const f = fixture();
  delete f.types[TEAM_TYPE];
  assert.equal((await maintainConfiguration(f.stream, f.options)).ok, true);
  assert.deepEqual(f.writes[0].grants, CHANNEL_GRANTS);
  assert.equal(f.writes[0].name, TEAM_TYPE);
});

test('upstream read failure never triggers writes', async () => {
  const f = fixture();
  f.stream.chat.listChannelTypes = async () => { throw new Error('unavailable'); };
  await assert.rejects(maintainConfiguration(f.stream, f.options), /unavailable/);
  assert.deepEqual(f.writes, []);
});

test('failed writes and read-back verification cannot report success', async () => {
  for (const failure of ['write', 'read', 'unchanged']) {
    const f = fixture();
    f.types[PRIVATE_TYPE].replies = false;
    if (failure === 'write') f.stream.chat.updateChannelType = async () => { throw new Error('write failed'); };
    if (failure === 'read') f.stream.chat.getChannelType = async () => { throw new Error('read failed'); };
    if (failure === 'unchanged') f.stream.chat.updateChannelType = async () => {};
    await assert.rejects(maintainConfiguration(f.stream, f.options));
    assert.equal(f.logs.some(record => record.event === 'chat_configuration_repair_verified'), false);
  }
});

test('check identifies exact role mismatches without changing permissions', async () => {
  const f = fixture();
  f.types[PRIVATE_TYPE].grants.channel_member = f.types[PRIVATE_TYPE].grants.channel_member.filter(g => g !== 'create-message');
  f.types[PRIVATE_TYPE].grants.user = ['read-channel'];
  const report = await maintainConfiguration(f.stream);
  const details = report.channels[0].permissionDetails;
  assert.deepEqual(details.find(d => d.role === 'user').extra, ['read-channel']);
  assert.deepEqual(details.find(d => d.role === 'channel_member').missing, ['create-message']);
  assert.deepEqual(report.channels[0].runtimePermissionDetails, details);
  assert.deepEqual(f.writes, []);
});

test('check detects differing permissions returned to token issuance', async () => {
  const f = fixture();
  f.stream.chat.getChannelType = async ({ name }) => {
    const config = structuredClone(f.types[name]);
    config.grants.user = ['create-channel'];
    return config;
  };
  const report = await maintainConfiguration(f.stream);
  assert.equal(report.ok, false);
  assert.deepEqual(report.channels[0].differences, []);
  assert.deepEqual(report.channels[0].runtimeDifferences, ['permissions']);
  assert.deepEqual(report.channels[0].runtimePermissionDetails[0].extra, ['create-channel']);
  assert.deepEqual(f.writes, []);
});
