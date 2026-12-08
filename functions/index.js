import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

initializeApp();
const auth = getAuth();
const db = getFirestore();

const slugPattern = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;
const callOptions = {
  region: "asia-south1",
  enforceAppCheck: true,
};

function requireAuth(request) {
  if (!request.auth) throw new HttpsError("unauthenticated", "লগইন প্রয়োজন।");
  if (request.auth.token.email_verified !== true) {
    throw new HttpsError("permission-denied", "ইমেইল verification সম্পন্ন করুন।");
  }
}

function requireVerifiedAuth(request) {
  if (!request.auth) throw new HttpsError("unauthenticated", "লগইন প্রয়োজন।");
  if (request.auth.token.email_verified !== true) {
    throw new HttpsError("permission-denied", "ইমেইল verification সম্পন্ন করুন।");
  }
}

async function requireTenantAdmin(request, slug) {
  requireVerifiedAuth(request);
  if (!slugPattern.test(slug || "")) throw new HttpsError("invalid-argument", "স্কুল slug সঠিক নয়।");

  const tenantSnapshot = await db.doc(`tenants/${slug}`).get();
  if (!tenantSnapshot.exists) throw new HttpsError("not-found", "স্কুল পাওয়া যায়নি।");
  const tenant = tenantSnapshot.data();
  const endsAt = tenant.subscriptionEndsAt?.toDate?.();
  if (tenant.subscriptionStatus !== "active" || !endsAt || endsAt.getTime() <= Date.now()) {
    throw new HttpsError("failed-precondition", "সাবস্ক্রিপশনের মেয়াদ শেষ।");
  }

  const memberSnapshot = await db.doc(`tenants/${slug}/members/${request.auth.uid}`).get();
  if (!memberSnapshot.exists || memberSnapshot.data().role !== "admin") {
    throw new HttpsError("permission-denied", "শুধু স্কুল অ্যাডমিন এই কাজটি করতে পারবেন।");
  }
  return tenant;
}

async function accountEmail(slug, username) {
  const digest = await import("node:crypto").then(({ createHash }) =>
    createHash("sha256").update(`${slug}:${username}`).digest("hex").slice(0, 40),
  );
  return `u${digest}@accounts.example.com`;
}

async function checkRateLimit(request, action, slug = "platform", limit = 10, windowMinutes = 60) {
  if (!request.app) throw new HttpsError("failed-precondition", "App Check verification প্রয়োজন।");
  const uid = request.auth?.uid || request.rawRequest?.ip || "anonymous";
  const safeUid = String(uid).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80);
  const ref = db.doc(`rateLimits/${action}-${slug}-${safeUid}`);
  const now = Timestamp.now();
  const windowStart = Timestamp.fromMillis(now.toMillis() - windowMinutes * 60 * 1000);

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const data = snapshot.exists ? snapshot.data() : {};
    const previous = data.windowStartedAt?.toMillis?.() > windowStart.toMillis()
      ? data
      : { count: 0, windowStartedAt: now };
    if ((previous.count || 0) >= limit) {
      throw new HttpsError("resource-exhausted", "অনেকবার চেষ্টা করা হয়েছে। একটু পরে আবার চেষ্টা করুন।");
    }
    transaction.set(ref, {
      action,
      slug,
      uid: request.auth?.uid || null,
      count: (previous.count || 0) + 1,
      windowStartedAt: previous.windowStartedAt || now,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  });
}

export const submitTenantRequest = onCall(callOptions, async (request) => {
  requireAuth(request);
  const slug = String(request.data?.slug || "").trim().toLowerCase();
  const schoolName = String(request.data?.schoolName || "").trim();
  const adminName = String(request.data?.adminName || "").trim();
  const email = String(request.data?.email || "").trim().toLowerCase();

  if (!slugPattern.test(slug)) throw new HttpsError("invalid-argument", "স্কুল slug সঠিক নয়।");
  if (schoolName.length < 1 || schoolName.length > 120) throw new HttpsError("invalid-argument", "বিদ্যালয়ের নাম সঠিক নয়।");
  if (adminName.length < 1 || adminName.length > 120) throw new HttpsError("invalid-argument", "অ্যাডমিনের নাম সঠিক নয়।");
  if (email !== request.auth.token.email?.toLowerCase()) throw new HttpsError("permission-denied", "আপনার সাইন-আপ ইমেইল দিন।");

  await checkRateLimit(request, "tenant-signup", slug, 5, 60);
  const tenantRef = db.doc(`tenants/${slug}`);
  const requestRef = db.doc(`tenantRequests/${slug}`);
  const tenant = await tenantRef.get();
  const existing = await requestRef.get();
  if (tenant.exists) throw new HttpsError("already-exists", "এই slug আগে থেকেই ব্যবহৃত।");
  if (existing.exists) throw new HttpsError("already-exists", "এই slug-এর আবেদন ইতিমধ্যে জমা আছে।");

  await requestRef.set({
    slug,
    schoolName,
    ownerUid: request.auth.uid,
    adminName,
    email,
    status: "pending",
    requestedAt: FieldValue.serverTimestamp(),
  });
  return { ok: true };
});

