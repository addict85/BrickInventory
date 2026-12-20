/** docs/openapi-v2.json from the contract. Every named schema of an area becomes a component;
 * that way a set appears once in the file, not in every route. */
import { z } from 'zod';
import { type Access, type Route, ErrorBody, ErrorCode, PATH } from './base';
import { AREAS } from './index';
import { API_VERSION } from './version';
import { REQUEST_PROOF } from './device';

const MIME: Record<NonNullable<Route['kind']>, string> = {
  pdf: 'application/pdf',
  file: 'application/octet-stream',
  stream: 'text/event-stream',
  csv: 'text/csv',
  zip: 'application/zip',
};
const URI = (id: string) => `#/components/schemas/${id}`;

/** The credentials behind each `access`. The cookie names are those over TLS (src/http/sessionCookie.ts,
 * src/shares/http/guestGuard.ts); without TLS they lose the `__Host-` prefix. */
const SECURITY_SCHEMES = {
  session: { type: 'apiKey', in: 'cookie', name: '__Host-bim.sid', description: 'The browser session.' },
  token: { type: 'http', scheme: 'bearer', description: "An app's access token." },
  shareGuest: { type: 'http', scheme: 'Share', description: "The app's guest session of a read-only share." },
  shareCookie: {
    type: 'apiKey',
    in: 'cookie',
    name: '__Host-bim.share',
    description: "The browser's guest session of a read-only share.",
  },
};
/** OpenAPI 3.1 allows role names in a requirement that is not OAuth: `admin` is the account's role. */
const SECURITY: Record<Access, Partial<Record<keyof typeof SECURITY_SCHEMES, string[]>>[]> = {
  public: [],
  guest: [{ shareGuest: [] }, { shareCookie: [] }],
  login: [{ session: [] }, { token: [] }],
  admin: [{ session: ['admin'] }, { token: ['admin'] }],
};

/** All named schemas: export name → schema. A duplicate name is an error. */
export function namedSchemas(): Map<string, z.ZodType> {
  const from = new Map<string, z.ZodType>([
    ['ErrorBody', ErrorBody],
    ['ErrorCode', ErrorCode],
  ]);
  for (const [area, mod] of Object.entries(AREAS)) {
    for (const [name, value] of Object.entries(mod)) {
      if (!(value instanceof z.ZodType) || from.get(name) === value) continue;
      if (from.has(name)) throw new Error(`schema ${name} exists twice (last in ${area})`);
      from.set(name, value);
    }
  }
  return from;
}

function components() {
  const register = z.registry<{ id: string }>();
  const named = new Map<z.ZodType, string>();
  const take = (schema: z.ZodType | undefined, id: string) => {
    if (!schema || named.has(schema)) return;
    register.add(schema, { id });
    named.set(schema, id);
  };
  for (const [name, schema] of namedSchemas()) take(schema, name);
  for (const mod of Object.values(AREAS))
    for (const [key, r] of Object.entries(mod.routes as Record<string, Route>)) {
      const id = key.replace(/[^A-Za-z0-9]+/g, '_').replace(/_+$/, '');
      take(r.response, id);
      take(r.event, `${id}_event`);
      take(r.precondition, `${id}_conflict`);
    }
  return { register, named };
}

function success(r: Route, named: Map<z.ZodType, string>) {
  const ref = (s: z.ZodType) => ({ schema: { $ref: URI(named.get(s) ?? '') } });
  if (r.response) return { description: 'Success', content: { 'application/json': ref(r.response) } };
  return { description: 'Success', content: { [MIME[r.kind ?? 'file']]: r.event ? ref(r.event) : {} } };
}

function pathParameters(path: string) {
  return [...path.matchAll(/:(\w+)/g)].map(m => {
    const p = z.toJSONSchema((PATH as Record<string, z.ZodType>)[m[1] ?? ''] ?? z.never(), {
      io: 'input',
      unrepresentable: 'any',
    });
    delete p.$schema;
    return { name: m[1], in: 'path', required: true, schema: p } as Record<string, unknown>;
  });
}

function queryParameters(r: Route): Record<string, unknown>[] {
  if (!r.query) return [];
  const s = z.toJSONSchema(r.query, { io: 'input', unrepresentable: 'any' });
  const mandatory = new Set(s.required ?? []);
  return Object.entries(s.properties ?? {}).map(([name, schema]) => ({
    name,
    in: 'query',
    required: mandatory.has(name),
    schema,
    ...((schema as { deprecated?: boolean }).deprecated ? { deprecated: true } : {}),
  }));
}

