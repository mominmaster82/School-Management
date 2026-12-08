const DB_NAME = "school-management";
const STORE_NAME = "app-data";
const STATE_KEY = "school-state";
let saveQueue = Promise.resolve();

export const createInitialState = () => ({
  version: 1,
  school: { name: "", eiin: "", address: "", phone: "", headTeacher: "", academicYear: String(new Date().getFullYear()) },
  students: [],
  childSurveys: [],
  staff: [],
  users: [],
  gradeSubjects: {},
  attendance: {},
  exams: [],
  fees: [],
  feeStructures: [],
  notices: [],
  homework: [],
  promotions: [],
});

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("ডাটাবেস খোলা যায়নি।"));
  });
}

export async function loadState() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).get(STATE_KEY);
    request.onsuccess = () => resolve(request.result || createInitialState());
    request.onerror = () => reject(request.error || new Error("সংরক্ষিত তথ্য পড়া যায়নি।"));
    transaction.oncomplete = () => db.close();
    transaction.onerror = () => {
      db.close();
      reject(transaction.error || new Error("ডাটাবেস থেকে তথ্য পড়া যায়নি।"));
    };
  });
}

export function saveState(state) {
  const write = async () => {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).put(state, STATE_KEY);
      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
      transaction.onerror = () => {
        db.close();
        reject(transaction.error || new Error("তথ্য ডিভাইসে সংরক্ষণ করা যায়নি।"));
      };
      transaction.onabort = () => {
        db.close();
        reject(transaction.error || new Error("তথ্য সংরক্ষণ বাতিল হয়েছে।"));
      };
    });
  };
  const result = saveQueue.then(write);
  saveQueue = result.catch(() => {});
  return result;
}

export async function enqueueCloudState(slug, next) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    const key = `cloud-queue:${slug}`;
    const request = store.get(key);
    request.onsuccess = () => {
      const queue = Array.isArray(request.result) ? request.result : [];
      queue.push({
        id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        slug,
        state: next,
        createdAt: new Date().toISOString(),
      });
      store.put(queue, key);
    };
    transaction.oncomplete = () => {
      db.close();
      resolve();
    };
    transaction.onerror = () => {
      db.close();
      reject(transaction.error || new Error("অফলাইন sync queue সংরক্ষণ করা যায়নি।"));
    };
  });
}

export async function getCloudQueue(slug) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readonly");
    const store = transaction.objectStore(STORE_NAME);
    const request = store.get(`cloud-queue:${slug}`);
    request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result : []);
    request.onerror = () => reject(request.error || new Error("sync queue পড়া যায়নি।"));
    transaction.oncomplete = () => db.close();
  });
}

export async function clearCloudQueue(slug) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).delete(`cloud-queue:${slug}`);
    transaction.oncomplete = () => {
      db.close();
      resolve();
    };
    transaction.onerror = () => {
      db.close();
      reject(transaction.error || new Error("sync queue মুছা যায়নি।"));
    };
  });
}

export function isValidBackup(value) {
  return Boolean(
    value &&
    value.version === 1 &&
    value.school &&
    Array.isArray(value.students) &&
    Array.isArray(value.staff) &&
    value.attendance &&
    typeof value.attendance === "object" &&
    Array.isArray(value.exams) &&
    Array.isArray(value.notices),
  );
}
