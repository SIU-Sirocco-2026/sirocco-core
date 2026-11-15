// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { identityManifestSchema, identityClientRepresentation, identityClientDifferences } from '../scripts/identity-client.mjs';
const manifest = { schema: 'sirocco.oidc-client@1', clientId: 'consumer', name: 'Ứng dụng',
  redirectUris: ['http://localhost:18085/callback'], roles: ['reviewer'], roleClaim: 'consumer_roles' };
test('manifest OIDC từ chối redirect không an toàn và claim/token ngoài hợp đồng', () => {
  assert.ok(identityManifestSchema.safeParse(manifest).success);
  for (const redirect of ['http://example.org/callback', 'https://example.org/*', 'https://example.org/%2A',
    'https://user:password@example.org/callback', 'https://example.org/callback?forward=x', 'https://example.org/callback#fragment']) {
    assert.equal(identityManifestSchema.safeParse({ ...manifest, redirectUris: [redirect] }).success, false);
  }
  for (const change of [{ roleClaim: 'sub' }, { roleClaim: 'nonce' }, { secret: 'private' }, { roles: ['reviewer', 'reviewer'] }]) {
    assert.equal(identityManifestSchema.safeParse({ ...manifest, ...change }).success, false);
  }
});
test('đối soát OIDC phát hiện mất PKCE, bật flow khác và client bị disable', () => {
  const expected = identityClientRepresentation(manifest);
  assert.deepEqual(identityClientDifferences(expected, expected), []);
  for (const [field, value] of [['enabled', false], ['publicClient', true], ['fullScopeAllowed', true], ['directAccessGrantsEnabled', true]]) {
    assert.ok(identityClientDifferences({ ...expected, [field]: value }, expected).includes(field));
  }
  assert.ok(identityClientDifferences({ ...expected, attributes: {} }, expected).includes('pkce'));
  assert.ok(identityClientDifferences({ ...expected, protocolMappers: [] }, expected).includes('protocolMappers'));
});
