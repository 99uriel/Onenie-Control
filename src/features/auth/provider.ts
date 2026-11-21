/** Authentication provider seam. Select AuthSession+PKCE or MSAL only after tenant/TI tests. */
export type AuthProviderKind = "auth-session-pkce" | "msal-android";
export interface MicrosoftAuthProvider {
  readonly kind: AuthProviderKind;
  signIn(): Promise<{ accountLabel: string }>;
  getAccessToken(scopes: readonly string[]): Promise<string>;
  signOut(): Promise<void>;
}
// Intentionally no client secret, token persistence, or implementation until tenant approval/tests.
