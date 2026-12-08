import { initializeApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaV3Provider } from "firebase/app-check";
import {
  createUserWithEmailAndPassword,
  deleteUser,
  getAuth,
  getIdToken,
  getIdTokenResult,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { createInitialState } from "./db.js";
import { cloudEnabled, firebaseConfig } from "./cloud-config.js";

const app = cloudEnabled ? initializeApp(firebaseConfig) : null;
const auth = app ? getAuth(app) : null;
const db = app ? getFirestore(app) : null;
const functions = app ? getFunctions(app, "asia-south1") : null;

if (app && firebaseConfig.appCheckRecaptchaV3SiteKey) {
  initializeAppCheck(app, {
    provider: new ReCaptchaV3Provider(firebaseConfig.appCheckRecaptchaV3SiteKey),
    isTokenAutoRefreshEnabled: true,
  });
}

const collections = ["students", "staff", "exams", "fees", "feeStructures", "notices", "homework", "promotions", "childSurveys"];
let cloudSaveQueue = Promise.resolve();
const savedStates = new Map();

function assertCloudEnabled() {
  if (!cloudEnabled) throw new Error("অনলাইন সংস্করণ চালু করতে Firebase configuration সম্পূর্ণ করুন।");
  if (!firebaseConfig.appCheckRecaptchaV3SiteKey) {
    throw new Error("App Check reCAPTCHA v3 site key configuration নেই।");
  }
}

function normalizeSlug(slug) {
  const normalized = String(slug || "").trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/.test(normalized)) {
    throw new Error("স্কুলের slug ৩–৩২ অক্ষরের ইংরেজি ছোট হাতের অক্ষর, সংখ্যা বা হাইফেন দিয়ে দিন; শুরু/শেষে হাইফেন নয়।");
  }
  return normalized;
}

