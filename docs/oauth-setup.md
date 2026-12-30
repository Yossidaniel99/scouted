# OAuth setup for Exchange XI

This guide is for the site owner. You do not need to be a developer. Exchange XI can keep running with nickname guests even if none of these apps exist yet. A Google, X, or Facebook button appears only after that provider’s keys are saved on Render.

Primary site: `https://exchangexi.com`  
`www.exchangexi.com` redirects to `https://exchangexi.com`.

Keep the Render host registered as well until that URL is unused:

- `https://scouted-bbka.onrender.com`

Auth.js callback URLs. Add the `exchangexi.com` URL first, then the Render URL:

- Google:
  - `https://exchangexi.com/api/auth/callback/google`
  - `https://scouted-bbka.onrender.com/api/auth/callback/google`
- X:
  - `https://exchangexi.com/api/auth/callback/twitter`
  - `https://scouted-bbka.onrender.com/api/auth/callback/twitter`
- Facebook:
  - `https://exchangexi.com/api/auth/callback/facebook`
  - `https://scouted-bbka.onrender.com/api/auth/callback/facebook`

Required public pages:

- Privacy policy: `https://exchangexi.com/privacy`
- Terms: `https://exchangexi.com/terms`
- Data deletion: `https://exchangexi.com/data-deletion`
- Facebook deletion callback: `https://exchangexi.com/api/facebook/data-deletion`

The same pages also exist on the Render host if you still need them during the domain switch:

- `https://scouted-bbka.onrender.com/privacy`
- `https://scouted-bbka.onrender.com/terms`
- `https://scouted-bbka.onrender.com/data-deletion`
- `https://scouted-bbka.onrender.com/api/facebook/data-deletion`

Exchange XI is operated by Yossi Daniel. Contact: `support@exchangexi.com`.

Scopes are intentionally minimal:

- Google: `openid email profile`
- X: default OAuth 2.0 user lookup used by Auth.js (no email)
- Facebook: `email public_profile`

## 1. Create the shared Auth secret

1. On your computer, run `openssl rand -base64 32`.
2. In Render, open the **scouted** web service → **Environment**.
3. Add `AUTH_SECRET` with that value.
4. Add `AUTH_TRUST_HOST` = `true`.
5. Leave `AUTH_URL` as it is on Render until the custom-domain TLS certificate is live. After that, set `AUTH_URL` = `https://exchangexi.com`.
6. `SITE_URL` should be `https://exchangexi.com`. The app uses that for public page URLs, Open Graph tags, the sitemap, and robots. If `SITE_URL` is empty, the app falls back to `https://exchangexi.com`.

`AUTH_SECRET` encrypts sign-in cookies. Do not reuse a password from another site.

## 2. Google

Google requires a privacy policy URL.

