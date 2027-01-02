import Link from "next/link";
import { AccountSecurity } from "@/components/AccountSecurity";
import { GuestSaveBanner } from "@/components/GuestSaveBanner";
import { ProfileEditor } from "@/components/ProfileEditor";
import { PwaRegister } from "@/components/PwaRegister";
import { getSessionUser } from "@/lib/auth";
import { TrophyCabinet } from "@/components/TrophyCabinet";
import { evaluateAchievementsForRequest } from "@/lib/achievements";
import { enabledOAuthProviders } from "@/lib/oauth-providers";
import { getPasswordAccount } from "@/lib/password-accounts";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const user = await getSessionUser();
  if (!user) {
    return (
      <div style={{ display: "grid", gap: 12, paddingTop: 8 }}>
        <h1 style={{ margin: 0 }}>Profile</h1>
        <p className="muted">Sign in or pick a nickname to edit a profile.</p>
        <Link href="/signin" className="lime-btn" style={{ width: "fit-content" }}>
          Play
        </Link>
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Your profile</h1>
        <p className="muted" style={{ margin: "6px 0 0" }}>
          This name and photo appear in the header, portfolio, and leaderboard.
        </p>
      </div>
      <GuestSaveBanner show={user.isGuest} />
      <PwaRegister placement="profile" />
      <ProfileEditor
        displayName={user.displayName}
        avatarUrl={user.avatarUrl}
        isGuest={user.isGuest}
      >
        {!user.isGuest ? <SignedInSecurity userId={user.id} /> : null}
      </ProfileEditor>
      <TrophyCabinet initial={await evaluateAchievementsForRequest(user.id)} />
    </div>
  );
}

async function SignedInSecurity({ userId }: { userId: number }) {
  const account = await getPasswordAccount(userId);
  return (
    <AccountSecurity
      username={account?.username ?? null}
      hasPassword={Boolean(account?.hasPassword)}
      hasGoogle={Boolean(account?.hasGoogle)}
      providers={enabledOAuthProviders()}
    />
  );
}
