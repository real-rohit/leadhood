# Google Maps API keys for VentaIQ — Vastu Map module

**For:** the developer who has access to VentaIQ's **Google Cloud Console** project.
**Time needed:** about 20 minutes.
**Outcome:** two restricted API keys, stored in the VentaIQ backend environment, never in git.

> Maps keys are created in **Google Cloud Console** (console.cloud.google.com), **not** in Play Console.
> Play Console is needed only for the optional Android section at the end.

---

## Simplest: one key

Set only `GOOGLE_MAPS_API_KEY` in the backend env; it is used for the map and for Roads / address search.
Such a key cannot have a website restriction (Google rejects it for backend calls) and it reaches the
browser, so **do both of these**: restrict it to the 4 APIs below (Step 1) and set daily quotas + a budget
alert (Step 4). The two-key setup below is the safer option.

## Why two keys (safer)

| Key | Used from | APIs | Restriction | Env variable (backend) |
|---|---|---|---|---|
| **Browser key** | The VentaIQ web app (user's browser) | Map Tiles API | **Websites** (VentaIQ domains only) | `GOOGLE_MAPS_BROWSER_KEY` |
| **Server key** | The VentaIQ backend only | Roads API, Geocoding API | **IP addresses** (backend server's outbound IP) | `GOOGLE_MAPS_SERVER_KEY` |

- The browser key is visible in the browser, which is normal for Google Maps. The website restriction stops other sites from using it.
- Google's web-service APIs (Roads, Geocoding REST) **do not accept website-restricted keys**. That is why they go through the backend with a separate IP-restricted key, which never reaches the browser.
- **Do not reuse** any existing key, such as the "Lets connect cafe" key with 32 APIs. Create fresh keys used only for this module.

---

## Step 0 — Project and billing

1. Open **console.cloud.google.com** and select the **VentaIQ** project. Create one if it doesn't exist.
2. Check **Billing → linked billing account**. Maps APIs do not work without billing; there is a monthly free usage credit.

## Step 1 — Enable the APIs

Go to **APIs & Services → Library**, search for each of these and click **Enable**:

- [ ] **Map Tiles API** (satellite map in the module)
- [ ] **Geocoding API** (address → location)
- [ ] **Roads API** (nearest road → house facing detection)

Nothing else is needed. Don't enable extra APIs on these keys.

## Step 2 — Create the **browser key**

1. Go to **APIs & Services → Credentials → + Create credentials → API key**.
2. Click the new key and rename it to **`ventaiq-vastu-browser`**.
3. **Application restrictions → Websites**, then add each referrer:
   - `https://ventaiq.si/*`
   - `https://www.ventaiq.si/*`
   - `https://app.ventaiq.si/*`
   - `https://ventaiq.in/*`
   - `https://app.ventaiq.in/*`
   - `https://chopati.in/*`
   - `http://localhost:3000/*` (local development only; remove it if not wanted)
4. **API restrictions → Restrict key**, then tick only:
   - Map Tiles API
5. **Save**. Copy the key value to a password manager for Step 5.

## Step 3 — Create the **server key**

1. Find the **outbound (egress) public IP** of the VentaIQ backend server (the Coolify host). On the server, run:
   ```bash
   curl -s https://api.ipify.org
   ```
   If the backend runs on more than one host, collect every host's IP.
2. **Credentials → + Create credentials → API key**, then rename it to **`ventaiq-vastu-server`**.
3. **Application restrictions → IP addresses**, then add the backend IP(s) from point 1. IPv6 too, if the server uses it.
4. **API restrictions → Restrict key**, then tick only:
   - Roads API
   - Geocoding API
5. **Save**. Copy the key value to the password manager.

## Step 4 — Quotas and budget alert (cost safety)

1. **APIs & Services → each API → Quotas & system limits.** Set a per-day cap; suggested starting values:

   | API | Daily cap |
   |---|---|
   | Map Tiles API — 2D tiles | 100,000 |
   | Map Tiles API — create session | 2,000 |
   | Roads API | 5,000 |
   | Geocoding API | 2,000 |

   Raise them later once real usage is known.
2. **Billing → Budgets & alerts → Create budget** for this project, with an email alert at 50%, 90% and 100% (for example ₹2,000 per month).

## Step 5 — Put the keys into the VentaIQ backend

In **Coolify → VentaIQ backend service → Environment variables**, add:

```
GOOGLE_MAPS_BROWSER_KEY=<browser key from Step 2>
GOOGLE_MAPS_SERVER_KEY=<server key from Step 3>
VASTU_MODULE=true
```

An existing single `GOOGLE_MAPS_API_KEY` keeps working as the server key: set only `GOOGLE_MAPS_BROWSER_KEY` next to it, redeploy, check the map loads, and only then put the IP restriction on the old key.

- Then **redeploy the backend**.
- **Never** commit these keys to git, paste them in chat, or put them in frontend env files. The frontend receives the browser key from the backend (`GET /api/vastu/config`) only for logged-in users of organizations with the Vastu module turned on.

## Step 6 — Verify

Replace the placeholders and run:

```bash
# Server key: must work from the backend server…
curl -s "https://roads.googleapis.com/v1/nearestRoads?points=26.5824,74.8436&key=<SERVER_KEY>" | head -c 300

# …and must FAIL from your laptop (IP restriction working):
curl -s "https://roads.googleapis.com/v1/nearestRoads?points=26.5824,74.8436&key=<SERVER_KEY>" | head -c 300
# expected: "PERMISSION_DENIED" / "IP address … not authorized"
```

For the browser key, open the Vastu module in VentaIQ. The satellite map should load. Then open the browser key's **Metrics** tab in Cloud Console to confirm traffic.

To check the browser key is locked, call it from an unlisted site; Google must reject it with "RefererNotAllowedMapError" or an HTTP 403.

## Step 7 — Hand-over checklist

- [ ] 3 APIs enabled (Map Tiles, Geocoding, Roads)
- [ ] `ventaiq-vastu-browser`: Websites restriction + Map Tiles API only
- [ ] `ventaiq-vastu-server`: IP restriction + 2 APIs
- [ ] Daily quotas set, budget alert created
- [ ] `GOOGLE_MAPS_BROWSER_KEY`, `GOOGLE_MAPS_SERVER_KEY`, `VASTU_MODULE=true` set in Coolify, backend redeployed
- [ ] Verification in Step 6 passed
- [ ] Old test keys revoked (any key created earlier for testing Vastu Map)

---

## Optional — Android app (only if the VentaIQ mobile app will show the Vastu map later)

This is the part that needs **Play Console**:

1. **Play Console → VentaIQ app → Test and release → App integrity → App signing** — copy the **SHA-1 certificate fingerprint** of the *app signing key*. Also copy the *upload key* SHA-1 for internal builds.
2. **Cloud Console → Credentials → Create API key** and rename it to `ventaiq-vastu-android`.
3. **Application restrictions → Android apps → Add**: package name (from `mobile/` app config, e.g. `com.ventaiq…`) + each SHA-1 from point 1.
4. **API restrictions:** Maps SDK for Android (and Map Tiles API if the app uses tiles directly).

Not needed for the web module.

---

### Attribution and terms (keep in the UI)

- Google map tiles require the Google logo and the imagery copyright line on the map. The module shows them automatically.
- Building outlines come from Google Open Buildings, Microsoft and OpenStreetMap, merged by VIDA under the ODbL licence. The credit line on the map must stay.
