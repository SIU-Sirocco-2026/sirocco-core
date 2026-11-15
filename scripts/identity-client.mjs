// SPDX-License-Identifier: Apache-2.0
import { readFile } from 'node:fs/promises';
import { timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { z } from 'zod';

function exactRedirect(value) {
  try {
    const url = new URL(value);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    return (url.protocol === 'https:' || (url.protocol === 'http:' && local)) &&
      !url.username && !url.password && !url.search && !url.hash &&
      !value.includes('*') && !/%2a/i.test(value);
  } catch { return false; }
}
const identifier = z.string().regex(/^[a-z][a-z0-9_-]{0,59}$/);
export const identityManifestSchema = z.object({
  schema: z.literal('sirocco.oidc-client@1'),
  clientId: identifier,
  name: z.string().min(1).max(100),
  redirectUris: z.array(z.string().max(2048).refine(exactRedirect)).min(1).max(10)
    .refine(uris => new Set(uris).size === uris.length),
  roles: z.array(identifier).min(1).max(20).refine(roles => new Set(roles).size === roles.length),
  roleClaim: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/)
    .refine(name => !['sub', 'iss', 'aud', 'exp', 'iat', 'nbf', 'nonce', 'azp', 'sid', 'auth_time', 'acr', 'amr', 'at_hash', 'c_hash'].includes(name)),
}).strict();

export function identityClientRepresentation(manifest) {
  return {
    clientId: manifest.clientId, name: manifest.name, protocol: 'openid-connect',
    enabled: true, clientAuthenticatorType: 'client-secret', publicClient: false, bearerOnly: false,
    standardFlowEnabled: true, implicitFlowEnabled: false, directAccessGrantsEnabled: false,
    serviceAccountsEnabled: false, fullScopeAllowed: false,
    redirectUris: manifest.redirectUris, webOrigins: [], defaultClientScopes: [], optionalClientScopes: [],
    attributes: { 'pkce.code.challenge.method': 'S256' },
    protocolMappers: [{ name: 'sirocco-client-roles', protocol: 'openid-connect',
      protocolMapper: 'oidc-usermodel-client-role-mapper', config: {
        'usermodel.clientRoleMapping.clientId': manifest.clientId,
        'claim.name': manifest.roleClaim, 'jsonType.label': 'String', multivalued: 'true',
        'id.token.claim': 'true', 'access.token.claim': 'false', 'userinfo.token.claim': 'false',
      } }],
  };
}

function sameArray(left, right) {
  return Array.isArray(left) && Array.isArray(right) &&
    JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
}
export function identityClientDifferences(actual, expected) {
  const differences = [];
  for (const [name, value] of Object.entries(expected)) {
    if (['attributes', 'protocolMappers'].includes(name)) continue;
    if (Array.isArray(value) ? !sameArray(actual[name], value) : actual[name] !== value) differences.push(name);
  }
  if (actual.attributes?.['pkce.code.challenge.method'] !== 'S256') differences.push('pkce');
  const mappers = actual.protocolMappers || [];
  const expectedMapper = expected.protocolMappers[0];
  if (mappers.length !== 1 || mappers[0].name !== expectedMapper.name ||
      mappers[0].protocolMapper !== expectedMapper.protocolMapper || mappers[0].protocol !== expectedMapper.protocol ||
      Object.entries(expectedMapper.config).some(([key, value]) => mappers[0].config?.[key] !== value)) differences.push('protocolMappers');
  return differences;
}

class IdentityError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}

