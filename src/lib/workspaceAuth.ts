import { getApps, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/drive.readonly',
] as const;

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

// Strictly kept in memory — never persisted to localStorage or sessionStorage.
let accessToken: string | null = null;
let currentUser: User | null = null;

function createProvider(promptConsent = false): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of WORKSPACE_SCOPES) {
    provider.addScope(scope);
  }
  if (promptConsent) {
    provider.setCustomParameters({ prompt: 'consent' });
  }
  return provider;
}

export function initWorkspaceAuth(onUserChange: (user: User | null, hasToken: boolean) => void): () => void {
  return onAuthStateChanged(auth, (user) => {
    currentUser = user;
    if (!user) {
      accessToken = null;
    }
    onUserChange(user, Boolean(accessToken));
  });
}

export function getWorkspaceUser(): User | null {
  return currentUser;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export async function googleSignIn(promptConsent = false): Promise<{ user: User; token: string }> {
  const provider = createProvider(promptConsent);
  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const token = credential?.accessToken;
  if (!token) {
    throw new Error('Google sign-in succeeded, but no Workspace access token was returned.');
  }
  currentUser = result.user;
  accessToken = token;
  return { user: result.user, token };
}

export async function workspaceLogout(): Promise<void> {
  accessToken = null;
  currentUser = null;
  await signOut(auth);
}
