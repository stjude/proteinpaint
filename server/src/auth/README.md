# Server auth

This directory has the code that controls access to datasets that have credentials configured.
If no dataset credentials are loaded, the server uses `AuthApiOpen`, which applies no auth checks.

## Specifying credentials

Dataset credentials, also called `dsCredentials`, are read once at server startup by `../serverconfig.js`.
The supported ways to set them are:

1. **`process.env.PP_CREDS`**: the credentials as a JSON string, for example from a k8s or podman secret.
   It is parsed and then deleted from `process.env`.
2. **`PP_CREDS_FILE`**: the path to a credentials JSON file, when the server is started with
   `container/envHelpers.mjs`. That script reads the file and passes its content to the server as `PP_CREDS`.
   The server process itself does not need read access to the file. See the comments at the top of
   `container/envHelpers.mjs`.

**Not supported:** a `dsCredentials` entry in `serverconfig.json`, as an object or as a credentials file path,
stops the server at startup, even when `PP_CREDS` is set. This also applies to a `dsCredentials` entry in
`PP_SERVERCONFIG_OVERRIDES`.

These are not deployment options, and are still supported:

- In `debugmode`, a `ProtectedTest` entry is added for test datasets, see `mayUpdateTestDatasets()` in
  `../serverconfig.js`.
- Tests may pass credentials directly to `getAuthApi(app, genomes, config)` in `../auth.ts`, as raw
  `{ dsCredentials }` or as already extracted `{ validatedCreds }`.
- `server/test/testServer.ts` passes its `dsCredentials` option to the test server as `PP_CREDS`.

Once loaded, `extractValidatedCreds()` in `../auth.ts` removes `dsCredentials` from the shared serverconfig
object, so that other code that imports serverconfig cannot read them.

## Credentials format

```
{
  [dslabelPattern]: {
    [routePattern]: {
      [embedderPattern]: { type: 'jwt' | 'basic' | 'forbidden', ... }
    }
  }
}
```

- `dslabelPattern`, `embedderPattern`: an exact value or a glob pattern; list the catch-all `'*'` last.
  A loaded dataset must match only one `dslabelPattern` key, not counting the `'*'` key, otherwise the server
  will not start. The `'*'` dslabel key is the server-wide credential, see below, and is not a default for
  datasets that do not match another key.
  An embedder that does not match any `embedderPattern` key of a route is forbidden, so a catch-all
  `'*': { type: 'forbidden' }` entry is not required.
  An `embedderPattern` key is `'*'`, a host, or a pattern of hosts with `*`, such as `'*.example.org'`. The
  embedder of a request and the key are compared as hosts: without letter case, without a port and without
  a dot at the end. On a server with credentials, a request with an embedder that is not a host gets an error.
  A pattern is of host names: a key with `*` that ends in a number, such as `'127.0.*.1'`, is not one.
  A dataset whose credentials have another kind of key is not loaded, and the server does not start with such a key under
  the `'*'` dslabel key.
  A dataset whose credentials have no embedder entry under any route, such as `{}` or `{ burden: {} }`, is not
  loaded: add an entry under a route, or remove the dataset's entry.
  A key that starts with `#` is treated as a comment and ignored.
- `routePattern`: `'termdb'` allows a public view of aggregated data, `'*'` or `'/**'` protects all routes,
  `'burden'` is for the cumulative burden app.
- `type: 'jwt'`: `secret`, and optionally `dsnames`, `headerKey`, `processor`, `demoToken`, `jwtAlgorithms`.
- `type: 'basic'`: `secret`, or the legacy `password`.
- The type `open` is no longer supported: the server will not start with an entry of that type. Remove the
  entry, or replace it with a `jwt`, `basic`, or `forbidden` entry.

### JWT signing algorithms

The server signs its session tokens with HS512, and accepts a token only when it is signed with HS384 or
HS512, see `auth.jwtOptions.ts`. An embedder portal that cannot switch yet from HS256 can be given a
temporary exception in its own `jwt` credential, which is read once at startup:
`{ "type": "jwt", "secret": "...", "jwtAlgorithms": ["HS256", "HS384", "HS512"] }`.

- Only `HS256`, `HS384`, and `HS512` may be listed, and `HS512` must be included, since the server signs
  its own session and demo tokens with it. Otherwise the server will not start.
- The exception applies only to that credential: other embedders, even of the same dataset, still need
  HS384 or HS512.
- The server logs each credential that accepts HS256 at startup. Remove `jwtAlgorithms` once the portal
  has switched.

### Server-wide credential

The `'*'` dslabel entry applies to every request, except the login routes such as `/jwt-status` and
`/dslogin`, and replaces the legacy `serverconfig.jwt` option, which now stops the server at startup.
For example, `{ "*": { "*": { "portal.example.org": { "type": "jwt", "secret": "..." } } } }`.

- It must have only a `'*'` route, and only `jwt` or `forbidden` credentials that use the default
  `x-ds-access-token` header, otherwise the server will not start. The client sends this header on its first
  request, before it could learn another header name, and the CORS preflight allows a fixed list of headers.
- A request passes with a valid embedder token in the `x-ds-access-token` header, or with an active session
  that was established with the requested dataset's own credential.
- The token's `datasets` list is not matched against the requested dataset. A `dsnames` list in the `'*'`
  credential still requires each listed name in the token's `datasets`. A dataset's own credential, if any,
  still decides access to that dataset.
- The client gets the embedder token from the `getDatasetAccessToken('/**')` argument of `runpp()`. The
  legacy `runpp({ jwt })` argument is no longer supported.
- A dataset with `requiresAuthCred: true` in its dataset file is loaded when any `dslabelPattern` key matches
  it, including the `'*'` key.

See `ServerConfigDsCredentials` and the examples in `auth.dsCredentials.ts`. Older formats are converted by
`mayReshapeDsCredentials()` in the same file.

## Files

| File                    | Purpose                                                                                   |
| ----------------------- | ----------------------------------------------------------------------------------------- |
| `../auth.ts`            | `extractValidatedCreds()` and `getAuthApi()`, which app.ts calls once at launch           |
| `auth.dsCredentials.ts` | validates and normalizes the loaded credentials                                           |
| `auth.demoToken.ts`     | validates a credential's `demoToken` option                                               |
| `Auth.ts`               | the private `Auth` class: sessions, credential matching, token checks                     |
| `AuthApi.ts`            | wraps a private `Auth` instance and exposes only the methods that other server code needs |
| `AuthApiOpen.ts`        | the `AuthApi` replacement when there are no credentials                                   |
| `AuthMiddleWare.ts`     | the app-level auth middleware and the route-level middleware implementations              |
| `AuthRoutes.ts`         | `/dslogin`, `/dslogout`, `/jwt-status`, `/authorizedActions`, `/demoToken`                |
| `protectedRoutes.ts`    | the route-level middlewares to list in a data route's `RouteApi.middlewares[]`            |

## Tests

- Unit tests: `./test/*.unit.spec.ts`, plus `../test/auth.unit.spec.js` and `../test/serverconfig.unit.spec.js`
- Request tests against a launched server: `../test/auth.request.integration.spec.ts`, run with
  `npm run test:request` from the server dir