export async function onboardIdentity(manifest, mode, env = process.env) {
  manifest = identityManifestSchema.parse(manifest);
  if (!['validate', 'preview', 'apply'].includes(mode)) throw new IdentityError('IDENTITY_MODE_INVALID');
  const expected = identityClientRepresentation(manifest);
  if (mode === 'validate') return { status: 'valid', manifest, client: expected };
  const base = new URL(env.CORE_IDENTITY_URL);
  if (!exactRedirect(base.href) || base.pathname !== '/') throw new IdentityError('IDENTITY_URL_INVALID');
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(env.CORE_IDENTITY_REALM || '') || !env.CORE_IDENTITY_ADMIN_TOKEN)
    throw new IdentityError('IDENTITY_OPERATOR_CONFIGURATION');
  const secret = env.CORE_IDENTITY_CLIENT_SECRET;
  if (mode === 'apply' && (typeof secret !== 'string' || secret.length < 32 || secret.length > 512))
    throw new IdentityError('IDENTITY_CLIENT_SECRET_REQUIRED');
  const endpoint = new URL('/admin/realms/' + env.CORE_IDENTITY_REALM + '/', base);
  async function request(path, method = 'GET', body, conflictAllowed = false) {
    const response = await fetch(new URL(path, endpoint), {
      method, redirect: 'manual', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + env.CORE_IDENTITY_ADMIN_TOKEN, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (conflictAllowed && response.status === 409) return undefined;
    if (!response.ok) throw new IdentityError('IDENTITY_HTTP_' + response.status, response.status);
    if (response.status === 204 || response.status === 201) return undefined;
    return response.json();
  }
  async function existing() {
    const matches = await request('clients?clientId=' + encodeURIComponent(manifest.clientId));
    const exact = matches.filter(client => client.clientId === manifest.clientId);
    if (exact.length > 1) throw new IdentityError('IDENTITY_CLIENT_AMBIGUOUS');
    return exact[0] ? request('clients/' + encodeURIComponent(exact[0].id)) : undefined;
  }
  let client = await existing();
  let created = false;
  if (!client && mode === 'apply') {
    // Mapper và chính sách flow được gửi trong cùng request tạo client.
    await request('clients', 'POST', { ...expected, secret }, true);
    client = await existing();
    created = true;
    if (!client) throw new IdentityError('IDENTITY_CREATE_UNCONFIRMED');
  }
  if (!client) return { status: 'will-create', clientId: manifest.clientId, rolesToCreate: manifest.roles };
  const differences = identityClientDifferences(client, expected);
  if (differences.length) return { status: 'conflict', clientId: manifest.clientId, fields: differences };
  const path = 'clients/' + encodeURIComponent(client.id);
  if (mode === 'apply') {
    const current = await request(path + '/client-secret');
    const bytes = Buffer.from(current.value || '');
    const supplied = Buffer.from(secret);
    if (bytes.length !== supplied.length || !timingSafeEqual(bytes, supplied)) throw new IdentityError('IDENTITY_CLIENT_SECRET_MISMATCH');
  }
  const roles = await request(path + '/roles');
  const missing = manifest.roles.filter(name => !roles.some(role => role.name === name));
  if (mode === 'apply') {
    for (const name of missing) await request(path + '/roles', 'POST', { name }, true);
    const actualRoles = await request(path + '/roles');
    if (manifest.roles.some(name => !actualRoles.some(role => role.name === name))) throw new IdentityError('IDENTITY_ROLES_UNCONFIRMED');
  }
  return { status: mode === 'preview' && missing.length ? 'will-create-roles' : created || missing.length ? 'applied' : 'unchanged',
    clientId: manifest.clientId, clientUuid: client.id, rolesToCreate: mode === 'preview' ? missing : [],
    secretCheck: mode === 'apply' ? 'matched' : 'not-checked', roleClaim: manifest.roleClaim,
    userRoleAssignments: 'operator-managed' };
}

async function main() {
  const [mode, path, ...extra] = process.argv.slice(2);
  if (!path || extra.length) throw new IdentityError('USAGE_IDENTITY_CLIENT_VALIDATE_PREVIEW_APPLY_MANIFEST');
  const bytes = await readFile(path);
  if (bytes.length > 16384) throw new IdentityError('IDENTITY_MANIFEST_TOO_LARGE');
  const result = await onboardIdentity(JSON.parse(bytes.toString('utf8')), mode);
  console.log(JSON.stringify(result, null, 2));
  if (result.status === 'conflict') process.exitCode = 2;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    console.error(JSON.stringify({ status: 'failed', code: error.code || 'IDENTITY_CONFIGURATION_OR_TRANSPORT_FAILED',
      ...(Array.isArray(error.issues) ? { fields: error.issues.map(issue => ({ path: issue.path.join('.'), code: issue.code })) } : {}) }));
    process.exitCode = 1;
  });
}