async function accountEmail(slug, username) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${slug}:${username}`)));
  const digest = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 40);
  return `u${digest}@accounts.example.com`;
}

function memberReference(slug, uid) {
  return doc(db, "tenants", slug, "members", uid);
}

function tenantReference(slug) {
  return doc(db, "tenants", slug);
}

function stateReference(slug, collectionName, id) {
  return doc(db, "tenants", slug, collectionName, id);
}

function tenantRequestReference(slug) {
  return doc(db, "tenantRequests", slug);
}

function serialize(value) {
  return JSON.stringify(value);
}

function documentId(id) {
  if (id === undefined || id === null || id === "") throw new Error("Cloud sync-এর জন্য প্রতিটি রেকর্ডে ID প্রয়োজন।");
  return encodeURIComponent(String(id));
}

async function commitBatches(operations) {
  for (let offset = 0; offset < operations.length; offset += 400) {
    const batch = writeBatch(db);
    operations.slice(offset, offset + 400).forEach((operation) => operation(batch));
    await batch.commit();
  }
}

async function syncRecords(slug, collectionName, before = [], after = []) {
  const beforeById = new Map(before.map((record) => [String(record.id), record]));
  const afterById = new Map(after.map((record) => [String(record.id), record]));
  const serverSnapshot = await getDocs(collection(db, "tenants", slug, collectionName));
  const serverById = new Map(serverSnapshot.docs.map((snapshot) => [snapshot.id, snapshot.data()]));

  for (const [encodedId, serverRecord] of serverById) {
    let id;
    try {
      id = decodeURIComponent(encodedId);
    } catch {
      id = encodedId;
    }
    const expected = beforeById.get(id);
    if (expected && serialize(expected) !== serialize(serverRecord)) {
      throw new Error(`ডেটা conflict: ${collectionName}/${id} অন্য ডিভাইসে পরিবর্তিত হয়েছে।`);
    }
  }

  const operations = [];

  for (const [id, record] of afterById) {
    if (!beforeById.has(id) || serialize(beforeById.get(id)) !== serialize(record)) {
      const reference = stateReference(slug, collectionName, documentId(id));
      operations.push((batch) => batch.set(reference, record));
    }
  }

  for (const id of beforeById.keys()) {
    if (!afterById.has(id)) {
      const reference = stateReference(slug, collectionName, documentId(id));
      operations.push((batch) => batch.delete(reference));
    }
  }

  await commitBatches(operations);
}

async function syncAttendance(slug, before = {}, after = {}) {
  const operations = [];
  const serverSnapshot = await getDocs(collection(db, "tenants", slug, "attendance"));
  const serverByDate = new Map(serverSnapshot.docs.map((snapshot) => {
    const value = snapshot.data();
    return [value.date, value.records || {}];
  }));
  for (const [date, serverRecords] of serverByDate) {
    if (date in before && serialize(before[date]) !== serialize(serverRecords)) {
      throw new Error(`ডেটা conflict: উপস্থিতি/${date} অন্য ডিভাইসে পরিবর্তিত হয়েছে।`);
    }
  }
  for (const [date, records] of Object.entries(after)) {
    if (!(date in before) || serialize(before[date]) !== serialize(records)) {
      const reference = stateReference(slug, "attendance", documentId(date));
      operations.push((batch) => batch.set(reference, { date, records }));
    }
  }
  for (const date of Object.keys(before)) {
    if (!(date in after)) {
      const reference = stateReference(slug, "attendance", documentId(date));
      operations.push((batch) => batch.delete(reference));
    }
  }
  await commitBatches(operations);
}

async function saveCloudState(slug, next, previous) {
  const settings = { school: next.school, gradeSubjects: next.gradeSubjects };
  const previousSettings = { school: previous.school, gradeSubjects: previous.gradeSubjects };
  if (serialize(settings) !== serialize(previousSettings)) {
    const settingsSnapshot = await getDoc(stateReference(slug, "settings", "app"));
    if (settingsSnapshot.exists()) {
      const serverSettings = settingsSnapshot.data();
      if (serialize(previousSettings) !== serialize(serverSettings)) {
        throw new Error("ডেটা conflict: বিদ্যালয়ের তথ্য অন্য ডিভাইসে পরিবর্তিত হয়েছে।");
      }
    }
    await setDoc(stateReference(slug, "settings", "app"), settings);
  }
  await Promise.all([
    ...collections.map((name) => syncRecords(slug, name, previous[name] || [], next[name] || [])),
    syncAttendance(slug, previous.attendance || {}, next.attendance || {}),
  ]);
}

export async function beginTenantSignup({ slug: inputSlug, schoolName, name, email, password }) {
  assertCloudEnabled();
  const slug = normalizeSlug(inputSlug);
  const existingTenant = await getDoc(tenantReference(slug));
  if (existingTenant.exists()) throw new Error("এই স্কুল slug আগে থেকেই ব্যবহৃত। অন্য slug বেছে নিন।");

  const normalizedEmail = email.trim().toLowerCase();
  const credential = await createUserWithEmailAndPassword(auth, normalizedEmail, password);
  try {
    await updateProfile(credential.user, { displayName: name.trim() });
    await sendEmailVerification(credential.user, { url: window.location.origin });
    return { email: normalizedEmail };
  } catch (error) {
    try {
      await deleteUser(credential.user);
    } catch (cleanupError) {
      console.error("ইমেইল যাচাই পাঠাতে ব্যর্থ signup account মুছতে সমস্যা:", cleanupError);
    }
    throw error;
  }
}

export async function completeTenantSignup({ slug: inputSlug, schoolName, name, email }) {
  assertCloudEnabled();
  const slug = normalizeSlug(inputSlug);
  const user = auth.currentUser;
  if (!user || user.email?.toLowerCase() !== email.trim().toLowerCase()) {
    throw new Error("সাইন-আপের একই ইমেইল সেশনে নেই। আবার সাইন-আপ করে চেষ্টা করুন।");
  }
  await reload(user);
  if (!user.emailVerified) throw new Error("আবেদন পাঠানোর আগে ইমেইলের verification link-এ ক্লিক করুন।");
  await getIdToken(user, true);
  const submitRequest = httpsCallable(functions, "submitTenantRequest");
  await submitRequest({
    slug,
    schoolName: schoolName.trim(),
    adminName: name.trim(),
    email: user.email,
  });
  await signOut(auth);
}

export async function resendTenantVerification() {
  assertCloudEnabled();
  if (!auth.currentUser) throw new Error("সাইন-আপ সেশন পাওয়া যায়নি। আবার সাইন-আপ করুন।");
  if (auth.currentUser.emailVerified) return false;
  await sendEmailVerification(auth.currentUser, { url: window.location.origin });
  return true;
}

export async function sendTenantPasswordReset(email) {
  assertCloudEnabled();
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail.includes("@")) {
    throw new Error("পাসওয়ার্ড রিসেটের জন্য ইমেইল দিন।");
  }
  await sendPasswordResetEmail(auth, normalizedEmail, { url: window.location.origin });
  return true;
}

export async function signInSuperAdmin({ email, password }) {
  assertCloudEnabled();
  const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
  try {
    const token = await getIdTokenResult(credential.user, true);
    if (token.claims.superAdmin !== true) {
      throw new Error("এই অ্যাকাউন্টে super-admin অনুমতি নেই।");
    }
    return { uid: credential.user.uid, email: credential.user.email || email.trim() };
  } catch (error) {
    await signOut(auth);
    throw error;
  }
}

export async function listTenantRequests() {
  assertCloudEnabled();
  const snapshot = await getDocs(collection(db, "tenantRequests"));
  const requests = await Promise.all(snapshot.docs.map(async (item) => {
    const request = item.data();
    const tenantSnapshot = await getDoc(tenantReference(request.slug));
    const tenant = tenantSnapshot.exists() ? tenantSnapshot.data() : null;
    return {
      ...request,
      subscriptionEndsOn: tenant?.subscriptionEndsOn || request.subscriptionEndsOn || "",
      subscriptionStatus: tenant?.subscriptionStatus || "",
    };
  }));
  return requests.sort((first, second) => (second.requestedAt?.seconds || 0) - (first.requestedAt?.seconds || 0));
}

export async function approveTenantRequest(slug, subscriptionEndsOn) {
  assertCloudEnabled();
  const normalizedSlug = normalizeSlug(slug);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(subscriptionEndsOn || "")) {
    throw new Error("সাবস্ক্রিপশনের মেয়াদ শেষের তারিখ নির্বাচন করুন।");
  }
  const endDate = new Date(`${subscriptionEndsOn}T23:59:59.999`);
  if (!Number.isFinite(endDate.getTime()) || endDate.getTime() <= Date.now()) {
    throw new Error("মেয়াদ শেষের তারিখ আজ বা ভবিষ্যতের হতে হবে।");
  }
  const requestReference = tenantRequestReference(normalizedSlug);
  const requestSnapshot = await getDoc(requestReference);
  if (!requestSnapshot.exists() || !["pending", "approved"].includes(requestSnapshot.data().status)) {
    throw new Error("সক্রিয় করার উপযুক্ত আবেদনটি পাওয়া যায়নি। তালিকা আবার হালনাগাদ করুন।");
  }
  const request = requestSnapshot.data();
  const batch = writeBatch(db);
  const tenantRef = tenantReference(normalizedSlug);
  const tenantSnapshot = await getDoc(tenantRef);
  if (tenantSnapshot.exists()) {
    batch.update(tenantRef, {
      subscriptionStatus: "active",
      subscriptionEndsOn,
      subscriptionEndsAt: endDate,
    });
  } else {
    if (request.status !== "pending") {
      throw new Error("স্কুলের জায়গা পাওয়া যায়নি; আবেদনটি হালনাগাদ করে আবার চেষ্টা করুন।");
    }
    const initial = createInitialState();
    batch.set(tenantRef, {
      slug: normalizedSlug,
      name: request.schoolName,
      ownerUid: request.ownerUid,
      createdAt: request.requestedAt,
      approvedAt: serverTimestamp(),
      subscriptionStatus: "active",
      subscriptionStartedAt: serverTimestamp(),
      subscriptionEndsOn,
      subscriptionEndsAt: endDate,
    });
    batch.set(memberReference(normalizedSlug, request.ownerUid), {
      uid: request.ownerUid,
      name: request.adminName,
      username: request.username || "",
      email: request.email || "",
      role: "admin",
      createdAt: serverTimestamp(),
    });
    batch.set(stateReference(normalizedSlug, "settings", "app"), {
      school: { ...initial.school, name: request.schoolName },
      gradeSubjects: initial.gradeSubjects,
    });
  }
  batch.update(requestReference, {
    status: "approved",
    reviewedAt: serverTimestamp(),
    subscriptionEndsOn,
    subscriptionEndsAt: endDate,
  });
  await batch.commit();
}

export async function rejectTenantRequest(slug) {
  assertCloudEnabled();
  const normalizedSlug = normalizeSlug(slug);
  const requestReference = tenantRequestReference(normalizedSlug);
  const requestSnapshot = await getDoc(requestReference);
  if (!requestSnapshot.exists() || requestSnapshot.data().status !== "pending") {
    throw new Error("অনুমোদনের অপেক্ষায় থাকা আবেদনটি পাওয়া যায়নি। তালিকা আবার হালনাগাদ করুন।");
  }
  await updateDoc(requestReference, { status: "rejected", reviewedAt: serverTimestamp() });
}

export async function signInTenant({ slug: inputSlug, login, password }) {
  assertCloudEnabled();
  const slug = normalizeSlug(inputSlug);
  const normalizedLogin = login.trim().toLowerCase();
  const useEmail = normalizedLogin.includes("@");
  try {
    const credential = await signInWithEmailAndPassword(
      auth,
      useEmail ? normalizedLogin : await accountEmail(slug, normalizedLogin),
      password,
    );
    if (useEmail && !credential.user.emailVerified) {
      throw new Error("লগইনের আগে ইমেইল verification সম্পন্ন করুন।");
    }
    const tenantSnapshot = await getDoc(tenantReference(slug));
    if (!tenantSnapshot.exists()) {
      const requestSnapshot = await getDoc(tenantRequestReference(slug));
      const request = requestSnapshot.exists() && requestSnapshot.data().ownerUid === credential.user.uid
        ? requestSnapshot.data()
        : null;
      if (request?.status === "pending") throw new Error("আপনার আবেদন সুপার অ্যাডমিনের সক্রিয় করার অপেক্ষায় আছে।");
      if (request?.status === "rejected") throw new Error("আপনার স্কুল নিবন্ধনের আবেদন প্রত্যাখ্যাত হয়েছে। সহায়তার জন্য সুপার অ্যাডমিনের সঙ্গে যোগাযোগ করুন।");
      throw new Error("এই অ্যাকাউন্টের এই স্কুলে প্রবেশাধিকার নেই। স্কুলের slug যাচাই করুন।");
    }
    const tenant = tenantSnapshot.data();
    const subscriptionEndsAt = tenant.subscriptionEndsAt?.toDate?.();
    if (tenant.subscriptionStatus !== "active" || !subscriptionEndsAt || subscriptionEndsAt.getTime() <= Date.now()) {
      throw new Error("এই স্কুলের সাবস্ক্রিপশনের মেয়াদ শেষ হয়েছে। পুনরায় সক্রিয় করতে সুপার অ্যাডমিনের সঙ্গে যোগাযোগ করুন।");
    }
    const memberSnapshot = await getDoc(memberReference(slug, credential.user.uid));
    if (!memberSnapshot.exists()) {
      throw new Error("এই অ্যাকাউন্টের এই স্কুলে প্রবেশাধিকার নেই। স্কুলের slug যাচাই করুন।");
    }
    const member = memberSnapshot.data();
    const accountMatches = useEmail
      ? member.role === "admin" && member.email?.toLowerCase() === credential.user.email?.toLowerCase()
      : member.username === normalizedLogin;
    if (!accountMatches || !["admin", "teacher"].includes(member.role)) {
      throw new Error("এই অ্যাকাউন্টের সদস্যতথ্য সঠিক নয়। স্কুল অ্যাডমিনের সঙ্গে যোগাযোগ করুন।");
    }

    const snapshots = await Promise.all(collections.map((name) => getDocs(collection(db, "tenants", slug, name))));
    const [settingsSnapshot, attendanceSnapshot, memberSnapshots] = await Promise.all([
      getDoc(stateReference(slug, "settings", "app")),
      getDocs(collection(db, "tenants", slug, "attendance")),
      member.role === "admin"
        ? getDocs(collection(db, "tenants", slug, "members"))
        : Promise.resolve(null),
    ]);

    const settings = settingsSnapshot.exists() ? settingsSnapshot.data() : {};
    const users = memberSnapshots
      ? memberSnapshots.docs.map((snapshot) => snapshot.data())
      : [member];
    const state = {
      ...createInitialState(),
      ...settings,
      users,
      ...Object.fromEntries(collections.map((name, index) => [
        name,
        snapshots[index].docs.map((snapshot) => snapshot.data()),
      ])),
      attendance: Object.fromEntries(attendanceSnapshot.docs.map((snapshot) => {
        const value = snapshot.data();
        return [value.date, value.records || {}];
      })),
    };
    savedStates.set(slug, state);
    return {
      tenant: { slug, name: state.school?.name || slug },
      member,
      state,
    };
  } catch (error) {
    await signOut(auth);
    throw error;
  }
}

export async function createTenantMember({ slug: inputSlug, name, username, password }) {
  assertCloudEnabled();
  const slug = normalizeSlug(inputSlug);
  const callable = httpsCallable(functions, "createTeacherAccount");
  const result = await callable({
    slug,
    name: name.trim(),
    username: username.trim(),
    password,
  });
  return result.data.member;
}

export async function deleteTenantMember(slug, uid) {
  assertCloudEnabled();
  const callable = httpsCallable(functions, "deleteTeacherAccount");
  await callable({ slug: normalizeSlug(slug), uid });
}

export async function resetTenantMemberPassword({ slug: inputSlug, uid, newPassword }) {
  assertCloudEnabled();
  const callable = httpsCallable(functions, "resetTeacherPassword");
  const result = await callable({
    slug: normalizeSlug(inputSlug),
    uid,
    newPassword,
  });
  return result.data;
}

export async function persistTenantState(slug, next, previous) {
  assertCloudEnabled();
  const normalizedSlug = normalizeSlug(slug);
  const write = async () => {
    const saved = savedStates.get(normalizedSlug) || previous;
    await saveCloudState(normalizedSlug, next, saved);
    savedStates.set(normalizedSlug, next);
  };
  const result = cloudSaveQueue.then(write);
  cloudSaveQueue = result.catch(() => {});
  await result;
}

export async function signOutTenant() {
  if (auth?.currentUser) await signOut(auth);
}
