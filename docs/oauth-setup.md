# OAuth setup for Exchange XI

This guide is for the site owner. You do not need to be a developer. Exchange XI can keep running with nickname guests even if none of these apps exist yet. A Google, X, or Facebook button appears only after that provider’s keys are saved on Render.

Live site: `https://scouted-bbka.onrender.com`

If you later add a custom domain such as `exchangexi.com`, repeat the callback URL and site URL steps with `https://exchangexi.com` as well as the Render URL. Keep both until the old URL is unused.

Auth.js callback URLs:

- Google: `https://scouted-bbka.onrender.com/api/auth/callback/google`
- X: `https://scouted-bbka.onrender.com/api/auth/callback/twitter`
- Facebook: `https://scouted-bbka.onrender.com/api/auth/callback/facebook`

Custom domain examples:

- `https://exchangexi.com/api/auth/callback/google`
- `https://exchangexi.com/api/auth/callback/twitter`
- `https://exchangexi.com/api/auth/callback/facebook`

Required public pages (already in the app):

- Privacy policy: `https://scouted-bbka.onrender.com/privacy`
- Terms: `https://scouted-bbka.onrender.com/terms`
- Data deletion: `https://scouted-bbka.onrender.com/data-deletion`
- Facebook deletion callback: `https://scouted-bbka.onrender.com/api/facebook/data-deletion`

Before Google or Meta review, replace the operator placeholders on `/privacy`, `/terms`, and `/data-deletion`.

Scopes are intentionally minimal:

- Google: `openid email profile`
- X: default OAuth 2.0 user lookup used by Auth.js (no email)
- Facebook: `email public_profile`

## 1. Create the shared Auth secret

1. On your computer, run `openssl rand -base64 32`.
2. In Render, open the **scouted** web service → **Environment**.
3. Add `AUTH_SECRET` with that value.
4. Add `AUTH_TRUST_HOST` = `true`.
5. Add `AUTH_URL` = `https://scouted-bbka.onrender.com`.

`AUTH_SECRET` encrypts sign-in cookies. Do not reuse a password from another site.

## 2. Google

Google requires a privacy policy URL.