1. Open [Google Cloud Console](https://console.cloud.google.com/).
2. Create a project, or pick an existing one. Name it something like `Exchange XI`.
3. Open **APIs & Services** → **OAuth consent screen**.
4. Choose **External**, then fill in:
   - App name: `Exchange XI`
   - User support email: `support@exchangexi.com`
   - Application home page: `https://exchangexi.com`
   - Privacy policy: `https://exchangexi.com/privacy`
   - Terms of service: `https://exchangexi.com/terms`
   - Developer contact: `support@exchangexi.com`
5. On **Scopes**, keep only `openid`, `email`, and `profile` (`.../auth/userinfo.email` and `.../auth/userinfo.profile`).
6. If the app is still in Testing, add your own Google account under **Test users**.
7. Open **APIs & Services** → **Credentials** → **Create credentials** → **OAuth client ID**.
8. Application type: **Web application**.
9. Name: `Exchange XI web`.
10. Authorized JavaScript origins:
    - `https://exchangexi.com`
    - `https://scouted-bbka.onrender.com`
11. Authorized redirect URIs:
    - `https://exchangexi.com/api/auth/callback/google`
    - `https://scouted-bbka.onrender.com/api/auth/callback/google`
12. Click **Create**. Copy the Client ID and Client secret.
13. In Render Environment add:
    - `AUTH_GOOGLE_ID` = Client ID
    - `AUTH_GOOGLE_SECRET` = Client secret
14. Save. Render will redeploy. The Google button then appears on `/signin`.

## 3. X (Twitter)

X uses OAuth 2.0. Email is not provided.

1. Open the [X Developer Portal](https://developer.x.com/en/portal/dashboard).
2. Create a project and an app, or open an existing app.
3. Open the app’s **User authentication settings** and click **Set up**.
4. App permissions: **Read**.
5. Type of App: **Web App, Automated App or Bot**.
6. Callback URI / Redirect URL:
   - `https://exchangexi.com/api/auth/callback/twitter`
   - `https://scouted-bbka.onrender.com/api/auth/callback/twitter`
7. Website URL: `https://exchangexi.com`
8. If asked for a privacy policy or terms URL, use:
   - `https://exchangexi.com/privacy`
   - `https://exchangexi.com/terms`
9. Save. Open **Keys and tokens**.
10. Copy the **OAuth 2.0 Client ID** and **Client Secret**. These are not the old API Key / API Secret.
11. In Render Environment add:
    - `AUTH_TWITTER_ID` = OAuth 2.0 Client ID
    - `AUTH_TWITTER_SECRET` = OAuth 2.0 Client Secret
12. Save and wait for the redeploy.

## 4. Facebook / Meta

Meta requires a privacy policy URL and a data-deletion URL.

1. Open [Meta for Developers](https://developers.facebook.com/) and log in.
2. Click **My Apps** → **Create App**.
3. Choose an app type that allows Facebook Login, then name it `Exchange XI`.
4. In the app dashboard, add the **Facebook Login** product. Choose **Web**.
5. Site URL: `https://exchangexi.com`
6. Open **Facebook Login** → **Settings**.
7. Turn on **Client OAuth Login** and **Web OAuth Login**.
8. Valid OAuth Redirect URIs:
   - `https://exchangexi.com/api/auth/callback/facebook`
   - `https://scouted-bbka.onrender.com/api/auth/callback/facebook`
9. Open **App settings** → **Basic**.
10. Add:
    - App Domains: `exchangexi.com`
    - Privacy Policy URL: `https://exchangexi.com/privacy`
    - Terms of Service URL: `https://exchangexi.com/terms`
    - User data deletion: choose **Data deletion callback URL** and enter `https://exchangexi.com/api/facebook/data-deletion`
    - If Meta asks for a data deletion instructions URL instead, use `https://exchangexi.com/data-deletion`
11. Copy the **App ID** and **App Secret**.
12. In Render Environment add:
    - `AUTH_FACEBOOK_ID` = App ID
    - `AUTH_FACEBOOK_SECRET` = App Secret
13. While the app is in Development mode, add yourself under **Roles** so you can sign in. Switch the app to Live after the privacy, terms, and deletion pages are public on `https://exchangexi.com`.

## 5. Render environment variables

Add these on the **scouted** web service. Leave a provider blank to hide that button.

| Name | Purpose |
| --- | --- |
| `AUTH_SECRET` | Required for any social sign-in |
| `AUTH_TRUST_HOST` | `true` on Render |
| `AUTH_URL` | Leave the current Render value until TLS is live, then `https://exchangexi.com` |
| `SITE_URL` | `https://exchangexi.com` |
| `AUTH_GOOGLE_ID` | Google client ID |
| `AUTH_GOOGLE_SECRET` | Google client secret |
| `AUTH_TWITTER_ID` | X OAuth 2.0 client ID |
| `AUTH_TWITTER_SECRET` | X OAuth 2.0 client secret |
| `AUTH_FACEBOOK_ID` | Meta app ID |
| `AUTH_FACEBOOK_SECRET` | Meta app secret |

After saving, open `https://exchangexi.com/signin` and confirm that only the configured buttons appear.

## 6. What to check after setup

1. Play as a guest with a nickname and make a trade.
2. Sign in with Google, X, or Facebook on that same browser. The guest cash and trades should still be there.
3. Sign out, then sign in with the same social account on another browser. The same portfolio should return.
4. A nickname-only guest cannot be recovered on a new device. That is why the app asks guests to sign in.