function requestBody(r: Route): Record<string, unknown> | undefined {
  const body = r.input ? z.toJSONSchema(r.input, { io: 'input', unrepresentable: 'any' }) : undefined;
  delete body?.$schema;
  if (r.form)
    return {
      content: {
        'multipart/form-data': {
          schema: {
            ...body,
            type: 'object',
            properties: { file: { type: 'string', format: 'binary' }, ...body?.properties },
          },
        },
      },
    };
  return body ? { content: { 'application/json': { schema: body } } } : undefined;
}

function operation(
  r: Route,
  named: Map<z.ZodType, string>,
  tag: string,
  parameters: Record<string, unknown>[],
): Record<string, unknown> {
  const ifMatch = r.precondition
    ? [
        {
          name: 'If-Match',
          in: 'header',
          required: false,
          description: 'The `version` of the entry the edit was made on; without it the last write wins.',
          schema: { type: 'string', pattern: '^(W/)?"?[0-9]{1,19}"?$' },
        },
      ]
    : [];
  const ifNoneMatch = r.conditional
    ? [
        {
          name: 'If-None-Match',
          in: 'header',
          required: false,
          description: 'The ETag of the page the client holds; unchanged, the answer is 304 without a body.',
          schema: { type: 'string' },
        },
      ]
    : [];
  const all = [...parameters, ...ifMatch, ...ifNoneMatch];
  const op: Record<string, unknown> = {
    tags: [tag],
    security: SECURITY[r.access],
    ...(all.length ? { parameters: all } : {}),
    responses: {
      200: r.conditional
        ? { ...success(r, named), headers: { ETag: { description: 'Tag of this body', schema: { type: 'string' } } } }
        : success(r, named),
      ...(r.conditional ? { 304: { description: 'Not modified: the page is the one named in If-None-Match' } } : {}),
      ...(r.precondition
        ? {
            409: {
              description: 'edit_conflict: the entry changed since the version in If-Match',
              content: { 'application/json': { schema: { $ref: URI(named.get(r.precondition) ?? '') } } },
            },
          }
        : {}),
      default: { description: 'Error', content: { 'application/json': { schema: { $ref: URI('ErrorBody') } } } },
    },
  };
  const body = requestBody(r);
  if (body) op.requestBody = body;
  if (r.secret) op['x-secret'] = true;
  if (r.small) op['x-small'] = true;
  if (r.conditional) op['x-conditional'] = true;
  if (r.stepUp) op['x-step-up'] = r.stepUp;
  if (r.clients) op['x-clients'] = r.clients;
  if (r.linked) op['x-linked'] = true;
  if (r.deprecated) {
    op.deprecated = true;
    op.description = r.deprecated;
  }
  return op;
}

export function openapi(): Record<string, unknown> {
  const { register, named } = components();
  const { schemas } = z.toJSONSchema(register, { uri: URI, unrepresentable: 'any' });
  for (const s of Object.values(schemas)) {
    delete s.$schema;
    delete s.$id;
  }

  const paths: Record<string, Record<string, unknown>> = {};
  for (const [area, mod] of Object.entries(AREAS)) {
    for (const [contractKey, r] of Object.entries(mod.routes as Record<string, Route>)) {
      const [method = '', path = ''] = contractKey.split(' ');
      const parameters = [...pathParameters(path), ...queryParameters(r)];
      const oaPath = path.replace(/:(\w+)/g, '{$1}');
      paths[oaPath] ??= {};
      paths[oaPath][method.toLowerCase()] = operation(r, named, area, parameters);
    }
  }
  const sorted = <T>(o: Record<string, T>) =>
    Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
  return {
    openapi: '3.1.0',
    info: {
      title: 'BrickInventory API',
      version: String(API_VERSION),
      description: 'API v2, generated from src/contract/ (npm run contract). Do not edit by hand.',
    },
    paths: sorted(paths),
    components: {
      securitySchemes: SECURITY_SCHEMES,
      schemas: sorted(schemas),
      headers: {
        [REQUEST_PROOF.header]: {
          description: REQUEST_PROOF.description,
          schema: { type: 'string', pattern: proofPattern() },
        },
      },
    },
  };
}

/** The header as one line, in the order the app writes the fields (optional ones first); the server takes
 * any order. */
function proofPattern(): string {
  const optional: readonly string[] = REQUEST_PROOF.optional;
  const fields = Object.entries(REQUEST_PROOF.fields).map(([n, re]): [string, string] => [
    n,
    `${n}=${re.source.slice(1, -1)}`,
  ]);
  const leading = fields.filter(([n]) => optional.includes(n)).map(([, f]) => `(?:${f};)?`);
  const required = fields.filter(([n]) => !optional.includes(n)).map(([, f]) => f);
  return `^${leading.join('')}${required.join(';')}$`;
}