export const createTeacherAccount = onCall(callOptions, async (request) => {
  const slug = String(request.data?.slug || "").trim().toLowerCase();
  await requireTenantAdmin(request, slug);
  await checkRateLimit(request, "create-teacher", slug, 20, 60);

  const name = String(request.data?.name || "").trim();
  const username = String(request.data?.username || "").trim().toLowerCase();
  const password = String(request.data?.password || "");
  if (name.length < 1 || name.length > 120) throw new HttpsError("invalid-argument", "শিক্ষকের নাম সঠিক নয়।");
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) throw new HttpsError("invalid-argument", "ইউজারনেম ৩–৩২ অক্ষরের হতে হবে।");
  if (password.length < 8 || password.length > 128) throw new HttpsError("invalid-argument", "পাসওয়ার্ড ৮–১২৮ অক্ষরের হতে হবে।");

  const memberQuery = await db.collection(`tenants/${slug}/members`).where("username", "==", username).limit(1).get();
  if (!memberQuery.empty) throw new HttpsError("already-exists", "এই ইউজারনেমটি আগে থেকেই আছে।");

  const email = await accountEmail(slug, username);
  let user;
  try {
    user = await auth.createUser({
      email,
      emailVerified: true,
      password,
      displayName: name,
      disabled: false,
    });
    const member = {
      uid: user.uid,
      name,
      username,
      role: "teacher",
      createdAt: new Date().toISOString(),
    };
    await db.doc(`tenants/${slug}/members/${user.uid}`).set(member);
    return { ok: true, member };
  } catch (error) {
    if (user?.uid) {
      await auth.deleteUser(user.uid).catch(() => {});
    }
    if (error instanceof HttpsError) throw error;
    throw new HttpsError("internal", error.message || "শিক্ষক অ্যাকাউন্ট তৈরি করা যায়নি।");
  }
});

export const resetTeacherPassword = onCall(callOptions, async (request) => {
  const slug = String(request.data?.slug || "").trim().toLowerCase();
  await requireTenantAdmin(request, slug);
  await checkRateLimit(request, "reset-teacher", slug, 10, 60);

  const uid = String(request.data?.uid || "").trim();
  const newPassword = String(request.data?.newPassword || "");
  if (!uid) throw new HttpsError("invalid-argument", "Teacher account পাওয়া যায়নি।");
  if (newPassword.length < 8 || newPassword.length > 128) {
    throw new HttpsError("invalid-argument", "পাসওয়ার্ড ৮–১২৮ অক্ষরের হতে হবে।");
  }

  const memberRef = db.doc(`tenants/${slug}/members/${uid}`);
  const memberSnapshot = await memberRef.get();
  if (!memberSnapshot.exists || memberSnapshot.data().role !== "teacher") {
    throw new HttpsError("not-found", "শুধু শিক্ষক অ্যাকাউন্টের পাসওয়ার্ড বদলানো যাবে।");
  }
  await auth.updateUser(uid, { password: newPassword });
  await memberRef.set({ passwordUpdatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { ok: true };
});

export const deleteTeacherAccount = onCall(callOptions, async (request) => {
  const slug = String(request.data?.slug || "").trim().toLowerCase();
  await requireTenantAdmin(request, slug);
  await checkRateLimit(request, "delete-teacher", slug, 20, 60);
  const uid = String(request.data?.uid || "").trim();
  if (!uid) throw new HttpsError("invalid-argument", "Teacher account পাওয়া যায়নি।");

  const memberRef = db.doc(`tenants/${slug}/members/${uid}`);
  const memberSnapshot = await memberRef.get();
  if (!memberSnapshot.exists || memberSnapshot.data().role !== "teacher") {
    throw new HttpsError("not-found", "শুধু শিক্ষক অ্যাকাউন্ট মুছা যাবে।");
  }
  await memberRef.delete();
  await auth.deleteUser(uid).catch((error) => {
    throw new HttpsError("internal", `Membership সরানো হয়েছে, কিন্তু Firebase Auth account মুছা যায়নি: ${error.message}`);
  });
  return { ok: true };
});
