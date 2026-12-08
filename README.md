# বিদ্যালয় ব্যবস্থাপনা

React ও Vite-এ তৈরি প্রাথমিক বিদ্যালয়ের ব্যবস্থাপনা অ্যাপ। Firebase configuration না থাকলে এটি পুরোনো অফলাইন মোডে চলে এবং তথ্য ব্রাউজারের IndexedDB-তে থাকে। Firebase configuration দিলে স্কুলভিত্তিক slug ও Firebase Authentication/Cloud Firestore-সহ অনলাইন মাল্টি-টেনান্ট মোড চালু হয়।

## অনলাইন মাল্টি-টেনান্ট সেটআপ

1. Firebase Console-এ একটি project তৈরি করে **Authentication → Email/Password** চালু করুন, verification email template ও authorized domain সেট করুন এবং Cloud Firestore database তৈরি করুন।
2. `Project settings → Your apps` থেকে Firebase Web app-এর `apiKey`, `authDomain`, `projectId` ও `appId` নিন। `.env.example` কপি করে `.env.local` বানিয়ে `VITE_FIREBASE_...` মানগুলো পূরণ করুন। এই client config গোপন credential নয়; Firebase service-account/private key কখনো frontend-এ রাখবেন না।
3. Firebase CLI দিয়ে Firestore rules deploy করুন; এরপরই hosting deploy করুন:

   ```sh
   npx firebase-tools login
   npx firebase-tools use --add
   npx firebase-tools deploy --only firestore:rules
   npm run build
   npx firebase-tools deploy --only hosting
   ```

4. Firebase Authentication-এ একটি নির্দিষ্ট platform super-admin-এর Email/Password account তৈরি করুন। Google Cloud CLI দিয়ে `gcloud auth application-default login` করে সেই অ্যাকাউন্টে super-admin claim দিন:

   ```sh
   npm run grant-super-admin -- --project FIREBASE_PROJECT_ID admin@example.com
   ```

   এই account-টি শুধু trusted operator-এর জন্য রাখুন। `grant-super-admin` script Firebase Admin SDK-এর Application Default Credentials ব্যবহার করে; claim শুধু trusted local operator দিতে পারবেন।
5. স্কুলের admin নাম, স্কুলের নাম/slug এবং email/password দিয়ে সাইন-আপের পর email verification সম্পন্ন করে আবেদন পাঠাতে হবে। Super-admin `সুপার অ্যাডমিন` প্রবেশপথে আবেদন দেখে মেয়াদ শেষের তারিখ নির্বাচন করে সক্রিয় করবেন; সক্রিয় করার দিন থেকেই subscription চলবে এবং মেয়াদ শেষের তারিখের দিন শেষ হওয়া পর্যন্ত লগইন করা যাবে। অনুমোদন না হওয়া পর্যন্ত school data/member তৈরি হয় না। Owner email/password দিয়ে লগইন করবেন; শিক্ষকদের বর্তমান username/password login অপরিবর্তিত।
6. পুরোনো offline তথ্য ক্লাউডে নিতে আগে offline মোডে JSON backup ডাউনলোড করুন। স্কুল অনুমোদিত হওয়ার পর সেই স্কুলে লগইন করে `পুনরুদ্ধার` দিয়ে backup আনুন। স্থানীয় account/password hash cloud-এ আমদানি হয় না।

স্কুলের রেকর্ড Firestore-এ `tenants/{slug}/...` path-এ রাখা হয়; verified signup আবেদন Cloud Function `submitTenantRequest` server endpoint-এর মাধ্যমে `tenantRequests/{slug}`-এ তৈরি হয়। `firestore.rules` App Check, verified email, tenant membership, subscription expiry এবং `superAdmin` custom claim যাচাই করে। Super-admin claim দেওয়া account পুরো platform-এর signup metadata দেখতে ও subscription সক্রিয়/নবায়ন করতে পারে। Teacher username Firebase Auth-এ অভ্যন্তরীণ email identifier-এ map হয়; password Firestore-এ থাকে না। শিক্ষক account create/reset/delete, signup ও admin actions App Check এবং server-side rate limit সহ Cloud Functions দিয়ে সম্পন্ন হয়। Production Firebase Console-এ App Check reCAPTCHA v3, billing/usage alerts ও notification channel চালু করতে হবে।

