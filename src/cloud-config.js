export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  appCheckRecaptchaV3SiteKey: import.meta.env.VITE_FIREBASE_APP_CHECK_RECAPTCHA_V3_SITE_KEY,
};

const coreFirebaseConfig = {
  apiKey: firebaseConfig.apiKey,
  authDomain: firebaseConfig.authDomain,
  projectId: firebaseConfig.projectId,
  appId: firebaseConfig.appId,
};
export const cloudEnabled = Object.values(coreFirebaseConfig).every(Boolean);
export const cloudConfigurationIncomplete = Object.values(coreFirebaseConfig).some(Boolean) && !cloudEnabled;
