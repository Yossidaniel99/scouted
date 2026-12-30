import NextAuth from "next-auth";
import Facebook from "next-auth/providers/facebook";
import Google from "next-auth/providers/google";
import Twitter from "next-auth/providers/twitter";
import { ExchangeXIAdapter } from "@/lib/auth-adapter";
import { enabledOAuthProviders, oauthSecretReady } from "@/lib/oauth-providers";

const providers = [];
const enabled = enabledOAuthProviders();

if (enabled.google) {
  providers.push(
    Google({
      authorization: { params: { scope: "openid email profile" } },
    }),
  );
}
if (enabled.twitter) {
  providers.push(Twitter);
}
if (enabled.facebook) {
  providers.push(
    Facebook({
      authorization: {
        params: { scope: "email public_profile" },
      },
    }),
  );
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: ExchangeXIAdapter(),
  secret: process.env.AUTH_SECRET || "dev-only-exchange-xi-auth-secret",
  trustHost: true,
  session: { strategy: "database", maxAge: 365 * 24 * 60 * 60 },
  providers,
  pages: {
    signIn: "/signin",
    error: "/signin",
  },
  callbacks: {
    async signIn() {
      return oauthSecretReady() || process.env.NODE_ENV !== "production";
    },
  },
});
