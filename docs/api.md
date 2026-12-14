# Pharmiqo API v1

Base path `/api/v1`. JSON only. Shared by the web app and the Android client (M11).

## Conventions

- **Auth:** Better Auth session cookie (`pharmiqo.session_token`) for the web. Bearer tokens for Android are added in M11.
- **CSRF:** a cookie-authenticated `POST/PUT/PATCH/DELETE` must send an `Origin` header equal to the app origin, otherwise `403 CSRF`.
- **Authorization:** decided on the server on every request from the session → active membership → role permissions → granted active branches. Client-supplied branch or organization ids are never trusted.
- **Errors:** `{"error": {"code": "...", "message": "...", "details"?: [...]}}` with `Cache-Control: no-store`.

| Status | code               | When                                                                                   |
| ------ | ------------------ | -------------------------------------------------------------------------------------- |
| 400    | `BAD_JSON`         | body is not valid JSON                                                                 |
| 401    | `UNAUTHENTICATED`  | no session, expired or revoked, or membership disabled                                 |
| 403    | `FORBIDDEN`        | missing permission                                                                     |
| 403    | `BRANCH_FORBIDDEN` | branch not granted, closed, another organization's, or unknown (same response for all) |
| 403    | `CSRF`             | cross-site cookie request                                                              |
| 422    | `VALIDATION`       | `details: [{path, message}]`                                                           |
| 500    | `INTERNAL`         | unexpected; details are logged server-side only                                        |

## Endpoints

### `GET /api/v1/health`

Public. `200 {"status":"ok","db":"ok"}` or `503 {"status":"degraded","db":"unreachable"}`.

### `GET /api/v1/me`

Any signed-in staff.

```json
{
  "user": { "id": "…", "name": "Rina", "email": "rina@example.test", "username": "rina" },
  "organization": { "id": "uuid", "name": "Nirvana Demo Pharmacy", "nameBn": "…" },
  "role": { "id": "uuid", "name": "Cashier" },
  "permissions": ["dashboard.view"],
  "branches": [{ "id": "uuid", "code": "MAIN", "name": "Main Branch", "nameBn": "…" }],
  "currentBranch": { "id": "uuid", "code": "MAIN", "name": "Main Branch", "nameBn": "…" }
}
```

### `PUT /api/v1/me/branch`

Any signed-in staff. Body `{"branchId": "uuid"}`. Sets the `pharmiqo.branch` cookie (HttpOnly, 12 h) and writes audit event `session.branch_switched`. `200 {"currentBranch": {...}}`; `403 BRANCH_FORBIDDEN`; `422 VALIDATION`.

### Auth (Better Auth, `/api/auth/*`)

`POST /sign-in/username` `{username, password}` · `POST /sign-in/email` `{email, password}` · `POST /sign-out` · `GET /get-session`. Sign-up is disabled. Sign-in is limited to `AUTH_SIGNIN_RATE_MAX` (default 10) attempts per IP per minute → `429`. A disabled staff member gets `403 {"code":"ACCOUNT_DISABLED"}`.