অনলাইন মোডে subscription মেয়াদ সুপার-অ্যাডমিন হাতে সক্রিয়/নবায়ন করেন; স্বয়ংক্রিয় payment processing নেই। ডেটা পরিবর্তনে ইন্টারনেট লাগে; offline edit queue নেই। অন্য ডিভাইসের পরিবর্তন দেখতে reload করুন; একই রেকর্ডে একসঙ্গে edit হলে conflict resolution নেই। এটি online-first ভিত্তি, production deployment-এর আগে Firebase project-এ rules deploy ও বাস্তব account দিয়ে যাচাই করুন।

## চালানো

Node.js ইনস্টল থাকা অবস্থায় প্রজেক্ট ফোল্ডারে:

```sh
npm install
npm run dev
```

Vite দেখানো স্থানীয় ঠিকানাটি ব্রাউজারে খুলুন। অফলাইন/PWA ব্যবহার যাচাই করতে:

```sh
npm run build
npm run preview
```

প্রথমবার অ্যাপটি খুলে সার্ভিস ওয়ার্কার ইনস্টল হতে দিন। সমর্থিত ব্রাউজারে লগইন পাতায় বা অ্যাপের উপরের `অ্যাপ ইনস্টল` বোতাম দিয়ে ইনস্টল করুন; বোতাম না দেখালে ব্রাউজারের মেনু থেকে `Install app` / `Add to Home Screen` বেছে নিন। Offline ব্যবহার শুধু Firebase-configuration-বিহীন স্থানীয় মোডে; online mode-এ ডেটা পড়া/লেখার জন্য নেটওয়ার্ক প্রয়োজন। PWA ইনস্টল সমর্থন ব্রাউজার ও নিরাপদ সংযোগের (HTTPS বা localhost) ওপর নির্ভরশীল।

অনলাইন মোডে সংরক্ষণ ব্যর্থ হলে পরিবর্তন ব্রাউজারের IndexedDB sync queue-তে রাখা হয়; ইন্টারনেট ফিরে এলে স্বয়ংক্রিয়ভাবে পুনরায় sync চেষ্টা করা হয়। অন্য ডিভাইসের একই রেকর্ড পরিবর্তন শনাক্ত হলে অ্যাপ overwrite নয় করে conflict সতর্কতা দেখায়।

Owner account-এর লগইন পাতায় ইমেইল দিয়ে Firebase password reset লিংক পাঠানো যায়। স্কুল অ্যাডমিন `শিক্ষক লগইন` পাতায় নির্বাচিত শিক্ষকের নতুন password Cloud Function দিয়ে server-side reset করতে পারে। Signup, create, reset এবং delete endpoint App Check-এর সঙ্গে rate limit-এ সীমাবদ্ধ; production API ও Cloud Function error monitoring `npm run setup-production -- --project FIREBASE_PROJECT_ID` দিয়ে enable করা যায়।

## তথ্য ও ব্যাকআপ

- Firebase configuration ছাড়া স্থানীয় মোডে তথ্য বর্তমান browser profile-এর IndexedDB-তে থাকে; অন্য ডিভাইসে sync হয় না এবং site data মুছলে মুছে যেতে পারে।
- Firebase mode-এ একই স্কুল slug-এর সদস্যরা Internet দিয়ে সেই tenant-এর Cloud Firestore data ব্যবহার করেন। `firestore.rules` deploy না করলে নিরাপদ ধরে নেবেন না।
- দুই মোডেই `ব্যাকআপ` থেকে JSON ডাউনলোড করে নিরাপদ স্থানে রাখুন। Restore করলে লগইন করা বর্তমান স্কুল/ডিভাইসের রেকর্ড প্রতিস্থাপিত হয়; অনলাইন restore-এ Firebase সদস্য-অ্যাকাউন্ট পরিবর্তন হয় না।
- স্থানীয় মোডের অ্যাকাউন্ট password PBKDF2 salted hash হিসেবে এবং স্থানীয় backup-এ সেই hash থাকে। অনলাইন মোডে password Firebase Authentication-এ থাকে; Firestore-এ নয় এবং cloud backup-এও নয়।

