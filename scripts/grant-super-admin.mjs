import { applicationDefault, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

const projectIndex = process.argv.indexOf("--project");
const projectId = projectIndex >= 0 ? process.argv[projectIndex + 1] : "";
const email = process.argv[projectIndex + 2];

if (!projectId || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error("ব্যবহার: npm run grant-super-admin -- --project FIREBASE_PROJECT_ID admin@example.com");
  process.exitCode = 1;
} else {
  try {
    const app = initializeApp({ credential: applicationDefault(), projectId });
    const auth = getAuth(app);
    const user = await auth.getUserByEmail(email);
    await auth.setCustomUserClaims(user.uid, { ...user.customClaims, superAdmin: true });
    console.log(`Super-admin claim granted to ${email} (${user.uid}) in ${projectId}.`);
    console.log("The user must sign out and sign in again before the claim takes effect.");
  } catch (error) {
    console.error(`Super-admin claim could not be granted: ${error.message}`);
    process.exitCode = 1;
  }
}
