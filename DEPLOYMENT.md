# GitHub থেকে Firebase-এ deploy

এই repository-র GitHub Actions workflow `main` বা `master` branch-এ push হলে
Vite app build করে Firebase Hosting-এ deploy করে এবং Firestore rules deploy করে।
GitHub-এর **Actions** tab থেকেও workflow-টি হাতে চালানো যাবে।

## 1. Firebase Web App config

Firebase Console-এর **Project settings → General → Your apps** থেকে Web app-এর
config মান নিন। Repository-র **Settings → Secrets and variables → Actions → New
repository secret** থেকে নিচের secrets তৈরি করুন:

| Secret name | Firebase Web App config |
| --- | --- |
| `VITE_FIREBASE_API_KEY` | `apiKey` |
| `VITE_FIREBASE_AUTH_DOMAIN` | `authDomain` |
| `VITE_FIREBASE_PROJECT_ID` | `projectId` |
| `VITE_FIREBASE_APP_ID` | `appId` |
| `VITE_FIREBASE_APP_CHECK_RECAPTCHA_V3_SITE_KEY` | Firebase App Check reCAPTCHA v3 site key |

এই মানগুলো frontend app-এর Firebase config; এগুলো service-account key নয়।
স্থানীয়ভাবে build/test করতে `.env.example`-কে `.env.local` নামে কপি করে একই
মানগুলো `.env.local`-এ বসান। `.env.local` Git-এ track হয় না।

## 2. Deploy করার credentials

Firebase deploy করার জন্য একটি Google Cloud service account তৈরি করে Firebase
Hosting ও Firestore rules deploy-এর প্রয়োজনীয় IAM permissions দিন এবং তার JSON
key তৈরি করুন। JSON key-এর সম্পূর্ণ content-টি `FIREBASE_SERVICE_ACCOUNT` নামে
GitHub Actions repository secret-এ রাখুন। এই private key কখনো repository-তে,
`.env.local`-এ, বা frontend app-এ রাখবেন না।

## 3. Deploy

Workflow deploy করার Firebase project নির্ধারণ করতে
`VITE_FIREBASE_PROJECT_ID` secret-এ Firebase project ID-ই ব্যবহার করুন।
তারপর পরিবর্তনগুলো `main` বা `master` branch-এ push করুন। Deploy ব্যর্থ হলে
GitHub-এর **Actions → সংশ্লিষ্ট run** থেকে error log দেখুন।

Firebase project-এ Firestore database তৈরি করা না থাকলে আগে Firebase Console-এ
Firestore চালু করুন। Deploy-এর সময় repository-র `firestore.rules` project-এর
বর্তমান Firestore rules-এর জায়গায় প্রয়োগ হবে।

## 4. Super-admin approval bootstrap

Firebase Authentication-এ platform super-admin-এর Email/Password account তৈরি
করুন। Node.js 22+ ও Trusted operator-এর workstation-এ Google Cloud CLI দিয়ে Application
Default Credentials চালু করে claim দিন:

```sh
gcloud auth application-default login
npm run grant-super-admin -- --project FIREBASE_PROJECT_ID admin@example.com
```

এই script Firebase Admin SDK দিয়ে `superAdmin: true` custom claim বসায়। শুধু
বিশ্বস্ত operator-কে এই command চালাতে দিন; service-account key repository-তে
বা frontend-এ রাখবেন না। Claim কার্যকর করতে super-admin-কে পুনরায় লগইন করতে
হবে। Firebase Authentication-এ Email/Password sign-in, email verification
template এবং deployed app-এর authorized domain চালু রাখুন। ব্যবহারকারী signup
করে verification সম্পন্ন ও আবেদন পাঠানোর পর অ্যাপের `সুপার অ্যাডমিন` প্রবেশপথে
আবেদন দেখা যাবে। Super-admin মেয়াদ শেষের তারিখ দিয়ে সক্রিয় করলে সক্রিয় করার
দিন থেকেই subscription শুরু হয়; মেয়াদ শেষ হলে Firestore rules স্কুলের ডেটা access বন্ধ
করে। Auth account তৈরি হয়ে গেলেও verified আবেদন এবং super-admin activation-এর
আগে Firestore tenant ও school data তৈরি হয় না।

## 5. App Check এবং production APIs

Firebase Console-এ **App Check → Apps** খুলে production hosting domain-এর জন্য
reCAPTCHA v3 provider register করুন। Site key-টি
`VITE_FIREBASE_APP_CHECK_RECAPTCHA_V3_SITE_KEY` GitHub secret ও `.env.local`-এ দিন।
Deployment workflow `hosting,firestore:rules,functions` deploy করবে।

Trusted workstation থেকে production APIs এবং log metric তৈরি করতে:

```sh
gcloud auth login
npm run setup-production -- --project FIREBASE_PROJECT_ID
```

Script Firebase, Firestore, Auth, Cloud Functions, Logging ও Monitoring APIs
enable করবে এবং `school_management_function_errors` metric ও একটি ৫-ত্রুটির
alert policy তৈরি করবে। Google Cloud Monitoring-এ notification channel যোগ
করুন; channel ছাড়া alert console-এ পাওয়া যায় কিন্তু email/SMS পাঠায় না।

## 6. Server-side account management

শিক্ষক account create, delete এবং password reset Cloud Functions-এর callable
endpoints দিয়ে সম্পন্ন হয়। প্রতিটি endpoint App Check এবং Firebase Auth যাচাই করে,
শুধু সক্রিয় subscription-এর tenant admin-কে অনুমতি দেয় এবং প্রতি-স্কুল/per-user
rate limit প্রয়োগ করে। Signup request-ও `submitTenantRequest` server endpoint দিয়ে
server timestamp ও rate limit-এর মধ্যে তৈরি হয়।