## অন্তর্ভুক্ত মডিউল

- শিক্ষার্থী ও শিক্ষক/কর্মচারী তালিকা যোগ, সম্পাদনা, অনুসন্ধান ও মুছে ফেলা
- “শিশু জরিপ” মডিউলে ০–১৪ বছরের শিশুদের ক্যাচমেন্ট-এলাকার ফরম তথ্য আলাদাভাবে সংরক্ষণ, সম্পাদনা ও মুছে ফেলা; শিক্ষার্থী বা অন্য মডিউলের সঙ্গে কোনো সংযোগ নেই
- Firebase-configuration ছাড়া স্থানীয় admin/teacher login; Firebase configuration-সহ tenant slug-ভিত্তিক online login ও স্কুল-সীমাবদ্ধ role
- শ্রেণি ও তারিখ অনুযায়ী দৈনিক উপস্থিতি
- সময়কাল ও শ্রেণি অনুযায়ী উপস্থিতি প্রতিবেদন; ব্রাউজার প্রিন্ট ডায়ালগ দিয়ে PDF
- পরীক্ষা তৈরি এবং বিষয়ভিত্তিক নম্বর/গড় সংরক্ষণ
- শ্রেণিভিত্তিক বিষয় তালিকা সেটআপ; প্রথম, দ্বিতীয়, তৃতীয় প্রান্তিক এবং মাসিক পরীক্ষা তৈরি
- পরীক্ষা তৈরির সময় প্রতিটি বিষয়ের ধারাবাহিক ও প্রান্তিক মূল্যায়নের আলাদা পূর্ণমান নির্ধারণ এবং সেই সীমার মধ্যে নম্বর গ্রহণ
- শিক্ষার্থী ফি জমা, রসিদ নম্বর এবং সংগ্রহের সারসংক্ষেপ
- নোটিশ ও বিদ্যালয়ের পরিচিতি
- শ্রেণিভিত্তিক শিক্ষার্থী সারসংক্ষেপ
- CSV-তে শিক্ষার্থী/ফি/উপস্থিতি রপ্তানি; শিক্ষার্থী CSV আমদানি ও টেমপ্লেট ডাউনলোড
- পরীক্ষা-শ্রেণি বাছাই করে বহু শিক্ষার্থীর প্রবেশপত্র বা ফলাফল/অংশগ্রহণ সনদ প্রিন্ট
- শিক্ষার্থীর তথ্য-ভিত্তিক প্রত্যয়নপত্র ও ছাড়পত্র তৈরি/প্রিন্ট
- এক ধাপে শিক্ষাবর্ষ পরিবর্তন, সকল শ্রেণির শিক্ষার্থীকে পরবর্তী শ্রেণিতে প্রমোশন এবং ৫ম শ্রেণি সম্পন্নকারীদের স্নাতক চিহ্নিতকরণ
- শ্রেণি ও বিষয়ভিত্তিক বাড়ির কাজ, জমার শেষ তারিখ এবং শিক্ষার্থীভিত্তিক জমার অবস্থা
- ড্যাশবোর্ডে সকল শ্রেণির ছেলে/মেয়ে/অন্যান্য শিক্ষার্থী-সংখ্যার এক নজরের হিসাব
- তালিকা/রিপোর্ট ব্রাউজার থেকে প্রিন্ট বা PDF হিসেবে সংরক্ষণ
- সম্পূর্ণ ডেটার JSON ব্যাকআপ ও পুনরুদ্ধার

### CSV আমদানি

শিক্ষার্থী পাতার `CSV টেমপ্লেট ডাউনলোড` দিয়ে কলামের নামসহ একটি নমুনা ফাইল নিন। `নাম` ও `রোল` আবশ্যক; `শ্রেণি` না থাকলে ১ম শ্রেণি ধরা হবে। একই শিক্ষার্থী আইডি অথবা একই শ্রেণি ও রোল থাকলে বিদ্যমান রেকর্ড হালনাগাদ হয়। আমদানির আগে ফাইলের তথ্য যাচাই করুন।

### বিষয় ও পরীক্ষা সেটআপ

