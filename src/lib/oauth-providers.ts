export type OAuthProviderId = "google" | "twitter" | "facebook";

export type EnabledProviders = {
  google: boolean;
  twitter: boolean;
  facebook: boolean;
  dev: boolean;
};

function filled(name: string): boolean {
  return Boolean(process.env[name]?.trim());
}

export function oauthSecretReady(): boolean {
  return filled("AUTH_SECRET");
}

export function enabledOAuthProviders(): EnabledProviders {
  const secret = oauthSecretReady();
  return {
    google: secret && filled("AUTH_GOOGLE_ID") && filled("AUTH_GOOGLE_SECRET"),
    twitter: secret && filled("AUTH_TWITTER_ID") && filled("AUTH_TWITTER_SECRET"),
    facebook: secret && filled("AUTH_FACEBOOK_ID") && filled("AUTH_FACEBOOK_SECRET"),
    dev:
      process.env.AUTH_DEV_LOGIN === "1" &&
      process.env.NODE_ENV !== "production",
  };
}

export function anySocialProviderEnabled(providers = enabledOAuthProviders()): boolean {
  return providers.google || providers.twitter || providers.facebook || providers.dev;
}