1. Open [Google Cloud Console](https://console.cloud.google.com/).
2. Create a project, or pick an existing one. Name it something like `Exchange XI`.
3. Open **APIs & Services** → **OAuth consent screen**.
4. Choose **External**, then fill in:
   - App name: `Exchange XI`
   - User support email: your email
   - Application home page: `https://scouted-bbka.onrender.com`
   - Privacy policy: `https://scouted-bbka.onrender.com/privacy`
   - Terms of service: `https://scouted-bbka.onrender.com/terms`
   - Developer contact: your email
5. On **Scopes**, keep only `openid`, `email`, and `profile` (`.../auth/userinfo.email` and `.../auth/userinfo.profile`).
6. If the app is still in Testing, add your own Google account under **Test users**.
7. Open **APIs & Services** → **Credentials** → **Create credentials** → **OAuth client ID**.
8. Application type: **Web application**.
9. Name: `Exchange XI web`.
10. Authorized JavaScript origins:
    - `https://scouted-bbka.onrender.com`
11. Authorized redirect URIs:
    - `https://scouted-bbka.onrender.com/api/auth/callback/google`
12. Click **Create**. Copy the Client ID and Client secret.
13. In Render Environment add:
    - `AUTH_GOOGLE_ID` = Client ID
    - `AUTH_GOOGLE_SECRET` = Client secret
14. Save. Render will redeploy. The Google button then appears on `/signin`.

When you add `exchangexi.com`, add that origin and `https://exchangexi.com/api/auth/callback/google` on the same Google client.

## 3. X (Twitter)

X uses OAuth 2.0. Email is not provided.

1. Open the [X Developer Portal](https://developer.x.com/en/portal/dashboard).
2. Create a project and an app, or open an existing app.
3. Open the app’s **User authentication settings** and click **Set up**.
4. App permissions: **Read**.
5. Type of App: **Web App, Automated App or Bot**.
6. Callback URI / Redirect URL:
   - `https://scouted-bbka.onrender.com/api/auth/callback/twitter`
7. Website URL: `https://scouted-bbka.onrender.com`
8. If asked for a privacy policy or terms URL, use:
   - `https://scouted-bbka.onrender.com/privacy`
   - `https://scouted-bbka.onrender.com/terms`
9. Save. Open **Keys and tokens**.
10. Copy the **OAuth 2.0 Client ID** and **Client Secret**. These are not the old API Key / API Secret.
11. In Render Environment add:
    - `AUTH_TWITTER_ID` = OAuth 2.0 Client ID
    - `AUTH_TWITTER_SECRET` = OAuth 2.0 Client Secret
12. Save and wait for the redeploy.

When you add `exchangexi.com`, add `https://exchangexi.com/api/auth/callback/twitter` as another callback URL.

## 4. Facebook / Meta

Meta requires a privacy policy URL and a data-deletion URL.

1. Open [Meta for Developers](https://developers.facebook.com/) and log in.
2. Click **My Apps** → **Create App**.
3. Choose an app type that allows Facebook Login, then name it `Exchange XI`.
4. In the app dashboard, add the **Facebook Login** product. Choose **Web**.
5. Site URL: `https://scouted-bbka.onrender.com`
6. Open **Facebook Login** → **Settings**.
7. Turn on **Client OAuth Login** and **Web OAuth Login**.
8. Valid OAuth Redirect URIs:
   - `https://scouted-bbka.onrender.com/api/auth/callback/facebook`
9. Open **App settings** → **Basic**.
10. Add:
    - App Domains: `scouted-bbka.onrender.com`
    - Privacy Policy URL: `https://scouted-bbka.onrender.com/privacy`
    - Terms of Service URL: `https://scouted-bbka.onrender.com/terms`
    - User data deletion: choose **Data deletion callback URL** and enter `https://scouted-bbka.onrender.com/api/facebook/data-deletion`
    - If Meta asks for a data deletion instructions URL instead, use `https://scouted-bbka.onrender.com/data-deletion`
11. Copy the **App ID** and **App Secret**.
12. In Render Environment add:
    - `AUTH_FACEBOOK_ID` = App ID
    - `AUTH_FACEBOOK_SECRET` = App Secret
13. While the app is in Development mode, add yourself under **Roles** so you can sign in. Switch the app to Live only after the privacy, terms, and deletion pages show real operator details.

When you add `exchangexi.com`, add that domain, site URL, and `https://exchangexi.com/api/auth/callback/facebook`.

## 5. Render environment variables

Add these on the **scouted** web service. Leave a provider blank to hide that button.

| Name | Purpose |
| --- | --- |
| `AUTH_SECRET` | Required for any social sign-in |
| `AUTH_TRUST_HOST` | `true` on Render |
| `AUTH_URL` | `https://scouted-bbka.onrender.com` |
| `AUTH_GOOGLE_ID` | Google client ID |
| `AUTH_GOOGLE_SECRET` | Google client secret |
| `AUTH_TWITTER_ID` | X OAuth 2.0 client ID |
| `AUTH_TWITTER_SECRET` | X OAuth 2.0 client secret |
| `AUTH_FACEBOOK_ID` | Meta app ID |
| `AUTH_FACEBOOK_SECRET` | Meta app secret |

After saving, open `https://scouted-bbka.onrender.com/signin` and confirm that only the configured buttons appear.

## 6. What to check after setup

1. Play as a guest with a nickname and make a trade.
2. Sign in with Google, X, or Facebook on that same browser. The guest cash and trades should still be there.
3. Sign out, then sign in with the same social account on another browser. The same portfolio should return.
4. A nickname-only guest cannot be recovered on a new device. That is why the app asks guests to sign in.