1. `বিষয় সেটআপ` থেকে শ্রেণি নির্বাচন করে বিষয় যোগ, নাম পরিবর্তন বা তালিকা থেকে সরান। নতুন ডেটাবেসে আগের ডেমোর পাঁচটি বিষয় প্রতিটি শ্রেণির প্রাথমিক তালিকা হিসেবে আসে; প্রয়োজনমতো সম্পাদনা করুন।
2. `পরীক্ষা ও ফলাফল` → `পরীক্ষা সেটআপ` থেকে শ্রেণি এবং প্রথম/দ্বিতীয়/তৃতীয় প্রান্তিক অথবা মাসিক পরীক্ষা বাছুন।
3. প্রতিটি বিষয়ের ধারাবাহিক ও প্রান্তিক মূল্যায়নের পৃথক পূর্ণমান দিন। শুরুতে উভয় অংশ ৫০ নম্বর থাকে; প্রয়োজনমতো বদলান। দুই অংশের যোগফলই বিষয়ের মোট পূর্ণমান।
4. সেটআপের পর ফলাফল টেবিলে দুই অংশের নম্বর আলাদাভাবে লিখুন। প্রতিটি ইনপুট তার নির্ধারিত পূর্ণমানের বেশি গ্রহণ করবে না। পরীক্ষা তৈরি হওয়ার সময়কার বিষয় ও পূর্ণমানের কপি পরীক্ষায় থাকে—পরবর্তী বিষয়-তালিকা সম্পাদনা পুরোনো পরীক্ষার নম্বর কাঠামো বদলায় না।
5. একই শ্রেণি, শিক্ষাবর্ষ ও প্রান্তিক পরীক্ষা একবারই তৈরি করা যায়; মাসিক পরীক্ষার জন্য একই শ্রেণি/শিক্ষাবর্ষ/মাসে একটি সেটআপ থাকে।

পুরোনো একক-নম্বর পরীক্ষাগুলো খোলার সময় ৫০+৫০ বিভাজনে রূপান্তর হয়; আগের মোট নম্বরকে প্রথমে ধারাবাহিক অংশে ৫০ পর্যন্ত, তারপর প্রান্তিক অংশে অবশিষ্ট হিসেবে রাখা হয়।

### প্রমোশন ও শিক্ষার্থী নথি

- `শ্রেণি প্রমোশন` পাতায় উৎস ও গন্তব্য শিক্ষাবর্ষ দিন। পূর্বরূপে শ্রেণিভিত্তিক ছেলে/মেয়ে সংখ্যা যাচাই করে প্রমোশন নিশ্চিত করুন। সক্রিয় শিক্ষার্থীরা পরের শ্রেণিতে যায়; ৫ম শ্রেণির শিক্ষার্থীদের `স্নাতক` হিসেবে রাখা হয়। একই উৎস ও গন্তব্য শিক্ষাবর্ষে পুনরায় প্রমোশন বন্ধ থাকে। প্রমোশনের আগে ব্যাকআপ নিন।
- `প্রবেশপত্র ও সনদ` পাতায় প্রত্যয়নপত্র বা ছাড়পত্র বেছে শ্রেণি ও একজন/সব শিক্ষার্থী নির্বাচন করুন। নথি নম্বর, প্রদানের তারিখ এবং প্রয়োজনে কারণ/মন্তব্য দিয়ে A4-এ প্রিন্ট বা PDF করুন।
- `বাড়ির কাজ` পাতায় শ্রেণি ও বিষয় বেছে শিরোনাম, নির্দেশনা ও শেষ তারিখসহ রেকর্ড তৈরি করুন। তৈরি হওয়ার সময়কার সক্রিয় শ্রেণি-তালিকার প্রত্যেক শিক্ষার্থীর অবস্থা পরে `বাকি`, `জমা` বা `দেরিতে জমা` করা যায়।
- ড্যাশবোর্ডের শ্রেণিভিত্তিক তালিকায় ছেলে, মেয়ে, অন্যান্য/উল্লেখ নেই এবং সর্বমোট সংখ্যা দেখা যায়। লিঙ্গভিত্তিক সংখ্যা শিক্ষার্থীর প্রোফাইলের লিঙ্গ-তথ্যের ওপর নির্ভরশীল।
